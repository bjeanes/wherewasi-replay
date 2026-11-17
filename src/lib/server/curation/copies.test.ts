import { existsSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { AssetResponseDto, BulkIdResponseDto } from '@immich/sdk';
import { describe, expect, it } from 'vitest';
import {
	loadCopiesPlan,
	planPartnerCopies,
	readCopiesJournal,
	trashCopies,
	undoCopies,
	type CopiesStore
} from './copies.ts';

function asset(id: string, ownerId: string, overrides: Partial<AssetResponseDto> = {}) {
	return {
		id,
		ownerId,
		checksum: id.replace(/^(mine|theirs)-/, ''),
		isFavorite: false,
		people: [],
		exifInfo: {},
		...overrides
	} as AssetResponseDto;
}

const mine = (id: string, overrides?: Partial<AssetResponseDto>) =>
	asset(`mine-${id}`, 'me', overrides);
const theirs = (id: string, overrides?: Partial<AssetResponseDto>) =>
	asset(`theirs-${id}`, 'partner', overrides);

const remy = { id: 'immich-remy', name: 'Remy Example' };

describe('planPartnerCopies', () => {
	it('replaces my copy of a file a partner has, keeping its albums, and leaves the rest', () => {
		const plan = planPartnerCopies(
			'p',
			[mine('a'), theirs('a'), mine('b'), theirs('c')],
			'me',
			new Map([['mine-a', ['album']]])
		);

		expect(plan.replacements).toEqual([
			{
				assetId: 'mine-a',
				checksum: 'a',
				replacement: 'theirs-a',
				albums: ['album'],
				reason: 'the same file as a partner has'
			}
		]);
		expect(plan.setAside).toEqual([]);
	});

	it.each([
		[
			'a face only my copy is tagged with',
			{ people: [remy] as AssetResponseDto['people'] },
			"the partner's copy isn't tagged with Remy Example"
		],
		['my copy being a favourite', { isFavorite: true }, "it's a favourite"],
		[
			'a description only on my copy',
			{ exifInfo: { description: 'Notre Dame!' } } as Partial<AssetResponseDto>,
			'it has a description'
		],
		[
			'a rating only on my copy',
			{ exifInfo: { rating: 5 } } as Partial<AssetResponseDto>,
			'it has a rating'
		],
		[
			'a time fixed only on my copy',
			{ exifInfo: { dateTimeOriginal: '2010-04-10T12:00:00+02:00' } } as Partial<AssetResponseDto>,
			'it has a different time'
		],
		[
			'a location only on my copy',
			{ exifInfo: { latitude: 48.85, longitude: 2.35 } } as Partial<AssetResponseDto>,
			'it has a different location'
		],
		['an edit only on my copy', { isEdited: true }, "it's been edited"],
		['tags only on my copy', { tags: [{ id: 't' }] } as Partial<AssetResponseDto>, 'it has tags']
	])('sets aside a copy with %s', (_, overrides, reason) => {
		const plan = planPartnerCopies('p', [mine('a', overrides), theirs('a')], 'me', new Map());

		expect(plan.replacements).toEqual([]);
		expect(plan.setAside).toEqual([{ assetId: 'mine-a', replacement: 'theirs-a', reason }]);
	});

	it('ignores a face nobody has named', () => {
		const unnamed = { id: 'immich-unnamed', name: '' };
		const plan = planPartnerCopies(
			'p',
			[mine('a', { people: [unnamed] as AssetResponseDto['people'] }), theirs('a')],
			'me',
			new Map()
		);

		expect(plan.setAside).toEqual([]);
	});
});

const assets = [mine('a'), theirs('a'), mine('b'), theirs('b')];
const planned = new Map([
	['mine-a', ['album']],
	['mine-b', ['album', 'other']]
]);
const plan = planPartnerCopies('p', assets, 'me', planned);

function fakeStore(
	current: AssetResponseDto[],
	{ refuse = [], albums = planned }: { refuse?: string[][]; albums?: Map<string, string[]> } = {}
) {
	const added: { albumId: string; ids: string[] }[] = [];
	const trashed: string[][] = [];
	const store: CopiesStore = {
		async assets() {
			return current;
		},
		async albums() {
			return albums;
		},
		async addToAlbum(albumId, ids) {
			added.push({ albumId, ids });
			return ids.map((id): BulkIdResponseDto =>
				refuse.some(([album, refused]) => album === albumId && refused === id)
					? { id, success: false, error: 'no_permission' as BulkIdResponseDto['error'] }
					: { id, success: true }
			);
		},
		async trash(ids) {
			trashed.push(ids);
		}
	};
	return { store, added, trashed };
}

function journalPath() {
	return join(mkdtempSync(join(tmpdir(), 'wherewasi-')), 'journal.jsonl');
}

describe('trashCopies', () => {
	it('changes nothing on a dry run', async () => {
		const { store, added, trashed } = fakeStore(assets);
		const path = journalPath();

		const outcome = await trashCopies(plan, store, { journalPath: path, write: false });

		expect(outcome.trashed).toHaveLength(2);
		expect([added, trashed]).toEqual([[], []]);
		expect(existsSync(path)).toBe(false);
	});

	it("adds the partner's copy to each album before trashing mine", async () => {
		const { store, added, trashed } = fakeStore(assets);
		const path = journalPath();

		await trashCopies(plan, store, { journalPath: path, write: true });

		expect(added).toEqual([
			{ albumId: 'album', ids: ['theirs-a', 'theirs-b'] },
			{ albumId: 'other', ids: ['theirs-b'] }
		]);
		expect(trashed).toEqual([['mine-a', 'mine-b']]);
		expect(readCopiesJournal(path).map(({ event }) => event)).toEqual([
			'adding',
			'added',
			'adding',
			'added',
			'sent',
			'trashed'
		]);
	});

	it("keeps my copy if the partner's can't be added to one of its albums", async () => {
		const { store, trashed } = fakeStore(assets, { refuse: [['other', 'theirs-b']] });
		const path = journalPath();

		const outcome = await trashCopies(plan, store, { journalPath: path, write: true });

		expect(trashed).toEqual([['mine-a']]);
		expect(outcome.kept.map(({ albumId, error }) => ({ albumId, error }))).toEqual([
			{ albumId: 'other', error: 'no_permission' }
		]);
		expect(undoCopies(readCopiesJournal(path)).removeFromAlbums).toEqual(
			new Map([
				['album', ['theirs-a', 'theirs-b']],
				['other', []]
			])
		);
	});

	it("treats a partner's copy already in the album as added, but won't undo it", async () => {
		const { store, trashed } = fakeStore(assets);
		store.addToAlbum = async (_, ids) =>
			ids.map((id) => ({ id, success: false, error: 'duplicate' as BulkIdResponseDto['error'] }));
		const path = journalPath();

		await trashCopies(plan, store, { journalPath: path, write: true });

		expect(trashed).toEqual([['mine-a', 'mine-b']]);
		expect([...undoCopies(readCopiesJournal(path)).removeFromAlbums.values()].flat()).toEqual([]);
	});

	it('skips a copy that has changed or lost its replacement since the plan was made', async () => {
		const { store, trashed } = fakeStore([
			mine('a', { checksum: 'edited' }),
			theirs('a'),
			mine('b')
		]);

		const outcome = await trashCopies(plan, store, { journalPath: journalPath(), write: true });

		expect(trashed).toEqual([]);
		expect(outcome.drifted.map(({ assetId }) => assetId)).toEqual(['mine-a', 'mine-b']);
	});

	it('skips a copy that has been put in another album since the plan was made', async () => {
		const { store, trashed } = fakeStore(assets, {
			albums: new Map([...planned, ['mine-a', ['album', 'new']]])
		});

		const outcome = await trashCopies(plan, store, { journalPath: journalPath(), write: true });

		expect(trashed).toEqual([['mine-b']]);
		expect(outcome.drifted.map(({ assetId }) => assetId)).toEqual(['mine-a']);
	});

	it('journals a batch before trashing it, in case the request fails part-way', async () => {
		const { store } = fakeStore(assets);
		store.trash = () => Promise.reject(new Error('socket hang up'));
		const path = journalPath();

		await expect(trashCopies(plan, store, { journalPath: path, write: true })).rejects.toThrow(
			'socket hang up'
		);
		expect(undoCopies(readCopiesJournal(path))).toEqual({
			restore: ['mine-a', 'mine-b'],
			removeFromAlbums: new Map([
				['album', ['theirs-a', 'theirs-b']],
				['other', ['theirs-b']]
			]),
			uncertain: new Map()
		});
	});

	it("lists additions it can't be sure of when a request fails part-way", async () => {
		const { store } = fakeStore(assets);
		store.addToAlbum = () => Promise.reject(new Error('socket hang up'));
		const path = journalPath();

		await expect(trashCopies(plan, store, { journalPath: path, write: true })).rejects.toThrow();

		expect(undoCopies(readCopiesJournal(path)).uncertain).toEqual(
			new Map([['album', ['theirs-a', 'theirs-b']]])
		);
	});
});

describe('loadCopiesPlan', () => {
	const replacement = {
		assetId: 'mine-a',
		checksum: 'a',
		replacement: 'theirs-a',
		albums: [],
		reason: ''
	};

	it.each([
		['no checksum', { ...replacement, checksum: undefined }],
		['no albums', { ...replacement, albums: undefined }],
		['itself as its replacement', { ...replacement, replacement: 'mine-a' }]
	])('rejects a replacement with %s', (_, invalid) => {
		const path = journalPath();
		writeFileSync(path, JSON.stringify({ name: 'p', replacements: [invalid], setAside: [] }));

		expect(() => loadCopiesPlan(path)).toThrow();
	});
});
