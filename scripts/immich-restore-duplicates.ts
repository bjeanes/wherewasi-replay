import { readDuplicateJournal, trashedIn } from '../src/lib/server/curation/duplicates.ts';
import { connectImmich, immichDuplicates } from '../src/lib/server/immich/client.ts';
import { env } from './lib/env.ts';

const BATCH_SIZE = 500;

const [journalPath] = process.argv.slice(2).filter((arg) => !arg.startsWith('--'));
if (!journalPath) throw new Error('Usage: immich-restore-duplicates <journal.jsonl> [--write]');

const ids = trashedIn(readDuplicateJournal(journalPath));
if (!process.argv.includes('--write')) {
	console.log(`Dry run: would restore ${ids.length} assets from the trash. Pass --write to do it.`);
} else {
	connectImmich(env('IMMICH_URL'), env('IMMICH_API_KEY'));
	for (let start = 0; start < ids.length; start += BATCH_SIZE) {
		await immichDuplicates.restore(ids.slice(start, start + BATCH_SIZE));
	}
	// Immich reports every ID it was given as restored, even one it had already
	// deleted for good.
	console.log(`Asked Immich to restore ${ids.length} assets from the trash.`);
}
