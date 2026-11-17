import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { planDuplicates } from '../src/lib/server/curation/duplicates.ts';
import {
	connectImmich,
	immichDuplicates,
	searchTripAssets
} from '../src/lib/server/immich/client.ts';
import { loadTrip } from '../src/lib/server/trip.ts';
import { env, timestamp } from './lib/env.ts';

const trip = loadTrip(env('TRIP_CONFIG'));
const url = env('IMMICH_URL');
connectImmich(url, env('IMMICH_API_KEY'));

const name = `duplicates-${timestamp()}`;
const plan = planDuplicates(name, await immichDuplicates.groups(), await searchTripAssets(trip));

const dir = join(env('CURATION_DIR'), 'plans');
mkdirSync(dir, { recursive: true });
const path = join(dir, `${name}.json`);
writeFileSync(path, JSON.stringify(plan, null, '\t'));

const count = (reasons: string[]) =>
	Object.entries(Object.groupBy(reasons, (reason) => reason)).map(
		([reason, all]) => `  ${all!.length}  ${reason}`
	);
console.log(`Would resolve ${plan.resolutions.length} groups, keeping:`);
console.log(count(plan.resolutions.map(({ reason }) => reason)).join('\n'));
console.log(`\nSet aside ${plan.setAside.length} groups to look at by hand:`);
for (const { reason, assetIds } of plan.setAside) {
	console.log(`  ${reason}: ${assetIds.map((id) => `${url}/photos/${id}`).join(' ')}`);
}
console.log(`\nSaved the plan to ${path}`);
