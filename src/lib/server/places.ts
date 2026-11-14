import { mkdir, readFile, rename, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { inflateRawSync } from 'node:zlib';
import { distanceKm, type LatLng } from '../geo.ts';

// Every town of over 1,000 people, and every capital, from GeoNames (CC BY 4.0).
// Smaller lists leave out villages such as Ambleside and Hvar, so that a city
// 40 km away gets the credit.
const SOURCE = 'https://download.geonames.org/export/dump/cities1000.zip';
const SEARCH_KM = 50;
const MIN_TOWNS = 100_000; // fewer than this, and a cached copy is broken
// Weighs a place's size against how far away it is, so that a big city wins
// in its suburbs but a town still wins in its own centre.
const NEAR_KM = 2;

export interface Town extends LatLng {
	name: string;
	country: string; // ISO 3166 code
	population: number;
}

// Names the place a position is in, for people rather than for an address:
// "London" rather than the suburb, but "Versailles" rather than "Paris".
export function nameOf(towns: Towns, position: LatLng): Town | undefined {
	return towns.remember(position, () => {
		let best: Town | undefined;
		let bestScore = 0;
		for (const place of towns.near(position)) {
			const km = distanceKm(place, position);
			if (km > SEARCH_KM) continue;
			// Some seats of government are listed without a population.
			const score = Math.max(place.population, 1) / (km + NEAR_KM) ** 2;
			if (score > bestScore) [best, bestScore] = [place, score];
		}
		return best;
	});
}

// Towns bucketed by whole degrees, so that a lookup only measures those within
// reach instead of the whole world.
export class Towns {
	#cells = new Map<string, Town[]>();
	// Names already worked out, by position to about a kilometre, since every
	// page load names thousands of photos, mostly in the same few places.
	#named = new Map<string, Town | undefined>();

	remember(position: LatLng, name: () => Town | undefined): Town | undefined {
		const key = `${position.latitude.toFixed(2)},${position.longitude.toFixed(2)}`;
		if (!this.#named.has(key)) this.#named.set(key, name());
		return this.#named.get(key);
	}

	get size(): number {
		let size = 0;
		for (const cell of this.#cells.values()) size += cell.length;
		return size;
	}

	constructor(towns: Town[]) {
		for (const town of towns) {
			const key = Towns.#cell(town.latitude, town.longitude);
			if (!this.#cells.has(key)) this.#cells.set(key, []);
			this.#cells.get(key)!.push(town);
		}
	}

	*near({ latitude, longitude }: LatLng): Iterable<Town> {
		// A degree of longitude is narrowest far north, so look wide enough there.
		const reach = Math.ceil(
			SEARCH_KM / (111 * Math.cos((Math.min(Math.abs(latitude), 85) * Math.PI) / 180))
		);
		for (let dLat = -1; dLat <= 1; dLat++) {
			for (let dLng = -reach; dLng <= reach; dLng++) {
				yield* this.#cells.get(Towns.#cell(latitude + dLat, longitude + dLng)) ?? [];
			}
		}
	}

	static #cell(latitude: number, longitude: number): string {
		return `${Math.floor(latitude)},${((Math.floor(longitude) + 540) % 360) - 180}`;
	}
}

// Parses GeoNames' tab-separated "geoname" table. Parts of a city, such as
// Paris's arrondissements and London's districts, are left out so that the
// city itself is named.
export function parsePlaces(text: string): Town[] {
	const places: Town[] = [];
	for (const line of text.split('\n')) {
		const columns = line.split('\t');
		if (columns.length < 15) continue;
		const [, name, , , latitude, longitude, , featureCode, country] = columns;
		if (featureCode === 'PPLX') continue;
		places.push({
			name,
			latitude: Number(latitude),
			longitude: Number(longitude),
			country,
			population: Number(columns[14]) || 0
		});
	}
	return places;
}

let loaded: Towns | undefined;

// The towns, once they've loaded.
export function towns(): Towns | undefined {
	return loaded;
}

export async function startLoadingPlaces(cacheDir: string | undefined): Promise<void> {
	try {
		loaded = await loadPlaces(cacheDir);
		console.log('Loaded place names from GeoNames.');
	} catch (error) {
		console.warn("Couldn't load place names from GeoNames, so Immich's will do for now.", error);
	}
}

// Fetches the list from GeoNames the first time, and keeps it in the cache
// directory, when there is one, for the next start.
export async function loadPlaces(cacheDir: string | undefined): Promise<Towns> {
	const cached = cacheDir && join(cacheDir, 'geonames', 'cities1000.txt');
	if (cached) {
		try {
			const towns = new Towns(parsePlaces(await readFile(cached, 'utf8')));
			if (towns.size >= MIN_TOWNS) return towns;
		} catch {
			// Not cached yet.
		}
	}
	const response = await fetch(SOURCE, { signal: AbortSignal.timeout(60_000) });
	if (!response.ok) throw new Error(`GeoNames returned ${response.status} for ${SOURCE}`);
	const text = unzipOnly(new Uint8Array(await response.arrayBuffer()));
	if (cached) {
		await mkdir(dirname(cached), { recursive: true });
		await writeFile(`${cached}.tmp`, text);
		await rename(`${cached}.tmp`, cached);
	}
	return new Towns(parsePlaces(text));
}

// The zip holds a single file, so this reads its first entry rather than
// pulling in a zip library. The sizes come from the directory at the end of
// the archive, since the entry's own header can leave them out.
function unzipOnly(zip: Uint8Array): string {
	const view = new DataView(zip.buffer, zip.byteOffset, zip.byteLength);
	let end = zip.byteLength - 22;
	while (end >= 0 && view.getUint32(end, true) !== 0x06054b50) end--;
	if (end < 0) throw new Error('Not a zip file');
	if (view.getUint16(end + 10, true) !== 1) throw new Error('Expected a single file in the zip');
	const entry = view.getUint32(end + 16, true);
	const method = view.getUint16(entry + 10, true);
	const compressedSize = view.getUint32(entry + 20, true);
	const header = view.getUint32(entry + 42, true);
	const nameLength = view.getUint16(header + 26, true);
	const extraLength = view.getUint16(header + 28, true);
	const start = header + 30 + nameLength + extraLength;
	const data = zip.subarray(start, start + compressedSize);
	if (method === 0) return new TextDecoder().decode(data);
	if (method !== 8) throw new Error(`Unsupported zip compression method ${method}`);
	return new TextDecoder().decode(inflateRawSync(data));
}
