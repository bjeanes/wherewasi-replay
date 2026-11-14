import type { ServerInit } from '@sveltejs/kit/hooks';
import { building } from '$app/env';
import { MEDIA_CACHE_DIR } from '$app/env/private';
import { startSyncing } from '#lib/server/auto-sync.ts';
import { startLoadingPlaces } from '#lib/server/places.ts';

export const init: ServerInit = async () => {
	if (building) return;
	startSyncing();
	// Without place names, a page names only the few days with geotagged
	// photos, so requests wait for them. That's quick from the cache, but the
	// first start has to download them.
	await startLoadingPlaces(MEDIA_CACHE_DIR);
};
