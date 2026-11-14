import { execFileSync } from 'node:child_process';
import { openDatabase } from '../src/lib/server/db.ts';
import { importLegacyPoints, parsePoint } from '../src/lib/server/legacy/import.ts';
import { readCopyBlock } from '../src/lib/server/legacy/pg-copy.ts';
import { loadTrip } from '../src/lib/server/trip.ts';

function env(name: string): string {
	const value = process.env[name];
	if (!value) throw new Error(`${name} is not set`);
	return value;
}

const trip = loadTrip(env('TRIP_CONFIG'));
const db = openDatabase(env('DATABASE_PATH'));

const sql = execFileSync(
	'pg_restore',
	['--data-only', '--table=points', '--file=-', env('LEGACY_DUMP')],
	{
		encoding: 'utf8',
		maxBuffer: 64 * 1024 * 1024
	}
);
const points = readCopyBlock(sql, 'points').map(parsePoint);

const summary = importLegacyPoints(db, trip, points);
const total = Object.values(summary.trackPoints).reduce((sum, n) => sum + n, 0);
console.log(
	`Imported ${total} track points ${JSON.stringify(summary.trackPoints)} and ${summary.notes} notes. ` +
		`Skipped ${summary.skipped} of ${points.length} points as outside the trip or excluded, ` +
		`and removed ${summary.removed} imported before.`
);
