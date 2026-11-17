import type { AssetResponseDto } from '@immich/sdk';
import { localTime } from './legacy-photos.ts';
import type { Plan } from './plan.ts';

const HOUR_MS = 60 * 60 * 1000;

// Plans to correct the times of `owner`'s photos from a camera whose clock was
// `offsetHours` ahead of UTC, by setting the time in the zone the photo was taken.
// A photo with a timezone is left alone, since Immich then knew its time.
export function planCameraClock(
	name: string,
	assets: AssetResponseDto[],
	{
		owner,
		model,
		offsetHours,
		zoneAt
	}: { owner: string; model: string; offsetHours: number; zoneAt: (time: number) => string }
): Plan {
	const changes = assets
		.filter(
			(asset) =>
				asset.ownerId === owner &&
				asset.exifInfo?.model === model &&
				!asset.exifInfo.timeZone &&
				asset.exifInfo.dateTimeOriginal
		)
		.map((asset) => {
			// Since Immich reads a time without a zone as UTC, this is the camera's clock.
			const before = asset.exifInfo!.dateTimeOriginal!;
			const takenAt = Date.parse(before) - offsetHours * HOUR_MS;
			const timeZone = zoneAt(takenAt);
			return {
				assetId: asset.id,
				before: { dateTimeOriginal: before, timeZone: null },
				after: { dateTimeOriginal: localTime(takenAt, timeZone), timeZone },
				reason: `${model}'s clock was ${offsetHours} hours ahead of UTC`
			};
		});
	return { name, changes };
}
