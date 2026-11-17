import { mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { loadDuplicatePlan, resolveDuplicatePlan } from '../src/lib/server/curation/duplicates.ts';
import { connectImmich, immichDuplicates } from '../src/lib/server/immich/client.ts';
import { env, timestamp } from './lib/env.ts';

const [planPath] = process.argv.slice(2).filter((arg) => !arg.startsWith('--'));
if (!planPath) throw new Error('Usage: immich-resolve-duplicates <plan.json> [--write]');

const write = process.argv.includes('--write');
const plan = loadDuplicatePlan(planPath);
connectImmich(env('IMMICH_URL'), env('IMMICH_API_KEY'));

const dir = join(env('CURATION_DIR'), 'journal');
mkdirSync(dir, { recursive: true });
const journalPath = join(dir, `${plan.name}-${timestamp()}.jsonl`);

let outcome;
try {
	outcome = await resolveDuplicatePlan(plan, immichDuplicates, { journalPath, write });
} catch (error) {
	if (write) console.error(`Stopped early. Every group sent to Immich so far is in ${journalPath}`);
	throw error;
}

for (const { resolution, error } of outcome.failed) {
	console.log(`Couldn't resolve ${resolution.duplicateId}: ${error}`);
}
if (outcome.failed.length > 0) process.exitCode = 1;
if (write) {
	console.log(`Resolved ${outcome.resolved.length} groups, journalled to ${journalPath}`);
} else {
	console.log(`Dry run: would resolve ${outcome.resolved.length} groups. Pass --write to do it.`);
}
console.log(`Skipped ${outcome.drifted.length} groups that have changed since the plan was made.`);
