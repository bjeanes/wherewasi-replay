import { IMMICH_API_KEY, IMMICH_URL, TRIP_CONFIG } from '$app/env/private';
import { database } from './app.ts';
import { syncTrip } from './immich/sync-trip.ts';
import { loadTrip } from './trip.ts';

const SYNC_EVERY_MS = 60 * 60 * 1000;
// The Immich SDK doesn't time out, so a request that never gets an answer
// would otherwise hold up every sync after it.
const GIVE_UP_AFTER_MS = 10 * 60 * 1000;

let syncing = false;

// Kept on globalThis because, in development, editing the server's code runs
// this again in a fresh copy of the module.
const timers = globalThis as { wherewasiSyncTimer?: ReturnType<typeof setInterval> };

// Keeps the trip's photos and faces up to date with Immich while the server
// runs. Pages read the database on every load, so a reload shows the changes.
export function startSyncing(): void {
	if (!TRIP_CONFIG) {
		console.log('TRIP_CONFIG is not set, so photos will only sync when run by hand.');
		return;
	}
	const tripPath = TRIP_CONFIG;
	clearInterval(timers.wherewasiSyncTimer);
	void sync(tripPath);
	timers.wherewasiSyncTimer = setInterval(() => sync(tripPath), SYNC_EVERY_MS).unref();
}

async function sync(tripPath: string): Promise<void> {
	if (syncing) {
		console.warn('Skipping a sync from Immich, since the last one is still going.');
		return;
	}
	syncing = true;
	let timer: ReturnType<typeof setTimeout> | undefined;
	try {
		// Read each time, so that a change to the trip applies without a restart.
		const trip = loadTrip(tripPath);
		const report = await Promise.race([
			syncTrip(database(), trip, { url: IMMICH_URL, apiKey: IMMICH_API_KEY }),
			new Promise<never>((_, reject) => {
				timer = setTimeout(() => reject(new Error('Timed out')), GIVE_UP_AFTER_MS);
			})
		]);
		console.log(
			`Synced ${report.photos} photos from Immich (${report.photosRemoved} removed), ` +
				`with ${report.peopleAdded} people added and ${report.peopleRemoved} removed.`
		);
		for (const name of report.peopleUnresolved) console.warn(`Couldn't find ${name} in Immich.`);
	} catch (error) {
		console.warn("Couldn't sync from Immich", error);
	} finally {
		clearTimeout(timer);
		syncing = false;
	}
}
