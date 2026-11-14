import { mkdirSync } from 'node:fs';
import { dirname } from 'node:path';
import { applyPlan, type Plan } from '../../src/lib/server/curation/plan.ts';
import { connectImmich, immichAssets } from '../../src/lib/server/immich/client.ts';
import { env } from './env.ts';

export async function runPlan(
	plan: Plan,
	{ journalPath, write }: { journalPath: string; write: boolean }
): Promise<void> {
	connectImmich(env('IMMICH_URL'), env('IMMICH_API_KEY'));
	mkdirSync(dirname(journalPath), { recursive: true });

	let outcome;
	try {
		outcome = await applyPlan(plan, immichAssets, { journalPath, write });
	} catch (error) {
		if (write) console.error(`Stopped early. Any changes already applied are in ${journalPath}`);
		throw error;
	}

	for (const { change, actual } of outcome.drifted) {
		console.log(
			`Skipped ${change.assetId}: expected ${JSON.stringify(change.before)} ` +
				`but found ${JSON.stringify(actual)}`
		);
	}
	if (write) {
		console.log(`Applied ${outcome.applied.length} changes, journalled to ${journalPath}`);
	} else {
		console.log(
			`Dry run: would apply ${outcome.applied.length} changes. Pass --write to apply them.`
		);
	}
	console.log(
		`Skipped ${outcome.drifted.length} assets that have changed since the plan was made.`
	);
}
