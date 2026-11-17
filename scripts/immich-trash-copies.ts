import { mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { loadCopiesPlan, trashCopies } from '../src/lib/server/curation/copies.ts';
import {
	connectImmich,
	immichCopies,
	myUserId,
	searchTripAssets,
	tripAlbums
} from '../src/lib/server/immich/client.ts';
import { loadTrip } from '../src/lib/server/trip.ts';
import { env, timestamp } from './lib/env.ts';

const [planPath] = process.argv.slice(2).filter((arg) => !arg.startsWith('--'));
if (!planPath) throw new Error('Usage: immich-trash-copies <plan.json> [--write]');

const write = process.argv.includes('--write');
const plan = loadCopiesPlan(planPath);
const trip = loadTrip(env('TRIP_CONFIG'));
connectImmich(env('IMMICH_URL'), env('IMMICH_API_KEY'));

const dir = join(env('CURATION_DIR'), 'journal');
mkdirSync(dir, { recursive: true });
const journalPath = join(dir, `${plan.name}-${timestamp()}.jsonl`);

let outcome;
try {
	outcome = await trashCopies(
		plan,
		{
			...immichCopies,
			owner: myUserId,
			assets: () => searchTripAssets(trip),
			albums: () => tripAlbums(trip)
		},
		{ journalPath, write }
	);
} catch (error) {
	if (write) console.error(`Stopped early. Everything sent to Immich so far is in ${journalPath}`);
	throw error;
}

for (const { replacement, albumId, error } of outcome.kept) {
	console.log(`Kept ${replacement.assetId}: couldn't add its replacement to ${albumId}: ${error}`);
}
if (outcome.kept.length > 0) {
	console.log(
		'A replacement may now be in some of its albums alongside the copy that was kept. ' +
			'Restoring from the journal takes it back out.'
	);
}
if (outcome.kept.length > 0) process.exitCode = 1;
if (write) {
	console.log(`Trashed ${outcome.trashed.length} assets, journalled to ${journalPath}`);
} else {
	console.log(`Dry run: would trash ${outcome.trashed.length} assets. Pass --write to do it.`);
}
console.log(`Skipped ${outcome.drifted.length} assets that have changed since the plan was made.`);
