import { readCopiesJournal, undoCopies } from '../src/lib/server/curation/copies.ts';
import { connectImmich, immichCopies } from '../src/lib/server/immich/client.ts';
import { env } from './lib/env.ts';

const BATCH_SIZE = 500;

const [journalPath] = process.argv.slice(2).filter((arg) => !arg.startsWith('--'));
if (!journalPath) throw new Error('Usage: immich-restore-copies <journal.jsonl> [--write]');

const { restore, removeFromAlbums, uncertain } = undoCopies(readCopiesJournal(journalPath));
for (const [albumId, ids] of uncertain) {
	console.log(
		`Unsure whether ${ids.length} replacements were added to ${albumId}, so leaving them: ${ids.join(' ')}`
	);
}
const removals = [...removeFromAlbums.values()].reduce((sum, ids) => sum + ids.length, 0);
if (!process.argv.includes('--write')) {
	console.log(
		`Dry run: would restore ${restore.length} assets from the trash and take ` +
			`${removals} replacements back out of their albums. Pass --write to do it.`
	);
} else {
	connectImmich(env('IMMICH_URL'), env('IMMICH_API_KEY'));
	for (let start = 0; start < restore.length; start += BATCH_SIZE) {
		await immichCopies.restore(restore.slice(start, start + BATCH_SIZE));
	}
	let failed = 0;
	for (const [albumId, ids] of removeFromAlbums) {
		for (let start = 0; start < ids.length; start += BATCH_SIZE) {
			const results = await immichCopies.removeFromAlbum(
				albumId,
				ids.slice(start, start + BATCH_SIZE)
			);
			for (const result of results.filter((result) => !result.success)) {
				console.log(`Couldn't take ${result.id} out of ${albumId}: ${result.error}`);
				failed++;
			}
		}
	}
	if (failed > 0) process.exitCode = 1;
	// Immich reports every ID it was given as restored, even one it had already
	// deleted for good.
	console.log(
		`Asked Immich to restore ${restore.length} assets and take ${removals} ` +
			`replacements back out of their albums.`
	);
}
