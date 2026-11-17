import type { DatabaseSync } from 'node:sqlite';
import type { AssetResponseDto } from '@immich/sdk';
import { transaction } from '../db.ts';

export interface ImmichPerson {
	id: string;
	name: string;
}

interface PeopleReport {
	peopleAdded: number;
	peopleRemoved: number;
	peopleLinked: string[];
	peopleMerged: string[];
	peopleUnresolved: string[];
}

export interface SyncReport extends PeopleReport {
	photos: number;
	duplicatesSkipped: number;
	photosRemoved: number;
}

// Immich doesn't record merges. When people are merged, the merged IDs simply
// stop existing and their faces move to the person kept. If someone vanishes
// and enough of the photos they were last seen in now show a person who wasn't
// in them before, we take it that they were merged into that person.
const MERGE_EVIDENCE = 0.5; // more than this share of their photos
const MERGE_MIN_PHOTOS = 3; // and at least this many

export function syncImmich(
	db: DatabaseSync,
	{
		people,
		assets,
		clockOffsets = new Map()
	}: {
		people: ImmichPerson[];
		assets: AssetResponseDto[];
		clockOffsets?: Map<string, number>;
	}
): SyncReport {
	const { photos, duplicatesSkipped } = choosePhotos(assets);
	if (photos.length === 0 && db.prepare('SELECT 1 FROM photos LIMIT 1').get()) {
		throw new Error(
			'Immich returned no photos for the trip, so not removing the ones synced before'
		);
	}

	return transaction(db, () => {
		const report = syncPeople(db, people, photos);
		const photosRemoved = syncPhotos(
			db,
			photos,
			new Set(people.map((person) => person.id)),
			clockOffsets
		);
		report.peopleRemoved = removeUnreferencedPeople(db);
		return { ...report, photos: photos.length, duplicatesSkipped, photosRemoved };
	});
}

// Immich gives every asset in a group of duplicates the same `duplicateId`.
// Keeping the largest file favours the original over smaller copies. An asset
// without a thumbhash hasn't been processed yet, so it has nothing to show and
// hasn't been checked for duplicates either. It's picked up by a later sync.
export function choosePhotos(assets: AssetResponseDto[]) {
	const viewable = assets.filter(
		(asset) =>
			!asset.isTrashed &&
			asset.thumbhash !== null &&
			(asset.visibility === 'timeline' || asset.visibility === 'archive') &&
			(asset.type === 'IMAGE' || asset.type === 'VIDEO')
	);

	const groups = duplicateGroups(viewable);

	const size = (asset: AssetResponseDto) => asset.exifInfo?.fileSizeInByte ?? 0;
	const located = (asset: AssetResponseDto) =>
		asset.exifInfo?.latitude != null && asset.exifInfo?.longitude != null;
	const photos = groups.map((group) => {
		const best = group.reduce((best, asset) => (size(asset) > size(best) ? asset : best));
		// A smaller copy may know where it was taken when the original doesn't,
		// perhaps because Google added a location to it.
		const donor = located(best) ? undefined : group.find(located);
		if (!donor) return best;
		return {
			...best,
			exifInfo: {
				...best.exifInfo,
				latitude: donor.exifInfo!.latitude,
				longitude: donor.exifInfo!.longitude,
				city: donor.exifInfo!.city,
				state: donor.exifInfo!.state,
				country: donor.exifInfo!.country
			}
		};
	});

	return { photos, duplicatesSkipped: viewable.length - photos.length };
}

const LOST_ZONE_MS = 14 * 60 * 60 * 1000; // the furthest a lost timezone can shift a time
const ZONE_STEP_MS = 15 * 60 * 1000; // timezones differ in whole steps of this
const SAME_SECOND_MS = 2000; // give or take this

// Groups Immich's duplicates, plus copies it hasn't matched yet. Those are
// files with the same camera-style name (a counter of three or more digits),
// the same extension give or take its case, and the same camera, unless one has
// lost its camera details. An edited copy may carry a short suffix, as in
// `IMG_0659_2`. Re-exported copies can also lose their timezone, which shifts
// the time by whole quarter hours but leaves the seconds alone.
export function duplicateGroups(assets: AssetResponseDto[]): AssetResponseDto[][] {
	const parent = new Map(assets.map((asset) => [asset, asset]));
	const cameras = new Map(
		assets.map((asset) => [asset, new Set(asset.exifInfo?.model ? [asset.exifInfo.model] : [])])
	);
	const root = (asset: AssetResponseDto): AssetResponseDto => {
		while (parent.get(asset) !== asset) asset = parent.get(asset)!;
		return asset;
	};
	const join = (a: AssetResponseDto, b: AssetResponseDto) => {
		const [rootA, rootB] = [root(a), root(b)];
		if (rootA === rootB) return;
		parent.set(rootA, rootB);
		cameras.set(rootB, new Set([...cameras.get(rootA)!, ...cameras.get(rootB)!]));
	};
	// A copy without camera details can join one camera's group, but not bridge
	// two of them.
	const oneCamera = (a: AssetResponseDto, b: AssetResponseDto) =>
		new Set([...cameras.get(root(a))!, ...cameras.get(root(b))!]).size <= 1;

	const byDuplicateId = new Map<string, AssetResponseDto>();
	for (const asset of assets) {
		if (!asset.duplicateId) continue;
		const first = byDuplicateId.get(asset.duplicateId);
		if (first) join(asset, first);
		else byDuplicateId.set(asset.duplicateId, asset);
	}

	const byName = new Map<string, { asset: AssetResponseDto; edited: boolean }[]>();
	for (const asset of assets) {
		const name = cameraName(asset.originalFileName);
		if (!name) continue;
		const key = `${asset.type}|${name.base}|${name.extension}`;
		const bucket = byName.get(key) ?? [];
		bucket.push({ asset, edited: name.edited });
		byName.set(key, bucket);
	}

	for (const bucket of byName.values()) {
		for (const { asset, edited } of bucket) {
			const candidates = bucket.filter(
				(other) =>
					other.asset !== asset &&
					!(edited && other.edited) &&
					shiftedByZone(asset, other.asset) !== undefined
			);
			candidates.sort((a, b) => shiftedByZone(asset, a.asset)! - shiftedByZone(asset, b.asset)!);
			const closest = candidates.find((other) => oneCamera(asset, other.asset));
			if (closest) join(asset, closest.asset);
		}
	}

	const groups = new Map<AssetResponseDto, AssetResponseDto[]>();
	for (const asset of assets) {
		const key = root(asset);
		const group = groups.get(key) ?? [];
		group.push(asset);
		groups.set(key, group);
	}
	return [...groups.values()];
}

export function cameraName(
	fileName: string
): { base: string; extension: string; edited: boolean } | undefined {
	const match = /^(.*\d{3,})(_\d{1,2})?\.([^.]+)$/.exec(fileName);
	if (!match) return undefined;
	return {
		base: match[1].toLowerCase(),
		extension: match[3].toLowerCase(),
		edited: match[2] !== undefined
	};
}

// How far apart two copies' times are, if the difference could only be a lost
// timezone.
function shiftedByZone(a: AssetResponseDto, b: AssetResponseDto): number | undefined {
	const difference = Math.abs(Date.parse(a.fileCreatedAt) - Date.parse(b.fileCreatedAt));
	if (difference > LOST_ZONE_MS) return undefined;
	const offStep = difference % ZONE_STEP_MS;
	if (Math.min(offStep, ZONE_STEP_MS - offStep) > SAME_SECOND_MS) return undefined;
	return difference;
}

function syncPeople(
	db: DatabaseSync,
	people: ImmichPerson[],
	photos: AssetResponseDto[]
): PeopleReport {
	const report: PeopleReport = {
		peopleAdded: 0,
		peopleRemoved: 0,
		peopleLinked: [],
		peopleMerged: [],
		peopleUnresolved: []
	};
	const byId = new Map(people.map((person) => [person.id, person]));
	const named = people.filter((person) => person.name.trim() !== '');

	const previousPersonIdsByPhoto = new Map<string, Set<string>>();
	for (const row of db
		.prepare(
			`SELECT photo_id, immich_person_id FROM pictured_people
			 JOIN people ON people.id = pictured_people.person_id
			 WHERE immich_person_id IS NOT NULL`
		)
		.all() as { photo_id: string; immich_person_id: string }[]) {
		previousPersonIdsByPhoto.set(
			row.photo_id,
			(previousPersonIdsByPhoto.get(row.photo_id) ?? new Set()).add(row.immich_person_id)
		);
	}
	const currentFaces = new Map(
		photos.map((photo) => [photo.id, new Set((photo.people ?? []).map((person) => person.id))])
	);

	const rows = db.prepare('SELECT id, name, immich_person_id FROM people').all() as {
		id: number;
		name: string;
		immich_person_id: string | null;
	}[];
	const rename = db.prepare('UPDATE people SET name = ? WHERE id = ?');
	const link = db.prepare('UPDATE people SET immich_person_id = ?, name = ? WHERE id = ?');

	// Anyone else in a photo would only be "new" in it because they've just been
	// named, so they can't show a merge.
	const alreadyLinked = new Set(
		rows.map((row) => row.immich_person_id).filter((id) => id !== null)
	);
	const rowByImmichId = new Map<string, number>();
	const unresolved: typeof rows = [];
	for (const row of rows) {
		const person = row.immich_person_id === null ? undefined : byId.get(row.immich_person_id);
		if (!person) {
			unresolved.push(row);
			continue;
		}
		if (person.name.trim() !== '' && person.name !== row.name) rename.run(person.name, row.id);
		rowByImmichId.set(person.id, row.id);
	}

	// A vanished person keeps their old ID and faces until they're resolved, so
	// a later sync can try again.
	for (const row of unresolved) {
		const target =
			(row.immich_person_id &&
				mergedInto(row.immich_person_id, previousPersonIdsByPhoto, currentFaces, alreadyLinked)) ||
			onlyPersonNamed(row.name, named);
		const person = target ? byId.get(target) : undefined;
		if (!person) {
			report.peopleUnresolved.push(row.name);
			continue;
		}

		const existing = rowByImmichId.get(person.id);
		if (existing === undefined) {
			link.run(person.id, person.name || row.name, row.id);
			rowByImmichId.set(person.id, row.id);
			report.peopleLinked.push(row.name);
		} else {
			mergePeople(db, row.id, existing);
			report.peopleMerged.push(`${row.name} into ${person.name}`);
		}
	}

	// Only people pictured in the trip, rather than everyone named in Immich.
	const pictured = new Set(photos.flatMap((photo) => (photo.people ?? []).map(({ id }) => id)));
	const insert = db.prepare('INSERT INTO people (name, immich_person_id) VALUES (?, ?)');
	for (const person of named) {
		if (rowByImmichId.has(person.id) || !pictured.has(person.id)) continue;
		rowByImmichId.set(person.id, Number(insert.run(person.name, person.id).lastInsertRowid));
		report.peopleAdded++;
	}

	return report;
}

function mergedInto(
	goneId: string,
	previousPersonIdsByPhoto: Map<string, Set<string>>,
	currentFaces: Map<string, Set<string>>,
	alreadyLinked: Set<string>
): string | undefined {
	const photosOfGone = [...previousPersonIdsByPhoto].filter(([, ids]) => ids.has(goneId));
	if (photosOfGone.length < MERGE_MIN_PHOTOS) return undefined;

	const newcomers = new Map<string, number>();
	for (const [photoId, before] of photosOfGone) {
		for (const id of currentFaces.get(photoId) ?? []) {
			if (alreadyLinked.has(id) && !before.has(id)) newcomers.set(id, (newcomers.get(id) ?? 0) + 1);
		}
	}

	const [best, second] = [...newcomers].sort((a, b) => b[1] - a[1]);
	if (!best || best[1] <= photosOfGone.length * MERGE_EVIDENCE) return undefined;
	if (second && second[1] === best[1]) return undefined;
	return best[0];
}

function onlyPersonNamed(name: string, named: ImmichPerson[]): string | undefined {
	const matches = named.filter((person) => person.name === name);
	return matches.length === 1 ? matches[0].id : undefined;
}

// Found through the schema's foreign keys, so that the legacy tables and any
// added later are covered without being listed here.
function referencesToPeople(db: DatabaseSync): { tbl: string; col: string }[] {
	return db
		.prepare(
			`SELECT m.name AS tbl, f."from" AS col FROM sqlite_schema m
			 JOIN pragma_foreign_key_list(m.name) f
			 WHERE m.type = 'table' AND lower(f."table") = 'people'
			   AND (f."to" IS NULL OR f."to" = 'id')`
		)
		.all() as { tbl: string; col: string }[];
}

const quote = (name: string) => `"${name.replaceAll('"', '""')}"`;

function mergePeople(db: DatabaseSync, from: number, into: number): void {
	for (const { tbl, col } of referencesToPeople(db)) {
		db.prepare(`UPDATE OR IGNORE ${quote(tbl)} SET ${quote(col)} = ? WHERE ${quote(col)} = ?`).run(
			into,
			from
		);
		// Whatever is left would have duplicated a row the other person already
		// has, assuming the only constraint the update can break is uniqueness.
		db.prepare(`DELETE FROM ${quote(tbl)} WHERE ${quote(col)} = ?`).run(from);
	}
	db.prepare('DELETE FROM people WHERE id = ?').run(from);
}

// Being pictured in the trip counts as a reference.
function removeUnreferencedPeople(db: DatabaseSync): number {
	const unreferenced = referencesToPeople(db)
		.map(
			({ tbl, col }) => `NOT EXISTS (SELECT 1 FROM ${quote(tbl)} WHERE ${quote(col)} = people.id)`
		)
		.join(' AND ');
	return Number(db.prepare(`DELETE FROM people WHERE ${unreferenced || 'TRUE'}`).run().changes);
}

function syncPhotos(
	db: DatabaseSync,
	photos: AssetResponseDto[],
	stillInImmich: Set<string>,
	clockOffsets: Map<string, number>
): number {
	const upsert = db.prepare(
		`INSERT INTO photos
		   (id, taken_at, time_zone, latitude, longitude, kind, duration_ms, width, height, thumbhash,
		    city, state, country, file_name)
		 VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
		 ON CONFLICT (id) DO UPDATE SET
		   taken_at = excluded.taken_at, time_zone = excluded.time_zone,
		   latitude = excluded.latitude, longitude = excluded.longitude,
		   kind = excluded.kind, duration_ms = excluded.duration_ms,
		   width = excluded.width, height = excluded.height, thumbhash = excluded.thumbhash,
		   city = excluded.city, state = excluded.state, country = excluded.country,
		   file_name = excluded.file_name`
	);
	// Keeps the faces of anyone who has vanished from Immich but is unresolved.
	const vanished = JSON.stringify(
		(
			db
				.prepare('SELECT id, immich_person_id FROM people WHERE immich_person_id IS NOT NULL')
				.all() as {
				id: number;
				immich_person_id: string;
			}[]
		)
			.filter((row) => !stillInImmich.has(row.immich_person_id))
			.map((row) => row.id)
	);
	const clearPictured = db.prepare(
		`DELETE FROM pictured_people WHERE photo_id = ?
		 AND person_id NOT IN (SELECT value FROM json_each(?))`
	);
	const addPictured = db.prepare(
		`INSERT OR IGNORE INTO pictured_people (photo_id, person_id)
		 SELECT ?, id FROM people WHERE immich_person_id = ?`
	);

	for (const photo of photos) {
		const exif = photo.exifInfo;
		// Only photos without a timezone, since a camera that recorded one knew
		// what time it was.
		const offsetHours = exif?.timeZone ? 0 : (clockOffsets.get(exif?.model ?? '') ?? 0);
		const takenAt = Date.parse(photo.fileCreatedAt) + offsetHours * 3_600_000;
		if (isNaN(takenAt)) throw new Error(`Photo ${photo.id} has an unreadable time`);
		upsert.run(
			photo.id,
			takenAt,
			exif?.timeZone ?? null,
			exif?.latitude ?? null,
			exif?.longitude ?? null,
			photo.type === 'VIDEO' ? 'video' : 'image',
			photo.duration === null ? null : Math.round(photo.duration),
			photo.width,
			photo.height,
			photo.thumbhash,
			exif?.city ?? null,
			exif?.state ?? null,
			exif?.country ?? null,
			photo.originalFileName
		);
		clearPictured.run(photo.id, vanished);
		for (const person of photo.people ?? []) addPictured.run(photo.id, person.id);
	}

	return Number(
		db
			.prepare('DELETE FROM photos WHERE id NOT IN (SELECT value FROM json_each(?))')
			.run(JSON.stringify(photos.map((photo) => photo.id))).changes
	);
}
