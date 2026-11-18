import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { planDuplicates } from '../src/lib/server/curation/duplicates.ts';
import {
	connectImmich,
	immichDuplicates,
	searchAssetsTaken
} from '../src/lib/server/immich/client.ts';
import { env, timestamp } from './lib/env.ts';

const args = process.argv.slice(2);
if (args.length > 2) throw new Error('Give at most a date to start from and one to end before');
const [from, to] = args.map((arg) => {
	if (!/^\d{4}-\d{2}-\d{2}/.test(arg)) throw new Error(`${arg} isn't a date like 2010-03-01`);
	const date = new Date(arg);
	if (isNaN(date.valueOf())) throw new Error(`${arg} isn't a date`);
	return date;
});
if (from && to && from >= to) throw new Error('The range has to start before it ends');
const url = env('IMMICH_URL');
connectImmich(url, env('IMMICH_API_KEY'));

const name = `duplicates-${timestamp()}`;
const plan = planDuplicates(
	name,
	await immichDuplicates.groups(),
	await searchAssetsTaken({ takenAfter: from, takenBefore: to })
);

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
