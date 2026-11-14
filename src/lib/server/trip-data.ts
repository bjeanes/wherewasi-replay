import type { DatabaseSync } from 'node:sqlite';
import type { LocatedNote, LocatedPhoto, Trail, TripData } from '../trip.ts';

// Points this coarse, such as tweets with stale locations, could put things in
// the wrong country.
const MAP_ACCURACY_METRES = 10_000;

export function tripData(db: DatabaseSync): TripData {
	const points = db
		.prepare(
			`SELECT person_id, longitude, latitude, occurred_at FROM track_points
			 JOIN track_point_people ON track_point_id = track_points.id
			 WHERE accuracy IS NULL OR accuracy <= ?
			 ORDER BY person_id, occurred_at`
		)
		.all(MAP_ACCURACY_METRES) as {
		person_id: number;
		longitude: number;
		latitude: number;
		occurred_at: number;
	}[];

	const trails = new Map<number, Trail>();
	for (const point of points) {
		let trail = trails.get(point.person_id);
		if (!trail) trails.set(point.person_id, (trail = { personId: point.person_id, points: [] }));
		trail.points.push([point.longitude, point.latitude, point.occurred_at]);
	}

	const people = (
		db
			.prepare(
				`SELECT id, name, immich_person_id IS NOT NULL AS has_face FROM people
				 WHERE id IN (SELECT person_id FROM track_point_people)
				    OR id IN (SELECT person_id FROM notes)
				 ORDER BY name`
			)
			.all() as { id: number; name: string; has_face: number }[]
	).map(({ id, name, has_face }) => ({ id, name, hasFace: has_face === 1 }));

	const notes = db
		.prepare(
			`SELECT notes.id, notes.person_id AS personId, notes.occurred_at AS occurredAt, body,
			   longitude, latitude, accuracy
			 FROM notes
			 JOIN note_locations ON note_id = notes.id
			 JOIN track_points ON track_points.id = note_locations.track_point_id
			 WHERE accuracy IS NULL OR accuracy <= ?
			 ORDER BY notes.occurred_at`
		)
		.all(MAP_ACCURACY_METRES) as unknown as LocatedNote[];

	const photos = db
		.prepare(
			`SELECT id, taken_at AS takenAt, longitude, latitude FROM photos
			 WHERE latitude IS NOT NULL AND longitude IS NOT NULL
			 ORDER BY taken_at`
		)
		.all() as unknown as LocatedPhoto[];

	return { people, trails: [...trails.values()], notes, photos };
}
