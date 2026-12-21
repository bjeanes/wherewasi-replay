import {
	addAssetsToAlbum,
	deleteAssets,
	getAllAlbums,
	getAssetDuplicates,
	getAssetInfo,
	getMyUser,
	init,
	isHttpError,
	removeAssetFromAlbum,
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

export function searchTripAssets(
	trip: Trip,
	{ albumIds }: { albumIds?: string[] } = {}
): Promise<AssetResponseDto[]> {
	return searchAssetsTaken({
		takenAfter: new Date(trip.start.valueOf() - SEARCH_PADDING_MS),
		takenBefore: new Date(trip.end.valueOf() + SEARCH_PADDING_MS),
		albumIds
	});
}

export async function searchAssetsTaken({
	takenAfter,
	takenBefore,
	albumIds
}: { takenAfter?: Date; takenBefore?: Date; albumIds?: string[] } = {}): Promise<
	AssetResponseDto[]
> {
	// If an asset's date changes mid-search, it can turn up twice or be missed.
	const assets = new Map<string, AssetResponseDto>();
	let cursor: string | undefined;

	do {
		const current = cursor;
		const { assets: results } = await withRetries(() =>
			searchAssets({
				metadataSearchDto: {
					filter: {
						...((takenAfter || takenBefore) && {
							takenAt: { gte: takenAfter?.toISOString(), lte: takenBefore?.toISOString() }
						}),
						...(albumIds && { albumIds: { all: albumIds } })
					},
					withExif: true,
					withPeople: true,
					size: PAGE_SIZE,
					cursor: current
				}
			})
		);
		for (const asset of results.items) assets.set(asset.id, asset);
		cursor = results.nextCursor ?? undefined;
	} while (cursor !== undefined);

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

// Not retried, since a request that was cut off may have gone through.
export const immichCopies = {
	addToAlbum: (id: string, ids: string[]) => addAssetsToAlbum({ id, bulkIdsDto: { ids } }),
	trash: (ids: string[]) => deleteAssets({ assetBulkDeleteDto: { ids, force: false } }),
	removeFromAlbum: (id: string, ids: string[]) => removeAssetFromAlbum({ id, bulkIdsDto: { ids } }),
	restore: (ids: string[]) => restoreAssets({ bulkIdsDto: { ids } })
};

export const myUserId = async () => (await withRetries(() => getMyUser())).id;

// Maps each of the trip's assets to the albums it's in.
export async function tripAlbums(trip: Trip): Promise<Map<string, string[]>> {
	const albums = new Map<string, string[]>();
	for (const album of await withRetries(() => getAllAlbums({}))) {
		for (const asset of await searchTripAssets(trip, { albumIds: [album.id] })) {
			albums.set(asset.id, [...(albums.get(asset.id) ?? []), album.id]);
		}
	}
	return albums;
}
