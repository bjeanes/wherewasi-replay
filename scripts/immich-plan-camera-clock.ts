import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { planCameraClock } from '../src/lib/server/curation/camera-clock.ts';
import { openDatabase } from '../src/lib/server/db.ts';
import { connectImmich, myUserId, searchTripAssets } from '../src/lib/server/immich/client.ts';
import { zoneAt } from '../src/lib/server/itinerary.ts';
import { tripData } from '../src/lib/server/trip-data.ts';
import { loadTrip } from '../src/lib/server/trip.ts';
import { env, timestamp } from './lib/env.ts';

const [model, hours] = process.argv.slice(2);
const offsetHours = Number(hours);
if (!model || !Number.isFinite(offsetHours) || offsetHours === 0) {
	throw new Error(
		'Usage: immich-plan-camera-clock <camera model> <hours its clock was ahead of UTC>'
	);
}

const trip = loadTrip(env('TRIP_CONFIG'));
const { fixes } = tripData(openDatabase(env('DATABASE_PATH')));
if (fixes.length === 0)
	throw new Error('The database has no track to place the photos. Sync it first.');
connectImmich(env('IMMICH_URL'), env('IMMICH_API_KEY'));

const name = `camera-clock-${timestamp()}`;
const plan = planCameraClock(name, await searchTripAssets(trip), {
	owner: await myUserId(),
	model,
	offsetHours,
	zoneAt: (time) => zoneAt(fixes, time)
});

const dir = join(env('CURATION_DIR'), 'plans');
mkdirSync(dir, { recursive: true });
const path = join(dir, `${name}.json`);
writeFileSync(path, JSON.stringify(plan, null, '\t'));

const zones = Object.groupBy(plan.changes, (change) => String(change.after.timeZone));
console.log(`Would correct ${plan.changes.length} photos, in:`);
for (const [zone, changes] of Object.entries(zones)) console.log(`  ${changes!.length}  ${zone}`);
console.log(`\nSaved the plan to ${path}`);
