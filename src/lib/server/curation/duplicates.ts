import { appendFileSync, readFileSync } from 'node:fs';
import type {
	AssetResponseDto,
	BulkIdResponseDto,
	DuplicateResolveGroupDto,
	DuplicateResponseDto
} from '@immich/sdk';
import { cameraName, shiftedByZone } from '../immich/sync.ts';

export interface Resolution {
	duplicateId: string;
	keep: string;
	trash: string[];
	reason: string;
}

export interface SetAside {
	duplicateId: string;
	assetIds: string[];
	reason: string;
}

export interface DuplicatePlan {
	name: string;
	resolutions: Resolution[];
	setAside: SetAside[];
}

// Each group is journalled as sent before the request, since a request that
// fails part-way may still have resolved it.
export type DuplicateJournalEntry =
	| { event: 'sent'; duplicateId: string; keep: string; trash: string[]; at: string }
	| { event: 'resolved'; duplicateId: string; at: string }
	| { event: 'failed'; duplicateId: string; error: string; at: string };

export interface DuplicateStore {
	groups(): Promise<DuplicateResponseDto[]>;
	resolve(groups: DuplicateResolveGroupDto[]): Promise<BulkIdResponseDto[]>;
}

export interface DuplicateOutcome {
	resolved: Resolution[];
	drifted: Resolution[];
	failed: { resolution: Resolution; error: string }[];
}

const DAY_MS = 24 * 60 * 60 * 1000;
export const WIDEST_ZONE_GAP_MS = 26 * 60 * 60 * 1000; // from UTC-12 to UTC+14
const NAMED_BY_THE_SECOND = /\d{8}_\d{6}$/; // such as IMG_20181206_114657
const BATCH_SIZE = 50;

// Only plans groups whose every member is in `inScope`, which also supplies the
// faces that Immich leaves out of its duplicates.
export function planDuplicates(
	name: string,
	groups: DuplicateResponseDto[],
	inScope: AssetResponseDto[]
): DuplicatePlan {
	const byId = new Map(inScope.map((asset) => [asset.id, asset]));
	const plan: DuplicatePlan = { name, resolutions: [], setAside: [] };

	for (const group of groups) {
		const assets = group.assets.map((asset) => byId.get(asset.id));
		if (!assets.every((asset) => asset !== undefined)) continue;

		const choice = choose(assets, group.suggestedKeepAssetIds);
		if ('setAside' in choice) {
			plan.setAside.push({
				duplicateId: group.duplicateId,
				assetIds: assets.map((asset) => asset.id),
				reason: choice.setAside
			});
		} else {
			plan.resolutions.push({
				duplicateId: group.duplicateId,
				keep: choice.keep.id,
				trash: assets.filter((asset) => asset !== choice.keep).map((asset) => asset.id),
				reason: choice.reason
			});
		}
	}

	return plan;
}

export function choose(
	assets: AssetResponseDto[],
	suggested: string[],
	{ checkSameShot = true }: { checkSameShot?: boolean } = {}
): { keep: AssetResponseDto; reason: string } | { setAside: string } {
	if (new Set(assets.map((asset) => asset.originalMimeType)).size > 1) {
		return { setAside: 'the camera saved both RAW and JPEG' };
	}
	if (checkSameShot && !sameShot(assets)) return { setAside: 'possibly different shots' };
	const originals = assets.filter(untouched);
	let keep: AssetResponseDto;
	let reason: string;

	if (originals.length === 1) {
		[keep] = originals;
		reason = "the camera's original";
	} else {
		if (suggested.length !== 1) return { setAside: `Immich suggests keeping ${suggested.length}` };
		const found = assets.find((asset) => asset.id === suggested[0]);
		if (!found) return { setAside: "Immich suggests keeping a photo that isn't in the group" };
		keep = found;
		if (originals.length > 1) {
			if (new Set(originals.map((asset) => asset.checksum)).size > 1) {
				return { setAside: 'similar shots, taken moments apart' };
			}
			if (!originals.includes(keep)) [keep] = originals;
			reason = 'identical copies of the original';
		} else {
			const largest = assets.every((asset) => fileSize(asset) <= fileSize(keep));
			if (!largest) return { setAside: "Immich's suggestion isn't the largest file" };
			reason = "Immich's suggestion, the largest file";
		}
	}

	if (assets.some((asset) => pixels(asset) > pixels(keep))) {
		return { setAside: 'a copy has more pixels' };
	}
	if (assets.some((asset) => asset.type !== keep.type)) {
		return { setAside: 'mixes photos and videos' };
	}
	// Immich only copies a location across if every copy that has one agrees.
	if (assets.some((asset) => hasLocation(asset) && !sameLocation(asset, keep))) {
		return { setAside: 'a copy has a different location' };
	}
	const named = new Set(keep.people?.filter((person) => person.name).map((person) => person.id));
	const lost = assets.flatMap((asset) =>
		(asset.people ?? []).filter((person) => person.name && !named.has(person.id))
	);
	if (lost.length > 0) {
		const names = [...new Set(lost.map((person) => person.name))].join(', ');
		return { setAside: `the kept photo isn't tagged with ${names}` };
	}

	return { keep, reason };
}

// Immich groups photos by how they look, which also groups burst frames and
// shots taken moments apart. Copies of one shot keep the camera's file name.
// Their times can differ by whole timezones. Since each copy may have been read
// in the wrong zone, the gap can be as wide as from UTC-12 to UTC+14.
function sameShot(assets: AssetResponseDto[]): boolean {
	if (new Set(assets.map((asset) => asset.checksum)).size === 1) return true;
	const names = assets.map((asset) => cameraName(asset.originalFileName));
	if (names.some((name) => name === undefined || name.base !== names[0]!.base)) return false;
	// A phone that names photos by the second adds `_1` to another shot in the
	// same second. Otherwise, the suffix comes from software that copied the file.
	if (names.some((name) => name!.edited && NAMED_BY_THE_SECOND.test(name!.base))) return false;
	const models = new Set(assets.flatMap((asset) => asset.exifInfo?.model ?? []));
	if (models.size > 1) return false;
	return assets.every((a) =>
		assets.every((b) => shiftedByZone(a, b, WIDEST_ZONE_GAP_MS) !== undefined)
	);
}

// A camera writes both times when it takes a photo. Editing or exporting a copy
// later rewrites the modify date. Since Immich doesn't read the two in the same
// timezone, they're only compared to within a day.
export function untouched(asset: AssetResponseDto): boolean {
	const modified = Date.parse(asset.exifInfo?.modifyDate ?? '');
	const taken = Date.parse(asset.exifInfo?.dateTimeOriginal ?? '');
	return Math.abs(modified - taken) < DAY_MS;
}

function fileSize(asset: AssetResponseDto): number {
	return asset.exifInfo?.fileSizeInByte ?? 0;
}

function hasLocation(asset: AssetResponseDto): boolean {
	return asset.exifInfo?.latitude != null && asset.exifInfo?.longitude != null;
}

function sameLocation(a: AssetResponseDto, b: AssetResponseDto): boolean {
	return (
		a.exifInfo?.latitude === b.exifInfo?.latitude && a.exifInfo?.longitude === b.exifInfo?.longitude
	);
}

function pixels(asset: AssetResponseDto): number {
	return (asset.width ?? 0) * (asset.height ?? 0);
}

export function loadDuplicatePlan(path: string): DuplicatePlan {
	const plan = JSON.parse(readFileSync(path, 'utf8')) as DuplicatePlan;
	if (typeof plan?.name !== 'string' || !/^[\w.-]+$/.test(plan.name)) {
		throw new Error('A plan needs a name made of letters, digits, dots, dashes or underscores');
	}
	if (!Array.isArray(plan.resolutions)) throw new Error(`Plan ${plan.name} has no resolutions`);

	plan.resolutions.forEach((resolution, index) => {
		const where = `Resolution ${index + 1} (${resolution?.duplicateId})`;
		const ids = [resolution?.keep, ...(Array.isArray(resolution?.trash) ? resolution.trash : [])];
		if (
			typeof resolution?.duplicateId !== 'string' ||
			!Array.isArray(resolution.trash) ||
			resolution.trash.length === 0 ||
			!ids.every((id) => typeof id === 'string')
		) {
			throw new Error(`${where} needs a duplicate ID, one asset to keep and some to trash`);
		}
		if (new Set(ids).size !== ids.length) throw new Error(`${where} lists an asset twice`);
	});

	return plan;
}

// If a group's members have changed since the plan was made, it's skipped,
// because the choice of which to keep may no longer hold.
export async function resolveDuplicatePlan(
	plan: DuplicatePlan,
	store: DuplicateStore,
	{ journalPath, write }: { journalPath: string; write: boolean }
): Promise<DuplicateOutcome> {
	const current = new Map((await store.groups()).map((group) => [group.duplicateId, group]));
	const outcome: DuplicateOutcome = { resolved: [], drifted: [], failed: [] };

	const ready = plan.resolutions.filter((resolution) => {
		const members = new Set(current.get(resolution.duplicateId)?.assets.map((asset) => asset.id));
		const planned = new Set([resolution.keep, ...resolution.trash]);
		const unchanged = members.size === planned.size && [...planned].every((id) => members.has(id));
		if (!unchanged) outcome.drifted.push(resolution);
		return unchanged;
	});

	if (!write) {
		outcome.resolved = ready;
		return outcome;
	}

	for (let start = 0; start < ready.length; start += BATCH_SIZE) {
		const batch = ready.slice(start, start + BATCH_SIZE);
		for (const { duplicateId, keep, trash } of batch) {
			journal(journalPath, { event: 'sent', duplicateId, keep, trash, at: now() });
		}
		const results = await store.resolve(
			batch.map((resolution) => ({
				duplicateId: resolution.duplicateId,
				keepAssetIds: [resolution.keep],
				trashAssetIds: resolution.trash
			}))
		);
		const byId = new Map(results.map((result) => [result.id, result]));

		for (const resolution of batch) {
			const result = byId.get(resolution.duplicateId);
			if (!result?.success) {
				const error = result ? (result.errorMessage ?? result.error ?? 'unknown') : 'no result';
				journal(journalPath, {
					event: 'failed',
					duplicateId: resolution.duplicateId,
					error,
					at: now()
				});
				outcome.failed.push({ resolution, error });
				continue;
			}
			journal(journalPath, { event: 'resolved', duplicateId: resolution.duplicateId, at: now() });
			outcome.resolved.push(resolution);
		}
	}

	return outcome;
}

function journal(path: string, entry: DuplicateJournalEntry): void {
	appendFileSync(path, `${JSON.stringify(entry)}\n`);
}

function now(): string {
	return new Date().toISOString();
}

export function readDuplicateJournal(path: string): DuplicateJournalEntry[] {
	return readFileSync(path, 'utf8')
		.split('\n')
		.filter((line) => line.length > 0)
		.map((line) => JSON.parse(line));
}

// Includes groups whose outcome is unknown. Restoring a photo that was never
// trashed does nothing.
export function trashedIn(journal: DuplicateJournalEntry[]): string[] {
	return [...new Set(journal.flatMap((entry) => (entry.event === 'sent' ? entry.trash : [])))];
}
