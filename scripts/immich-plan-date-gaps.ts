import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { planDateGaps } from '../src/lib/server/curation/date-gaps.ts';
import {
	connectImmich,
	immichDuplicates,
	searchAssetsTaken
} from '../src/lib/server/immich/client.ts';
import { env, timestamp } from './lib/env.ts';

const url = env('IMMICH_URL');
connectImmich(url, env('IMMICH_API_KEY'));

const name = `date-gaps-${timestamp()}`;
const { dates, duplicates } = planDateGaps(
	name,
	await immichDuplicates.groups(),
	await searchAssetsTaken()
);

const dir = join(env('CURATION_DIR'), 'plans');
mkdirSync(dir, { recursive: true });
const datesPath = join(dir, `${dates.name}.json`);
const duplicatesPath = join(dir, `${duplicates.name}.json`);
writeFileSync(datesPath, JSON.stringify(dates, null, '\t'));
writeFileSync(duplicatesPath, JSON.stringify(duplicates, null, '\t'));

console.log(
	`Would resolve ${duplicates.resolutions.length} groups, ` +
		`first giving ${dates.changes.length} of the photos kept their earliest copy's date.`
);
console.log(`\nSet aside ${duplicates.setAside.length} groups to look at by hand:`);
for (const { reason, assetIds } of duplicates.setAside) {
	console.log(`  ${reason}: ${assetIds.map((id) => `${url}/photos/${id}`).join(' ')}`);
}
console.log(`\nApply ${datesPath} first, then resolve ${duplicatesPath}.`);
