import { existsSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type {
	AssetResponseDto,
	BulkIdResponseDto,
	DuplicateResolveGroupDto,
	DuplicateResponseDto
} from '@immich/sdk';
import { describe, expect, it } from 'vitest';
import {
	loadDuplicatePlan,
	planDuplicates,
	readDuplicateJournal,
	resolveDuplicatePlan,
	trashedIn,
	type DuplicatePlan,
	type DuplicateStore
} from './duplicates.ts';

const TAKEN = '2010-04-10T12:00:00+00:00';

function asset(id: string, overrides: Partial<AssetResponseDto> = {}): AssetResponseDto {
	const { exifInfo, ...rest } = overrides;
	return {
		id,
		type: 'IMAGE',
		checksum: id,
		originalFileName: 'P1000001.JPG',
		fileCreatedAt: TAKEN,
		width: 3968,
		height: 2232,
		people: [],
		...rest,
		exifInfo: {
			fileSizeInByte: 1_000_000,
			dateTimeOriginal: TAKEN,
			modifyDate: '2010-04-10T17:00:00+00:00',
			...exifInfo
		}
	} as AssetResponseDto;
}

// A copy re-saved or exported after the trip.
function copy(id: string, overrides: Partial<AssetResponseDto> = {}): AssetResponseDto {
	return asset(id, {
		...overrides,
		exifInfo: {
			fileSizeInByte: 400_000,
			modifyDate: '2021-06-25T10:49:51+00:00',
			...overrides.exifInfo
		}
	});
}

function group(id: string, assets: AssetResponseDto[], suggested: string[]): DuplicateResponseDto {
	return { duplicateId: id, assets, suggestedKeepAssetIds: suggested };
}

function plan(groups: DuplicateResponseDto[]): DuplicatePlan {
	return planDuplicates(
		'test',
		groups,
		groups.flatMap((g) => g.assets)
	);
}

const remy = { id: 'immich-remy', name: 'Remy Example' };

describe('planDuplicates', () => {
	it("keeps the camera's original, even over Immich's suggestion", () => {
		const original = asset('original', { exifInfo: { fileSizeInByte: 1_500_000 } });
		const resave = copy('resave', { exifInfo: { fileSizeInByte: 2_600_000 } });

		expect(plan([group('d', [resave, original], ['resave'])]).resolutions).toEqual([
			{ duplicateId: 'd', keep: 'original', trash: ['resave'], reason: "the camera's original" }
		]);
	});

	it("keeps Immich's suggestion when no file is the original, if it's the largest", () => {
		const groups = [
			group('largest', [copy('a', { exifInfo: { fileSizeInByte: 900 } }), copy('b')], ['b']),
			group('smaller', [copy('c', { exifInfo: { fileSizeInByte: 900 } }), copy('d')], ['c'])
		];

		const { resolutions, setAside } = plan(groups);

		expect(resolutions.map(({ duplicateId, keep }) => ({ duplicateId, keep }))).toEqual([
			{ duplicateId: 'largest', keep: 'b' }
		]);
		expect(setAside).toEqual([
			{
				duplicateId: 'smaller',
				assetIds: ['c', 'd'],
				reason: "Immich's suggestion isn't the largest file"
			}
		]);
	});

	it('keeps one of several originals only if they are the same file', () => {
		const groups = [
			group(
				'same',
				[asset('a', { checksum: 'x' }), asset('b', { checksum: 'x' }), copy('c')],
				['c']
			),
			group('shots', [asset('d'), asset('e')], ['d']),
			group(
				'raw',
				[
					asset('f', { originalMimeType: 'image/jpeg' }),
					asset('g', { originalMimeType: 'image/x-panasonic-rw2' })
				],
				['g']
			)
		];

		const { resolutions, setAside } = plan(groups);

		expect(resolutions.map(({ keep, reason }) => ({ keep, reason }))).toEqual([
			{ keep: 'a', reason: 'identical copies of the original' }
		]);
		expect(setAside.map(({ reason }) => reason)).toEqual([
			'similar shots, taken moments apart',
			'the camera saved both RAW and JPEG'
		]);
	});

	it.each([
		['a copy has more pixels', copy('copy', { width: 4000 }), 'a copy has more pixels'],
		[
			'a copy is a video',
			copy('copy', { type: 'VIDEO' as AssetResponseDto['type'] }),
			'mixes photos and videos'
		],
		[
			'a RAW copy has had its modify date rewritten',
			copy('copy', { originalMimeType: 'image/x-panasonic-rw2' }),
			'the camera saved both RAW and JPEG'
		],
		[
			'a copy was placed somewhere else',
			copy('copy', { exifInfo: { latitude: 48.85, longitude: 2.35 } }),
			'a copy has a different location'
		],
		[
			'trashing a copy would lose a named face',
			copy('copy', { people: [remy] as AssetResponseDto['people'] }),
			"the kept photo isn't tagged with Remy Example"
		]
	])('sets a group aside when %s', (_, other, reason) => {
		const { resolutions, setAside } = plan([group('d', [asset('original'), other], ['original'])]);

		expect(resolutions).toEqual([]);
		expect(setAside.map((aside) => aside.reason)).toEqual([reason]);
	});

	it.each([
		[[], 'Immich suggests keeping 0'],
		[['copy', 'other'], 'Immich suggests keeping 2'],
		[['elsewhere'], "Immich suggests keeping a photo that isn't in the group"]
	])(
		"sets aside a group without an original when Immich's suggestion is %j",
		(suggested, reason) => {
			const { setAside } = plan([group('d', [copy('copy'), copy('other')], suggested)]);

			expect(setAside.map((aside) => aside.reason)).toEqual([reason]);
		}
	);

	it('ignores a face nobody has named', () => {
		const unnamed = { id: 'immich-unnamed', name: '' };
		const other = copy('copy', { people: [unnamed] as AssetResponseDto['people'] });

		expect(plan([group('d', [asset('original'), other], ['original'])]).setAside).toEqual([]);
	});

	it.each([
		['burst frames', { originalFileName: 'P1000002.JPG' }],
		['a file name from another app', { originalFileName: 'Photo 1.jpg' }],
		['the same name, at a different time', { fileCreatedAt: '2010-04-10T12:00:30+00:00' }],
		['the same name, more than 26 hours apart', { fileCreatedAt: '2010-04-11T15:00:00+00:00' }],
		['another camera', { exifInfo: { model: 'iPhone 3GS' } }]
	] satisfies [string, Partial<AssetResponseDto>][])(
		'sets aside possibly different shots: %s',
		(_, other) => {
			const original = asset('original', { exifInfo: { model: 'DMC-LX3' } });
			const groups = [group('d', [original, copy('copy', other)], ['original'])];

			expect(plan(groups).setAside.map((aside) => aside.reason)).toEqual([
				'possibly different shots'
			]);
		}
	);

	it('treats copies whole timezones apart as one shot, up to 26 hours', () => {
		const copied = copy('copy', {
			originalFileName: 'P1000001_2.jpg',
			fileCreatedAt: '2010-04-11T04:00:00+00:00'
		});

		expect(plan([group('d', [asset('original'), copied], ['original'])]).setAside).toEqual([]);
	});

	it('sets aside another shot in the same second from a phone that names photos by the second', () => {
		const named = (id: string, originalFileName: string) =>
			copy(id, { originalFileName, exifInfo: { model: 'Pixel' } });
		const groups = [
			group(
				'd',
				[named('a', 'IMG_20170201_175635.jpg'), named('b', 'IMG_20170201_175635_1.jpg')],
				['a']
			)
		];

		expect(plan(groups).setAside.map((aside) => aside.reason)).toEqual([
			'possibly different shots'
		]);
	});

	it('compares every pair of copies, not only with the first', () => {
		const groups = [
			group(
				'd',
				[
					asset('original'),
					copy('earlier', { fileCreatedAt: '2010-04-09T22:00:00+00:00' }),
					copy('later', { fileCreatedAt: '2010-04-11T08:00:00+00:00' })
				],
				['original']
			)
		];

		expect(plan(groups).setAside.map((aside) => aside.reason)).toEqual([
			'possibly different shots'
		]);
	});

	it('treats identical files as one shot, whatever their names', () => {
		const same = copy('copy', { checksum: 'original', originalFileName: 'Photo 1.jpg' });

		expect(plan([group('d', [asset('original'), same], ['original'])]).setAside).toEqual([]);
	});

	it('leaves out groups with a member outside the scope', () => {
		const groups = [group('d', [asset('original'), copy('copy')], ['original'])];

		const outside = planDuplicates('test', groups, [asset('original')]);

		expect(outside.resolutions).toEqual([]);
		expect(outside.setAside).toEqual([]);
	});
});

function fakeStore(groups: DuplicateResponseDto[], fail: string[] = []) {
	const sent: DuplicateResolveGroupDto[][] = [];
	const store: DuplicateStore = {
		async groups() {
			return groups;
		},
		async resolve(batch) {
			sent.push(batch);
			return batch.map((g): BulkIdResponseDto => ({
				id: g.duplicateId,
				success: !fail.includes(g.duplicateId)
			}));
		}
	};
	return { store, sent };
}

function journalPath() {
	return join(mkdtempSync(join(tmpdir(), 'wherewasi-')), 'journal.jsonl');
}

describe('resolveDuplicatePlan', () => {
	const groups = [
		group('d1', [asset('a1'), copy('b1')], ['a1']),
		group('d2', [asset('a2'), copy('b2')], ['a2'])
	];
	const duplicates = plan(groups);

	it('resolves nothing on a dry run', async () => {
		const { store, sent } = fakeStore(groups);
		const path = journalPath();

		const outcome = await resolveDuplicatePlan(duplicates, store, {
			journalPath: path,
			write: false
		});

		expect(outcome.resolved).toHaveLength(2);
		expect(sent).toEqual([]);
		expect(existsSync(path)).toBe(false);
	});

	it('keeps one, trashes the rest and journals what Immich did with each group', async () => {
		const { store, sent } = fakeStore(groups, ['d2']);
		const path = journalPath();

		const outcome = await resolveDuplicatePlan(duplicates, store, {
			journalPath: path,
			write: true
		});

		expect(sent).toEqual([
			[
				{ duplicateId: 'd1', keepAssetIds: ['a1'], trashAssetIds: ['b1'] },
				{ duplicateId: 'd2', keepAssetIds: ['a2'], trashAssetIds: ['b2'] }
			]
		]);
		expect(
			readDuplicateJournal(path).map(({ event, duplicateId }) => `${event} ${duplicateId}`)
		).toEqual(['sent d1', 'sent d2', 'resolved d1', 'failed d2']);
		expect(outcome.resolved.map(({ duplicateId }) => duplicateId)).toEqual(['d1']);
		expect(outcome.failed.map(({ resolution }) => resolution.duplicateId)).toEqual(['d2']);
	});

	it('journals a batch before sending it, in case the request fails part-way', async () => {
		const { store } = fakeStore(groups);
		store.resolve = () => Promise.reject(new Error('socket hang up'));
		const path = journalPath();

		await expect(
			resolveDuplicatePlan(duplicates, store, { journalPath: path, write: true })
		).rejects.toThrow('socket hang up');
		expect(trashedIn(readDuplicateJournal(path))).toEqual(['b1', 'b2']);
	});

	it('skips a group whose members have changed since the plan was made', async () => {
		const { store, sent } = fakeStore([
			group('d1', [asset('a1'), copy('b1'), copy('c1')], ['a1']),
			group('d2', [asset('a2'), copy('c2')], ['a2'])
		]);

		const outcome = await resolveDuplicatePlan(duplicates, store, {
			journalPath: journalPath(),
			write: true
		});

		expect(sent).toEqual([]);
		expect(outcome.drifted.map(({ duplicateId }) => duplicateId)).toEqual(['d1', 'd2']);
	});
});

describe('loadDuplicatePlan', () => {
	const resolution = { duplicateId: 'd', keep: 'a', trash: ['b'], reason: '' };

	it.each([
		['an asset listed twice', { ...resolution, trash: ['a'] }],
		['nothing to trash', { ...resolution, trash: [] }],
		['no asset to keep', { ...resolution, keep: undefined }]
	])('rejects a resolution with %s', (_, invalid) => {
		const path = journalPath();
		writeFileSync(path, JSON.stringify({ name: 'p', resolutions: [invalid], setAside: [] }));

		expect(() => loadDuplicatePlan(path)).toThrow();
	});
});
