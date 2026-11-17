import {
	getAssetDuplicates,
	getAssetInfo,
	init,
	isHttpError,
	resolveDuplicates,
	restoreAssets,
	searchAssets,
	updateAssets,
	type AssetBulkUpdateDto,
	type AssetResponseDto,
	type DuplicateResolveGroupDto
} from '@immich/sdk';
import type { Trip } from '../trip.ts';

export function connectImmich(url: string, apiKey: string): void {
	init({ baseUrl: `${url.replace(/\/$/, '')}/api`, apiKey });
}

// Large responses over the tailnet often arrive cut off, probably while
// Immich is busy. Errors from Immich itself are not worth retrying.
export async function withRetries<T>(
	fn: () => Promise<T>,
	{ attempts = 5, delayMs = 500 } = {}
): Promise<T> {
	for (let attempt = 1; ; attempt++) {
		try {
			return await fn();
		} catch (error) {
			if (isHttpError(error) || attempt >= attempts) throw error;
			await new Promise((resolve) => setTimeout(resolve, delayMs * attempt));
		}
	}
}

// If a camera's clock was left on another timezone, its photos can be recorded
// up to 14 hours outside the trip. A day leaves some margin.
const SEARCH_PADDING_MS = 24 * 60 * 60 * 1000;
const PAGE_SIZE = 200;

export async function searchTripAssets(trip: Trip): Promise<AssetResponseDto[]> {
	// Pages can shift while assets are being added, repeating some across pages.
	const assets = new Map<string, AssetResponseDto>();
	let page: number | null = 1;

	while (page !== null) {
		const current: number = page;
		const { assets: results } = await withRetries(() =>
			searchAssets({
				metadataSearchDto: {
					takenAfter: new Date(trip.start.valueOf() - SEARCH_PADDING_MS).toISOString(),
					takenBefore: new Date(trip.end.valueOf() + SEARCH_PADDING_MS).toISOString(),
					withExif: true,
					withPeople: true,
					size: PAGE_SIZE,
					page: current
				}
			})
		);
		for (const asset of results.items) assets.set(asset.id, asset);
		page = results.nextPage === null ? null : Number(results.nextPage);
	}

	return [...assets.values()];
}

// Only absolute values, so that retrying or re-applying an update is harmless.
// `dateTimeRelative` would shift a photo again each time.
export type AssetUpdate = Pick<
	AssetBulkUpdateDto,
	'dateTimeOriginal' | 'timeZone' | 'latitude' | 'longitude' | 'description'
>;

export const immichAssets = {
	get: (id: string) => withRetries(() => getAssetInfo({ id })),
	update: (id: string, update: AssetUpdate) =>
		withRetries(() => updateAssets({ assetBulkUpdateDto: { ...update, ids: [id] } }))
};

export const immichDuplicates = {
	groups: () => withRetries(() => getAssetDuplicates()),
	// Not retried, since a resolve that was cut off may have gone through.
	resolve: (groups: DuplicateResolveGroupDto[]) =>
		resolveDuplicates({ duplicateResolveDto: { groups } }),
	restore: (ids: string[]) => restoreAssets({ bulkIdsDto: { ids } })
};
