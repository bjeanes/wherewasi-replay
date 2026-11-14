import { openDatabase } from '../src/lib/server/db.ts';
import { syncTrip } from '../src/lib/server/immich/sync-trip.ts';
import { loadTrip } from '../src/lib/server/trip.ts';
import { env } from './lib/env.ts';

const report = await syncTrip(openDatabase(env('DATABASE_PATH')), loadTrip(env('TRIP_CONFIG')), {
	url: env('IMMICH_URL'),
	apiKey: env('IMMICH_API_KEY')
});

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
