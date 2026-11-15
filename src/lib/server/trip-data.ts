import type { DatabaseSync } from 'node:sqlite';
import type { Fix, Note, Photo, Place, TripData } from '../trip.ts';
import { groupPositionAt, withoutSpikes } from '../track.ts';
import { itinerary } from './itinerary.ts';
import { nameOf, towns } from './places.ts';
import { findStale } from './stale.ts';

// Points this coarse, such as tweets with stale locations, could put things in
// the wrong country.
const MAP_ACCURACY_METRES = 10_000;

export function tripData(db: DatabaseSync): TripData {
	const points = db
		.prepare(
			`SELECT track_points.id, occurred_at, longitude, latitude, accuracy, person_id
			 FROM track_points
			 LEFT JOIN track_point_people ON track_point_id = track_points.id`
		)
		.all() as {
		id: number;
		occurred_at: number;
		longitude: number;
		latitude: number;
		accuracy: number | null;
		person_id: number | null;
	}[];

	const photoRows = db
		.prepare(
			`SELECT id, taken_at, kind, width, height, thumbhash, longitude, latitude, city, country
			 FROM photos ORDER BY taken_at`
		)
		.all() as {
		id: string;
		taken_at: number;
		kind: 'image' | 'video';
		width: number | null;
		height: number | null;
		thumbhash: string | null;
		longitude: number | null;
		latitude: number | null;
		city: string | null;
		country: string | null;
	}[];

	// Every precise location, whoever it came from, with stale ones and spikes
	// set aside. Notes and photos at those places aren't placed on the map.
	const candidates = [
		...points
			.filter((point) => point.accuracy === null || point.accuracy <= MAP_ACCURACY_METRES)
			.map((point) => ({
				key: `point:${point.id}`,
				time: point.occurred_at,
				longitude: point.longitude,
				latitude: point.latitude,
				personId: point.person_id
			})),
		...photoRows
			.filter((photo) => photo.longitude !== null && photo.latitude !== null)
			.map((photo) => ({
				key: `photo:${photo.id}`,
				time: photo.taken_at,
				longitude: photo.longitude!,
				latitude: photo.latitude!,
				personId: null
			}))
	].sort((a, b) => a.time - b.time);
	const stale = findStale(
		candidates.map((candidate, index) => ({ ...candidate, id: index, occurredAt: candidate.time }))
	);
	const kept = withoutSpikes(candidates.filter((_, index) => !stale.has(index)));
	const placed = new Set(kept.map(({ key }) => key));
	const fixes: Fix[] = kept.map(({ time, longitude, latitude, personId }) => ({
		time,
		longitude,
		latitude,
		personId
	}));

	const people = (
		db
			.prepare(
				`SELECT id, name, immich_person_id IS NOT NULL AS has_face,
				   EXISTS (SELECT 1 FROM track_point_people WHERE person_id = people.id)
				     OR EXISTS (SELECT 1 FROM notes WHERE person_id = people.id) AS traveller
				 FROM people
				 WHERE traveller OR EXISTS (SELECT 1 FROM pictured_people WHERE person_id = people.id)
				 ORDER BY name`
			)
			.all() as { id: number; name: string; has_face: number; traveller: number }[]
	).map(({ id, name, has_face, traveller }) => ({
		id,
		name,
		hasFace: has_face === 1,
		traveller: traveller === 1
	}));

	const noteRows = db
		.prepare(
			`SELECT notes.id, notes.person_id, notes.occurred_at, body, tweet_id,
				   track_points.id AS point_id, longitude, latitude, accuracy
				 FROM notes
				 LEFT JOIN note_locations ON note_locations.note_id = notes.id
				 LEFT JOIN track_points ON track_points.id = note_locations.track_point_id
				 LEFT JOIN legacy_points ON legacy_points.note_id = notes.id
				 ORDER BY notes.occurred_at`
		)
		.all() as {
		id: number;
		person_id: number | null;
		occurred_at: number;
		body: string;
		tweet_id: string | null;
		point_id: number | null;
		longitude: number | null;
		latitude: number | null;
		accuracy: number | null;
	}[];

	// The old app's photos were uploaded to Immich named after their point.
	const captionOf = new Map(
		(
			db
				.prepare(
					`SELECT photos.id AS photo_id, legacy_points.note_id
					 FROM photos
					 JOIN legacy_points ON photos.file_name = 'wherewasi-' || legacy_points.id || '.jpg'
					 WHERE legacy_points.note_id IS NOT NULL`
				)
				.all() as { photo_id: string; note_id: number }[]
		).map(({ photo_id, note_id }) => [photo_id, note_id])
	);
	const captioned = new Set(captionOf.values());

	// Places are named from GeoNames once it has loaded, at the photo or note's
	// own location or else where the group was. Until then, only Immich's names
	// for the photos with GPS are known. Either way, a location that was set
	// aside as stale or a spike doesn't name a place.
	const known = towns();
	const countries = new Intl.DisplayNames(['en-AU'], { type: 'region' });
	const placeAt = (time: number, own: Place | null) => {
		const position = own ?? toLatLng(groupPositionAt(fixes, time));
		const town = known && position && nameOf(known, position);
		return town ? { city: town.name, country: countries.of(town.country) ?? town.country } : {};
	};
	const { days, local } = itinerary(fixes, [
		...photoRows.map((row) => {
			const own = placed.has(`photo:${row.id}`) ? placeOf({ ...row, accuracy: null }) : null;
			return {
				time: row.taken_at,
				kind: 'photo' as const,
				...(known ? placeAt(row.taken_at, own) : own && { city: row.city, country: row.country })
			};
		}),
		...noteRows.map((row) => ({
			time: row.occurred_at,
			kind: captioned.has(row.id) ? ('caption' as const) : ('note' as const),
			...(known &&
				!captioned.has(row.id) &&
				placeAt(row.occurred_at, placed.has(`point:${row.point_id}`) ? placeOf(row) : null))
		}))
	]);
	const localNotes = local.slice(photoRows.length);

	const notes = noteRows.map((row, index): Note => ({
		id: row.id,
		personId: row.person_id,
		occurredAt: row.occurred_at,
		body: row.body,
		tweetId: row.tweet_id,
		place: placed.has(`point:${row.point_id}`) ? placeOf(row) : null,
		timeZone: localNotes[index].timeZone,
		day: localNotes[index].date
	}));

	const pictured: Record<string, number[]> = {};
	for (const { photo_id, person_id } of db
		.prepare(
			`SELECT photo_id, person_id FROM pictured_people
			 JOIN people ON people.id = person_id ORDER BY name`
		)
		.all() as { photo_id: string; person_id: number }[]) {
		(pictured[photo_id] ??= []).push(person_id);
	}

	const photos = photoRows.map((row, index): Photo => ({
		id: row.id,
		takenAt: row.taken_at,
		kind: row.kind,
		width: row.width,
		height: row.height,
		thumbhash: row.thumbhash,
		pictured: pictured[row.id] ?? [],
		caption: notes.find((note) => note.id === captionOf.get(row.id)) ?? null,
		place: placed.has(`photo:${row.id}`) ? placeOf({ ...row, accuracy: null }) : null,
		timeZone: local[index].timeZone,
		day: local[index].date
	}));

	return { people, fixes, notes, photos, days };
}

function toLatLng(position: [number, number] | undefined): Place | null {
	return position ? { longitude: position[0], latitude: position[1] } : null;
}

function placeOf(row: {
	longitude: number | null;
	latitude: number | null;
	accuracy: number | null;
}): Place | null {
	if (row.longitude === null || row.latitude === null) return null;
	if (row.accuracy !== null && row.accuracy > MAP_ACCURACY_METRES) return null;
	return { longitude: row.longitude, latitude: row.latitude };
}
