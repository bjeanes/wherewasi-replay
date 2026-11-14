import { join } from 'node:path';
import { loadPlan } from '../src/lib/server/curation/plan.ts';
import { env, timestamp } from './lib/env.ts';
import { runPlan } from './lib/run-plan.ts';

const [planPath] = process.argv.slice(2).filter((arg) => !arg.startsWith('--'));
if (!planPath) throw new Error('Usage: immich-apply <plan.json> [--write]');

const plan = loadPlan(planPath);
await runPlan(plan, {
	journalPath: join(env('CURATION_DIR'), 'journal', `${plan.name}-${timestamp()}.jsonl`),
	write: process.argv.includes('--write')
});
