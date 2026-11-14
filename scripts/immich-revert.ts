import { basename, join } from 'node:path';
import { readJournal, revertPlan } from '../src/lib/server/curation/plan.ts';
import { env, timestamp } from './lib/env.ts';
import { runPlan } from './lib/run-plan.ts';

const [journalPath] = process.argv.slice(2).filter((arg) => !arg.startsWith('--'));
if (!journalPath) throw new Error('Usage: immich-revert <journal.jsonl> [--write]');

const name = `revert-${basename(journalPath, '.jsonl')}`;
const { plan, irreversible } = revertPlan(name, readJournal(journalPath));

for (const entry of irreversible) {
	const empty = Object.keys(entry.before).filter(
		(field) => entry.before[field as keyof typeof entry.before] == null
	);
	console.log(`Can't revert ${entry.assetId}: it had no ${empty.join(' or ')} before`);
}
await runPlan(plan, {
	journalPath: join(env('CURATION_DIR'), 'journal', `${name}-${timestamp()}.jsonl`),
	write: process.argv.includes('--write')
});
