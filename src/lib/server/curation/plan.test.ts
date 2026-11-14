import { existsSync, mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { AssetResponseDto, ExifResponseDto } from '@immich/sdk';
import { describe, expect, it } from 'vitest';
import type { AssetUpdate } from '../immich/client.ts';
import {
	applyPlan,
	readJournal,
	revertPlan,
	validatePlan,
	type AssetStore,
	type Plan
} from './plan.ts';

function fakeStore(exif: Record<string, ExifResponseDto>) {
	const updates: { id: string; update: AssetUpdate }[] = [];
	const store: AssetStore = {
		async get(id) {
			return { id, exifInfo: { ...exif[id] } } as AssetResponseDto;
		},
		async update(id, update) {
			updates.push({ id, update });
			Object.assign(exif[id], update);
		}
	};
	return { store, updates, exif };
}

function journalPath() {
	return join(mkdtempSync(join(tmpdir(), 'wherewasi-')), 'journal.jsonl');
}

const plan: Plan = {
	name: 'lx3-clock',
	changes: [
		{
			assetId: 'a',
			before: { dateTimeOriginal: '2010-04-10T22:00:00+00:00', timeZone: 'UTC+10' },
			after: { dateTimeOriginal: '2010-04-10T14:00:00+02:00', timeZone: 'Europe/Paris' },
			reason: 'camera clock on AEST'
		},
		{
			assetId: 'b',
			before: { timeZone: 'UTC+10' },
			after: { timeZone: 'Europe/Paris' },
			reason: 'camera clock on AEST'
		}
	]
};

describe('applyPlan', () => {
	it('changes nothing on a dry run', async () => {
		const { store, updates } = fakeStore({
			a: { dateTimeOriginal: '2010-04-10T22:00:00+00:00', timeZone: 'UTC+10' },
			b: { timeZone: 'UTC+10' }
		});

		const path = journalPath();
		const outcome = await applyPlan(plan, store, { journalPath: path, write: false });

		expect(outcome.applied).toHaveLength(2);
		expect(updates).toEqual([]);
		expect(existsSync(path)).toBe(false);
	});

	it('applies and journals each change when writing', async () => {
		const { store, updates } = fakeStore({
			a: { dateTimeOriginal: '2010-04-10T22:00:00+00:00', timeZone: 'UTC+10' },
			b: { timeZone: 'UTC+10' }
		});
		const path = journalPath();

		await applyPlan(plan, store, { journalPath: path, write: true });

		expect(updates.map(({ id }) => id)).toEqual(['a', 'b']);
		expect(readJournal(path).map(({ assetId, after }) => ({ assetId, after }))).toEqual([
			{ assetId: 'a', after: plan.changes[0].after },
			{ assetId: 'b', after: plan.changes[1].after }
		]);
	});

	it('skips an asset that has changed since the plan was made', async () => {
		const { store, updates } = fakeStore({
			a: { dateTimeOriginal: '2010-04-10T22:00:00+00:00', timeZone: 'UTC+10' },
			b: { timeZone: 'Europe/London' }
		});

		const path = journalPath();
		const outcome = await applyPlan(plan, store, { journalPath: path, write: true });

		expect(updates.map(({ id }) => id)).toEqual(['a']);
		expect(readJournal(path).map(({ assetId }) => assetId)).toEqual(['a']);
		expect(outcome.drifted).toEqual([
			{ change: plan.changes[1], actual: { timeZone: 'Europe/London' } }
		]);
	});

	it('treats equivalent forms of the same time as unchanged', async () => {
		const { store } = fakeStore({
			a: { dateTimeOriginal: '2010-04-11T08:00:00+10:00', timeZone: 'UTC+10' },
			b: { timeZone: 'UTC+10' }
		});

		const outcome = await applyPlan(plan, store, { journalPath: journalPath(), write: false });

		expect(outcome.drifted).toEqual([]);
	});

	it('checks the whole plan before changing anything', async () => {
		const { store, updates } = fakeStore({
			a: { dateTimeOriginal: '2010-04-10T22:00:00+00:00', timeZone: 'UTC+10' },
			b: { timeZone: 'UTC+10' }
		});
		const incomplete: Plan = {
			name: 'incomplete',
			changes: [plan.changes[0], { ...plan.changes[1], before: {} }]
		};

		await expect(
			applyPlan(incomplete, store, { journalPath: journalPath(), write: true })
		).rejects.toThrow("doesn't say what timeZone was before");
		expect(updates).toEqual([]);
	});

	it('follows its own earlier changes on a dry run', async () => {
		const { store } = fakeStore({ b: { timeZone: 'UTC+10' } });
		const twice: Plan = {
			name: 'twice',
			changes: [
				plan.changes[1],
				{
					assetId: 'b',
					before: { timeZone: 'Europe/Paris' },
					after: { timeZone: 'Europe/Berlin' },
					reason: ''
				}
			]
		};

		const outcome = await applyPlan(twice, store, { journalPath: journalPath(), write: false });

		expect(outcome.applied).toHaveLength(2);
		expect(outcome.drifted).toEqual([]);
	});

	it('journals what it found, for only the fields it changed', async () => {
		const { store } = fakeStore({ b: { timeZone: 'UTC+10', latitude: 48.85 } });
		const path = journalPath();
		const extra: Plan = {
			name: 'extra',
			changes: [{ ...plan.changes[1], before: { timeZone: 'UTC+10', latitude: 48.85 } }]
		};

		await applyPlan(extra, store, { journalPath: path, write: true });

		expect(readJournal(path)[0].before).toEqual({ timeZone: 'UTC+10' });
	});
});

describe('validatePlan', () => {
	const change = plan.changes[1];

	it.each([
		['a name that could escape the journal directory', { name: '../x', changes: [] }],
		[
			'a change to a field plans may not set',
			{
				name: 'p',
				changes: [{ ...change, before: { ids: null }, after: { ids: ['c'] } }]
			}
		],
		['a change that changes nothing', { name: 'p', changes: [{ ...change, after: {} }] }]
	])('rejects %s', (_, invalid) => {
		expect(() => validatePlan(invalid as unknown as Plan)).toThrow();
	});
});

describe('revertPlan', () => {
	it('undoes a journal in reverse order', async () => {
		const original = {
			a: { dateTimeOriginal: '2010-04-10T22:00:00+00:00', timeZone: 'UTC+10' },
			b: { timeZone: 'UTC+10' }
		};
		const { store, exif } = fakeStore(structuredClone(original));
		const path = journalPath();
		await applyPlan(plan, store, { journalPath: path, write: true });

		const { plan: revert, irreversible } = revertPlan('revert', readJournal(path));
		await applyPlan(revert, store, { journalPath: journalPath(), write: true });

		expect(revert.changes.map(({ assetId }) => assetId)).toEqual(['b', 'a']);
		expect(irreversible).toEqual([]);
		expect(exif).toEqual(original);
	});

	it('sets aside changes from an empty value, which the API cannot restore', () => {
		const { plan: revert, irreversible } = revertPlan('revert', [
			{
				assetId: 'a',
				before: { timeZone: null },
				after: { timeZone: 'Europe/Paris' },
				appliedAt: '2026-11-14T00:00:00Z'
			}
		]);

		expect(revert.changes).toEqual([]);
		expect(irreversible.map(({ assetId }) => assetId)).toEqual(['a']);
	});
});
