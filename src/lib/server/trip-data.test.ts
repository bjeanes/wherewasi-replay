import { describe, expect, it } from 'vitest';
import { openDatabase } from './db.ts';
import { tripData } from './trip-data.ts';

describe('tripData', () => {
	it('pools precise fixes and only places what is precise enough to map', () => {
		const db = openDatabase(':memory:');
		db.exec(`
			INSERT INTO people (id, name) VALUES (1, 'Bo'), (2, 'Remy');
			INSERT INTO track_points (id, occurred_at, latitude, longitude, accuracy) VALUES
				(1, 86400000, 48.85, 2.35, NULL),
				(2, 0, 51.5, -0.12, NULL),
				(3, 21600000, 37.45, 126.7, 50000),
				(4, 43200000, 41.9, 12.5, NULL);
			INSERT INTO track_point_people (track_point_id, person_id) VALUES (1, 1), (2, 1), (3, 2), (4, 2);
			INSERT INTO notes (id, person_id, occurred_at, body) VALUES
				(1, 1, 86400000, 'Paris'), (2, 2, 21600000, 'Incheon, apparently');
			INSERT INTO note_locations (note_id, track_point_id) VALUES (1, 1), (2, 3);
			INSERT INTO legacy_points (note_id, kind, tweet_id, has_photo) VALUES
				(1, 'tweet', '10768398381', 0), (2, 'post', NULL, 0);
			INSERT INTO photos (id, taken_at, latitude, longitude, kind) VALUES
				('geotagged', 3600000, 51.5, -0.12, 'image'),
				('untagged', 50400000, NULL, NULL, 'image');
		`);

		const data = tripData(db);

		expect(data.fixes).toEqual([
			{ time: 0, longitude: -0.12, latitude: 51.5, personId: 1 },
			{ time: 3600000, longitude: -0.12, latitude: 51.5, personId: null },
			{ time: 43200000, longitude: 12.5, latitude: 41.9, personId: 2 },
			{ time: 86400000, longitude: 2.35, latitude: 48.85, personId: 1 }
		]);
		expect(data.notes.map(({ body, place, tweetId }) => ({ body, place, tweetId }))).toEqual([
			{ body: 'Incheon, apparently', place: null, tweetId: null },
			{ body: 'Paris', place: { longitude: 2.35, latitude: 48.85 }, tweetId: '10768398381' }
		]);
		expect(data.photos.map(({ id, place }) => ({ id, place }))).toEqual([
			{ id: 'geotagged', place: { longitude: -0.12, latitude: 51.5 } },
			{ id: 'untagged', place: null }
		]);
		expect(data.people.map((person) => person.name)).toEqual(['Bo', 'Remy']);
	});

	it('includes who is pictured, and marks only those with points or notes as travellers', () => {
		const db = openDatabase(':memory:');
		db.exec(`
			INSERT INTO people (id, name) VALUES (1, 'Bo'), (2, 'Pat');
			INSERT INTO track_points (id, occurred_at, latitude, longitude) VALUES (1, 0, 51.5, -0.12);
			INSERT INTO track_point_people (track_point_id, person_id) VALUES (1, 1);
			INSERT INTO notes (person_id, occurred_at, body) VALUES (NULL, 0, 'Nobody wrote this');
			INSERT INTO photos (id, taken_at, kind) VALUES ('together', 0, 'image'), ('empty', 0, 'image');
			INSERT INTO pictured_people (photo_id, person_id) VALUES ('together', 2), ('together', 1);
		`);

		const data = tripData(db);

		expect(data.people.map(({ name, traveller }) => ({ name, traveller }))).toEqual([
			{ name: 'Bo', traveller: true },
			{ name: 'Pat', traveller: false }
		]);
		expect(Object.fromEntries(data.photos.map(({ id, pictured }) => [id, pictured]))).toEqual({
			together: [1, 2],
			empty: []
		});
	});

	it("captions the old app's photos with the posts they were shared with", () => {
		const db = openDatabase(':memory:');
		db.exec(`
			INSERT INTO track_points (id, occurred_at, latitude, longitude) VALUES (1, 0, 51.5, -0.12);
			INSERT INTO notes (id, occurred_at, body) VALUES (1, 0, 'Notre Dame!');
			INSERT INTO legacy_points (id, track_point_id, note_id, kind, has_photo) VALUES (529, 1, 1, 'post', 1);
			INSERT INTO photos (id, taken_at, kind, file_name) VALUES
				('posted', 0, 'image', 'wherewasi-529.jpg'),
				('other', 0, 'image', 'IMG_0529.JPG');
		`);

		const data = tripData(db);

		expect(Object.fromEntries(data.photos.map(({ id, caption }) => [id, caption?.body]))).toEqual({
			posted: 'Notre Dame!',
			other: undefined
		});
		expect(data.days.map(({ photos, notes }) => ({ photos, notes }))).toEqual([
			{ photos: 2, notes: 0 }
		]);
	});
});
