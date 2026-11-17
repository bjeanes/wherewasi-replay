import type { AssetResponseDto } from '@immich/sdk';
import { describe, expect, it } from 'vitest';
import { planCameraClock } from './camera-clock.ts';

function photo(id: string, overrides: Partial<AssetResponseDto> = {}): AssetResponseDto {
	const { exifInfo, ...rest } = overrides;
	return {
		id,
		ownerId: 'me',
		...rest,
		exifInfo: {
			model: 'DMC-LX3',
			dateTimeOriginal: '2010-04-10T12:00:00+00:00',
			timeZone: null,
			...exifInfo
		}
	} as AssetResponseDto;
}

const options = {
	owner: 'me',
	model: 'DMC-LX3',
	offsetHours: 10,
	zoneAt: () => 'Europe/Paris'
};

describe('planCameraClock', () => {
	it("sets the time in the photo's zone, from a clock 10 hours ahead of UTC", () => {
		expect(planCameraClock('p', [photo('a')], options).changes).toEqual([
			{
				assetId: 'a',
				before: { dateTimeOriginal: '2010-04-10T12:00:00+00:00', timeZone: null },
				after: { dateTimeOriginal: '2010-04-10T04:00:00+02:00', timeZone: 'Europe/Paris' },
				reason: "DMC-LX3's clock was 10 hours ahead of UTC"
			}
		]);
	});

	it('looks up the zone at the moment the photo was taken', () => {
		const asked: number[] = [];
		planCameraClock('p', [photo('a')], {
			...options,
			zoneAt: (time) => (asked.push(time), 'UTC')
		});

		expect(asked).toEqual([Date.parse('2010-04-10T02:00:00Z')]);
	});

	it("leaves photos with a timezone, from another camera, or someone else's", () => {
		const plan = planCameraClock(
			'p',
			[
				photo('zoned', { exifInfo: { timeZone: 'UTC+10' } }),
				photo('iphone', { exifInfo: { model: 'iPhone 3GS' } }),
				photo('partner', { ownerId: 'partner' }),
				photo('undated', { exifInfo: { dateTimeOriginal: null } })
			],
			options
		);

		expect(plan.changes).toEqual([]);
	});
});
