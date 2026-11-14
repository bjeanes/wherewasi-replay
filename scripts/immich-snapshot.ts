import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { connectImmich, searchTripAssets } from '../src/lib/server/immich/client.ts';
import { loadTrip } from '../src/lib/server/trip.ts';
import { env, timestamp } from './lib/env.ts';

const trip = loadTrip(env('TRIP_CONFIG'));
connectImmich(env('IMMICH_URL'), env('IMMICH_API_KEY'));

const takenAt = new Date().toISOString();
const assets = await searchTripAssets(trip);

const dir = join(env('CURATION_DIR'), 'snapshots');
mkdirSync(dir, { recursive: true });
const path = join(dir, `${timestamp()}.json`);
writeFileSync(path, JSON.stringify({ trip: trip.name, takenAt, assets }, null, '\t'));

console.log(`Saved ${assets.length} assets to ${path}`);
