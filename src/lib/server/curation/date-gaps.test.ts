import type { AssetResponseDto, DuplicateResponseDto } from '@immich/sdk';
import { describe, expect, it } from 'vitest';
import { planDateGaps } from './date-gaps.ts';

function asset(
	id: string,
	taken: string,
	overrides: { size?: number; width?: number; height?: number; timeZone?: string } = {}
): AssetResponseDto {
	return {
		id,
		type: 'IMAGE',
		checksum: id,
		originalFileName: `${id}.jpg`,
		originalMimeType: 'image/jpeg',
		fileCreatedAt: taken,
		localDateTime: taken,
		width: overrides.width ?? 640,
		height: overrides.height ?? 480,
		people: [],
		exifInfo: {
			dateTimeOriginal: taken,
			timeZone: overrides.timeZone ?? null,
			modifyDate: '2021-06-25T10:00:00+00:00',
			fileSizeInByte: overrides.size ?? 80_000
		}
	} as unknown as AssetResponseDto;
}

function plan(assets: AssetResponseDto[], suggested: string) {
	const group: DuplicateResponseDto = {
		duplicateId: 'd',
		assets,
		suggestedKeepAssetIds: [suggested]
	};
	return planDateGaps('test', [group], assets);
}

describe('planDateGaps', () => {
	it("gives the photo kept its earliest copy's date, then resolves the group", () => {
		const best = asset('best', '2009-07-23T22:43:41+00:00', { size: 90_000 });
		const early = asset('early', '2008-08-02T16:06:12+00:00', { timeZone: 'UTC+10' });

		expect(plan([best, early], 'best')).toEqual({
			dates: {
				name: 'test-dates',
				changes: [
					{
						assetId: 'best',
						before: { dateTimeOriginal: '2009-07-23T22:43:41+00:00', timeZone: null },
						after: { dateTimeOriginal: '2008-08-03T02:06:12+10:00', timeZone: 'UTC+10' },
						reason: "the earliest copy's date, from early.jpg"
					}
				]
			},
			duplicates: {
				name: 'test-duplicates',
				resolutions: [
					{
						duplicateId: 'd',
						keep: 'best',
						trash: ['early'],
						reason: "Immich's suggestion, the largest file, with the earliest date"
					}
				],
				setAside: []
			}
		});
	});

	it('only resolves the group when the photo kept already has the earliest date', () => {
		const best = asset('best', '2008-08-02T16:06:12+00:00', { size: 90_000 });
		const later = asset('later', '2009-07-23T22:43:41+00:00');

		const { dates, duplicates } = plan([best, later], 'best');

		expect(dates.changes).toEqual([]);
		expect(duplicates.resolutions.map((resolution) => resolution.keep)).toEqual(['best']);
	});

	it('leaves out groups whose dates a timezone could explain', () => {
		const { dates, duplicates } = plan(
			[asset('a', '2009-07-23T10:00:00+00:00'), asset('b', '2009-07-24T10:00:00+00:00')],
			'a'
		);

		expect([...dates.changes, ...duplicates.resolutions, ...duplicates.setAside]).toEqual([]);
	});

	it.each([
		['a reset clock', '2005-01-01T00:00:12+00:00'],
		['a reset clock, hours later', '2005-01-01T02:13:00+00:00'],
		['a date before digital cameras', '1980-06-01T12:00:00+00:00']
	])('sets aside a group whose earliest date looks like %s', (_, taken) => {
		const { duplicates } = plan(
			[asset('best', '2009-07-23T22:43:41+00:00', { size: 90_000 }), asset('early', taken)],
			'best'
		);

		expect(duplicates.setAside.map((aside) => aside.reason)).toEqual([
			"the earliest date looks like a camera's default"
		]);
	});

	it('sets aside copies with different aspect ratios, which are probably different photos', () => {
		const { duplicates } = plan(
			[
				asset('best', '2009-07-23T22:43:41+00:00', { size: 90_000 }),
				asset('early', '2008-08-02T16:06:12+00:00', { width: 480, height: 480 })
			],
			'best'
		);

		expect(duplicates.setAside.map((aside) => aside.reason)).toEqual([
			'the copies have different aspect ratios'
		]);
	});

	it('sets aside copies from different cameras', () => {
		const best = asset('best', '2009-07-23T22:43:41+00:00', { size: 90_000 });
		const early = asset('early', '2008-08-02T16:06:12+00:00');
		best.exifInfo!.model = 'iPhone';
		early.exifInfo!.model = 'DMC-LX3';

		expect(plan([best, early], 'best').duplicates.setAside.map((aside) => aside.reason)).toEqual([
			'the copies are from different cameras'
		]);
	});

	it('sends the earliest moment in UTC when neither copy has a zone', () => {
		const best = asset('best', '2009-07-23T22:43:41+00:00', { size: 90_000 });
		const early = asset('early', '2008-08-02T16:06:12+00:00');

		expect(plan([best, early], 'best').dates.changes[0].after).toEqual({
			dateTimeOriginal: '2008-08-02T16:06:12.000Z'
		});
	});
});
