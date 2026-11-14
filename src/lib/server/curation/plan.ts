import { appendFileSync, readFileSync } from 'node:fs';
import type { AssetResponseDto } from '@immich/sdk';
import type { AssetUpdate } from '../immich/client.ts';

export type Field = keyof AssetUpdate;
export type Values = { [F in Field]?: AssetUpdate[F] | null };

export interface Change {
	assetId: string;
	before: Values;
	after: AssetUpdate;
	reason: string;
}

export interface Plan {
	name: string;
	changes: Change[];
}

export interface JournalEntry {
	assetId: string;
	before: Values;
	after: AssetUpdate;
	appliedAt: string;
}

export interface AssetStore {
	get(id: string): Promise<AssetResponseDto>;
	update(id: string, update: AssetUpdate): Promise<unknown>;
}

export interface Outcome {
	applied: Change[];
	drifted: { change: Change; actual: Values }[];
}

const FIELDS: readonly Field[] = [
	'dateTimeOriginal',
	'timeZone',
	'latitude',
	'longitude',
	'description'
];

// Since plans are written by hand or by other scripts, they're checked at
// runtime before anything is sent to Immich.
export function validatePlan(plan: Plan): Plan {
	if (typeof plan?.name !== 'string' || !/^[\w.-]+$/.test(plan.name)) {
		throw new Error('A plan needs a name made of letters, digits, dots, dashes or underscores');
	}
	if (!Array.isArray(plan.changes)) throw new Error(`Plan ${plan.name} has no changes`);

	plan.changes.forEach((change, index) => {
		const where = `Change ${index + 1} (${change?.assetId})`;
		if (typeof change?.assetId !== 'string') throw new Error(`${where} has no asset ID`);

		const after = Object.keys(change.after ?? {});
		const before = Object.keys(change.before ?? {});
		if (after.length === 0) throw new Error(`${where} doesn't change anything`);

		const unknown = [...after, ...before].filter((field) => !FIELDS.includes(field as Field));
		if (unknown.length > 0) throw new Error(`${where} can't change ${unknown.join(', ')}`);

		const missing = after.filter((field) => !before.includes(field));
		if (missing.length > 0) {
			throw new Error(`${where} doesn't say what ${missing.join(', ')} was before`);
		}
	});

	return plan;
}

export function loadPlan(path: string): Plan {
	return validatePlan(JSON.parse(readFileSync(path, 'utf8')));
}

export function currentValues(asset: AssetResponseDto, fields: Field[]): Values {
	return Object.fromEntries(fields.map((field) => [field, asset.exifInfo?.[field] ?? null]));
}

function pick(values: Values, fields: Field[]): Values {
	return Object.fromEntries(fields.filter((field) => field in values).map((f) => [f, values[f]]));
}

function sameValue(field: Field, a: unknown, b: unknown): boolean {
	// Immich may return a time in a different but equivalent form to the one set.
	if (field === 'dateTimeOriginal' && typeof a === 'string' && typeof b === 'string') {
		return Date.parse(a) === Date.parse(b);
	}
	return a === b;
}

export async function applyPlan(
	plan: Plan,
	store: AssetStore,
	{ journalPath, write }: { journalPath: string; write: boolean }
): Promise<Outcome> {
	validatePlan(plan);
	const outcome: Outcome = { applied: [], drifted: [] };
	// A plan can change an asset more than once. Since a dry run doesn't change
	// Immich, it tracks what a real run would have set.
	const pretend = new Map<string, Values>();

	for (const change of plan.changes) {
		const fields = Object.keys(change.after) as Field[];
		const actual: Values = {
			...currentValues(await store.get(change.assetId), fields),
			...pick(pretend.get(change.assetId) ?? {}, fields)
		};

		if (!fields.every((field) => sameValue(field, actual[field], change.before[field]))) {
			outcome.drifted.push({ change, actual });
			continue;
		}

		if (write) {
			await store.update(change.assetId, change.after);
			const entry: JournalEntry = {
				assetId: change.assetId,
				before: actual,
				after: change.after,
				appliedAt: new Date().toISOString()
			};
			appendFileSync(journalPath, `${JSON.stringify(entry)}\n`);
		} else {
			pretend.set(change.assetId, { ...pretend.get(change.assetId), ...change.after });
		}
		outcome.applied.push(change);
	}

	return outcome;
}

export function readJournal(path: string): JournalEntry[] {
	return readFileSync(path, 'utf8')
		.split('\n')
		.filter((line) => line.length > 0)
		.map((line) => JSON.parse(line));
}

// Immich's update DTO types these fields as non-nullable. Until we know the
// server accepts null anyway, a change from an empty value (such as no
// timezone) is set aside rather than reverted.
export function revertPlan(
	name: string,
	entries: JournalEntry[]
): { plan: Plan; irreversible: JournalEntry[] } {
	const plan: Plan = { name, changes: [] };
	const irreversible: JournalEntry[] = [];

	for (const entry of [...entries].reverse()) {
		if (Object.values(entry.before).some((value) => value === null || value === undefined)) {
			irreversible.push(entry);
			continue;
		}
		plan.changes.push({
			assetId: entry.assetId,
			before: entry.after,
			after: entry.before as AssetUpdate,
			reason: `revert change applied at ${entry.appliedAt}`
		});
	}

	return { plan, irreversible };
}
