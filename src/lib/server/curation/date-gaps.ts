import type { AssetResponseDto, DuplicateResponseDto } from '@immich/sdk';
import { choose, WIDEST_ZONE_GAP_MS, type DuplicatePlan } from './duplicates.ts';
import { localTime } from './legacy-photos.ts';
import { intlZone } from './library-times.ts';
import type { Plan } from './plan.ts';

const ASPECT_RATIO_TOLERANCE = 0.01;
const EARLIEST_PLAUSIBLE = Date.UTC(1995, 0, 1);

export interface DateGapPlans {
	// Applied first, so that the photo being kept has the earliest date.
	dates: Plan;
	duplicates: DuplicatePlan;
}

// Since a copy can't be older than the photo, the photo being kept takes the
// earliest copy's date.
export function planDateGaps(
	name: string,
	groups: DuplicateResponseDto[],
	inScope: AssetResponseDto[]
): DateGapPlans {
	const byId = new Map(inScope.map((asset) => [asset.id, asset]));
	const plans: DateGapPlans = {
		dates: { name: `${name}-dates`, changes: [] },
		duplicates: { name: `${name}-duplicates`, resolutions: [], setAside: [] }
	};

	for (const group of groups) {
		const assets = group.assets.map((asset) => byId.get(asset.id));
		if (!assets.every((asset) => asset !== undefined)) continue;
		const times = assets.map(takenAt);
		if (times.some(isNaN) || Math.max(...times) - Math.min(...times) <= WIDEST_ZONE_GAP_MS)
			continue;

		const setAside = (reason: string) =>
			plans.duplicates.setAside.push({
				duplicateId: group.duplicateId,
				assetIds: assets.map((asset) => asset.id),
				reason
			});
		const earliest = assets[times.indexOf(Math.min(...times))];
		if (looksLikeDefault(earliest)) {
			setAside("the earliest date looks like a camera's default");
			continue;
		}
		const ratios = assets.map((asset) => aspectRatio(asset));
		const tolerance = ASPECT_RATIO_TOLERANCE;
		if (ratios.some((ratio) => ratio === undefined || Math.abs(ratio - ratios[0]!) > tolerance)) {
			setAside('the copies have different aspect ratios');
			continue;
		}
		const models = new Set(assets.flatMap((asset) => asset.exifInfo?.model ?? []));
		if (models.size > 1) {
			setAside('the copies are from different cameras');
			continue;
		}
		const choice = choose(assets, group.suggestedKeepAssetIds, { checkSameShot: false });
		if ('setAside' in choice) {
			setAside(choice.setAside);
			continue;
		}

		const { keep } = choice;
		if (takenAt(keep) > takenAt(earliest)) {
			const exif = keep.exifInfo;
			const zone = earliest.exifInfo?.timeZone || exif?.timeZone;
			plans.dates.changes.push({
				assetId: keep.id,
				before: {
					dateTimeOriginal: exif?.dateTimeOriginal ?? null,
					timeZone: exif?.timeZone ?? null
				},
				// Like the other planners, this sends the local time with the zone's offset.
				after: zone
					? { dateTimeOriginal: localTime(takenAt(earliest), intlZone(zone)), timeZone: zone }
					: { dateTimeOriginal: new Date(takenAt(earliest)).toISOString() },
				reason: `the earliest copy's date, from ${earliest.originalFileName}`
			});
		}
		plans.duplicates.resolutions.push({
			duplicateId: group.duplicateId,
			keep: keep.id,
			trash: assets.filter((asset) => asset !== keep).map((asset) => asset.id),
			reason: `${choice.reason}, with the earliest date`
		});
	}

	return plans;
}

function takenAt(asset: AssetResponseDto): number {
	return Date.parse(asset.exifInfo?.dateTimeOriginal ?? asset.fileCreatedAt);
}

// A camera whose clock was reset starts again on 1 January, often of a year
// before it was made.
function looksLikeDefault(asset: AssetResponseDto): boolean {
	const local = asset.localDateTime ?? asset.fileCreatedAt;
	return takenAt(asset) < EARLIEST_PLAUSIBLE || /-01-01T/.test(local);
}

function aspectRatio(asset: AssetResponseDto): number | undefined {
	if (!asset.width || !asset.height) return undefined;
	return Math.max(asset.width, asset.height) / Math.min(asset.width, asset.height);
}
