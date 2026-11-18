import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import {
	parseExifCsv,
	planLibraryTimes,
	type LibraryTimesConfig
} from '../src/lib/server/curation/library-times.ts';
import { connectImmich, myUserId, searchAssetsTaken } from '../src/lib/server/immich/client.ts';
import { env, timestamp } from './lib/env.ts';

const [csvPath, configPath] = process.argv.slice(2);
if (!csvPath || !configPath) {
	throw new Error('Usage: immich-plan-library-times <exiftool CSV> <config JSON>');
}
const config = JSON.parse(readFileSync(configPath, 'utf8')) as LibraryTimesConfig;
if (!Array.isArray(config.homes) || config.homes.length === 0) {
	throw new Error(`${configPath} needs a list of homes`);
}
const dates = [
	config.since,
	...config.homes.map((home) => home.from),
	...(config.clocks ?? []).flatMap((clock) => [clock.from, clock.to])
].filter((date) => date !== undefined);
const unreadable = dates.filter((date) => isNaN(Date.parse(date)));
if (unreadable.length > 0) throw new Error(`${configPath} has unreadable dates: ${unreadable}`);
const starts = config.homes.map((home) => Date.parse(home.from));
if (starts.some((start, i) => i > 0 && start <= starts[i - 1])) {
	throw new Error(`${configPath} needs its homes in order, earliest first`);
}
const exif = parseExifCsv(readFileSync(csvPath, 'utf8'));

const url = env('IMMICH_URL');
connectImmich(url, env('IMMICH_API_KEY'));
const name = `library-times-${timestamp()}`;
const plan = planLibraryTimes(name, await searchAssetsTaken(), exif, config, {
	owner: await myUserId()
});

const dir = join(env('CURATION_DIR'), 'plans');
mkdirSync(dir, { recursive: true });
const path = join(dir, `${name}.json`);
writeFileSync(path, JSON.stringify(plan, null, '\t'));

const count = (reasons: string[]) =>
	Object.entries(Object.groupBy(reasons, (reason) => reason))
		.sort(([, a], [, b]) => b!.length - a!.length)
		.map(([reason, all]) => `  ${all!.length}  ${reason}`);
console.log(`Would correct ${plan.changes.length} photos, from:`);
console.log(count(plan.changes.map(({ reason }) => reason)).join('\n'));
console.log(`\nSet aside ${plan.setAside.length} photos to look at by hand:`);
console.log(count(plan.setAside.map(({ reason }) => reason)).join('\n'));
console.log(`\nSaved the plan to ${path}`);
