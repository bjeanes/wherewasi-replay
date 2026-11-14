import { describe, expect, it } from 'vitest';
import { openDatabase } from './db.ts';
import { tripData } from './trip-data.ts';

describe('tripData', () => {
	it('builds a trail per person and leaves coarse locations off the map', () => {
		const db = openDatabase(':memory:');
		db.exec(`
			INSERT INTO people (id, name) VALUES (1, 'Bo'), (2, 'Remy');
			INSERT INTO track_points (id, occurred_at, latitude, longitude, accuracy) VALUES
				(1, 2000, 48.85, 2.35, NULL),
				(2, 1000, 51.5, -0.12, NULL),
				(3, 1500, 37.45, 126.7, 50000),
				(4, 1200, 41.9, 12.5, NULL);
			INSERT INTO track_point_people (track_point_id, person_id) VALUES (1, 1), (2, 1), (3, 2), (4, 2);
			INSERT INTO notes (id, person_id, occurred_at, body) VALUES
				(1, 1, 2000, 'Paris'), (2, 2, 1500, 'Incheon, apparently');
			INSERT INTO note_locations (note_id, track_point_id) VALUES (1, 1), (2, 3);
			INSERT INTO photos (id, taken_at, latitude, longitude, kind) VALUES
				('geotagged', 1100, 51.5, -0.12, 'image'),
				('untagged', 1300, NULL, NULL, 'image');
		`);

		const data = tripData(db);

		expect(data.trails).toEqual([
			{
				personId: 1,
				points: [
					[-0.12, 51.5, 1000],
					[2.35, 48.85, 2000]
				]
			},
			{ personId: 2, points: [[12.5, 41.9, 1200]] }
		]);
		expect(data.notes.map((note) => note.body)).toEqual(['Paris']);
		expect(data.photos.map((photo) => photo.id)).toEqual(['geotagged']);
		expect(data.people.map((person) => person.name)).toEqual(['Bo', 'Remy']);
	});
});
