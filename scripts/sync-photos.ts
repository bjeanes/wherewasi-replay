import { openDatabase } from '../src/lib/server/db.ts';
import { connectImmich, searchTripAssets } from '../src/lib/server/immich/client.ts';
import { listPeople } from '../src/lib/server/immich/people.ts';
import { syncImmich } from '../src/lib/server/immich/sync.ts';
import { loadTrip } from '../src/lib/server/trip.ts';
import { env } from './lib/env.ts';

const trip = loadTrip(env('TRIP_CONFIG'));
const db = openDatabase(env('DATABASE_PATH'));
connectImmich(env('IMMICH_URL'), env('IMMICH_API_KEY'));

const [people, assets] = await Promise.all([listPeople(), searchTripAssets(trip)]);
const report = syncImmich(db, { people, assets, clockOffsets: trip.cameraClockOffsets });

console.log(
	`Synced ${report.photos} photos, skipping ${report.duplicatesSkipped} duplicates ` +
		`and removing ${report.photosRemoved} no longer in the trip.`
);
console.log(
	`Added ${report.peopleAdded} people pictured in the trip, ` +
		`and removed ${report.peopleRemoved} no longer in it.`
);
for (const name of report.peopleLinked) console.log(`Linked ${name} to Immich.`);
for (const merge of report.peopleMerged) console.log(`Merged ${merge}, as Immich had.`);
for (const name of report.peopleUnresolved) {
	console.log(`Couldn't find ${name} in Immich. Name them there, or check for duplicates.`);
}
