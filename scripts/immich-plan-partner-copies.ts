import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { planPartnerCopies } from '../src/lib/server/curation/copies.ts';
import {
	connectImmich,
	myUserId,
	searchTripAssets,
	tripAlbums
} from '../src/lib/server/immich/client.ts';
import { loadTrip } from '../src/lib/server/trip.ts';
import { env, timestamp } from './lib/env.ts';

const trip = loadTrip(env('TRIP_CONFIG'));
const url = env('IMMICH_URL');
connectImmich(url, env('IMMICH_API_KEY'));

const name = `partner-copies-${timestamp()}`;
const plan = planPartnerCopies(
	name,
	await searchTripAssets(trip),
	await myUserId(),
	await tripAlbums(trip)
);

const dir = join(env('CURATION_DIR'), 'plans');
mkdirSync(dir, { recursive: true });
const path = join(dir, `${name}.json`);
writeFileSync(path, JSON.stringify(plan, null, '\t'));

const albums = new Set(plan.replacements.flatMap((replacement) => replacement.albums));
console.log(
	`Would trash ${plan.replacements.length} of your assets that a partner also has, ` +
		`after adding the partner's copy to ${albums.size} albums.`
);
console.log(`\nSet aside ${plan.setAside.length} to look at by hand:`);
for (const { reason, assetId, replacement } of plan.setAside) {
	console.log(`  ${reason}: ${url}/photos/${assetId} ${url}/photos/${replacement}`);
}
console.log(`\nSaved the plan to ${path}`);
