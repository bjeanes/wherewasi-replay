import { IMMICH_URL } from '$app/env/private';
import { database } from '#lib/server/app.ts';
import { tripData } from '#lib/server/trip-data.ts';
import type { PageServerLoad } from './$types';

export const load: PageServerLoad = () => ({
	...tripData(database()),
	// Only the origin, so that any credentials in IMMICH_URL never reach the browser.
	immichUrl: new URL(IMMICH_URL).origin
});
