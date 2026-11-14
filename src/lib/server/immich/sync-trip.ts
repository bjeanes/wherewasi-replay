import type { DatabaseSync } from 'node:sqlite';
import type { Trip } from '../trip.ts';
import { connectImmich, searchTripAssets } from './client.ts';
import { listPeople } from './people.ts';
import { syncImmich, type SyncReport } from './sync.ts';

export async function syncTrip(
	db: DatabaseSync,
	trip: Trip,
	immich: { url: string; apiKey: string }
): Promise<SyncReport> {
	connectImmich(immich.url, immich.apiKey);
	const [people, assets] = await Promise.all([listPeople(), searchTripAssets(trip)]);
	return syncImmich(db, { people, assets, clockOffsets: trip.cameraClockOffsets });
}
