import { describe, expect, it } from 'vitest';
import { openDatabase } from '../db.ts';
import type { Trip } from '../trip.ts';
import {
	importLegacyPoints,
	parsePoint,
	TWEET_ACCURACY_METRES,
	type LegacyPoint
} from './import.ts';

const trip: Trip = {
	name: 'Test trip',
	start: new Date('2010-03-20T00:00:00Z'),
	end: new Date('2010-06-06T00:00:00Z'),
	cameraClockOffsets: new Map(),
	legacy: {
		users: new Map([
			[1, 'Bo'],
			[3, 'Remy']
		]),
		excludePointIds: [497]
	}
};

function point(overrides: Partial<LegacyPoint>): LegacyPoint {
	return {
		id: 1,
		userId: 1,
		occurredAt: new Date('2010-04-10T12:00:00Z'),
		latitude: 48.8584,
		longitude: 2.2945,
		place: 'Paris, France',
		message: null,
		tweetId: null,
		hasPhoto: false,
		...overrides
	};
}

const points = [
	point({ id: 10 }),
	point({ id: 11, message: 'At the Eiffel Tower', hasPhoto: true }),
	point({ id: 12, userId: 3, message: 'Croissants', tweetId: '11982436291' }),
	point({ id: 13, hasPhoto: true }),
	point({ id: 14, userId: 4 }),
	point({ id: 15, userId: null }),
	point({ id: 16, occurredAt: new Date('2010-06-06T00:00:00Z') }),
	point({ id: 497, message: 'Test' })
];

describe('parsePoint', () => {
	it('reads the timestamp as UTC and the picture column as a flag', () => {
		const parsed = parsePoint({
			id: '529',
			user_id: '1',
			occurred_at: '2010-03-20 20:27:26',
			latitude: '-27.39',
			longitude: '153.11',
			location: 'Airport Dr, Brisbane Airport QLD 4007, Australia',
			message: 'In airport about to fly to Korea',
			tweet_id: null,
			picture: 'picture.jpeg'
		});

		expect(parsed.occurredAt.toISOString()).toBe('2010-03-20T20:27:26.000Z');
		expect(parsed.hasPhoto).toBe(true);
		expect(parsed.userId).toBe(1);
	});
});

describe('parsePoint blanks', () => {
	const row = {
		id: '1',
		user_id: '1',
		occurred_at: '2010-04-10 12:00:00',
		latitude: '48.85',
		longitude: '2.29',
		location: '',
		message: '  ',
		tweet_id: '0',
		picture: ''
	};

	it('treats blank values and a zero tweet ID as absent', () => {
		expect(parsePoint(row)).toMatchObject({
			place: null,
			message: null,
			tweetId: null,
			hasPhoto: false
		});
	});

	it('rejects a time it cannot read', () => {
		expect(() => parsePoint({ ...row, occurred_at: 'soon' })).toThrow(
			'Point 1 has an unreadable time'
		);
	});
});

describe('importLegacyPoints', () => {
	it('imports the trip members’ points within the trip, minus exclusions', () => {
		const db = openDatabase(':memory:');
		const summary = importLegacyPoints(db, trip, points);

		expect(summary).toEqual({
			trackPoints: { location: 1, post: 2, tweet: 1 },
			notes: 2,
			skipped: 4,
			removed: 0
		});
		expect(
			db
				.prepare(
					`SELECT legacy_points.id, kind, has_photo, people.name AS person, accuracy, body
					 FROM legacy_points
					 JOIN track_points ON track_points.id = legacy_points.track_point_id
					 JOIN track_point_people USING (track_point_id)
					 JOIN people ON people.id = track_point_people.person_id
					 LEFT JOIN notes ON notes.id = legacy_points.note_id
					 ORDER BY legacy_points.id`
				)
				.all()
		).toEqual([
			{ id: 10, kind: 'location', has_photo: 0, person: 'Bo', accuracy: null, body: null },
			{
				id: 11,
				kind: 'post',
				has_photo: 1,
				person: 'Bo',
				accuracy: null,
				body: 'At the Eiffel Tower'
			},
			{
				id: 12,
				kind: 'tweet',
				has_photo: 0,
				person: 'Remy',
				accuracy: TWEET_ACCURACY_METRES,
				body: 'Croissants'
			},
			{ id: 13, kind: 'post', has_photo: 1, person: 'Bo', accuracy: null, body: null }
		]);
	});

	it('locates each note at the track point recorded with it', () => {
		const db = openDatabase(':memory:');
		importLegacyPoints(db, trip, points);

		expect(
			db
				.prepare(
					`SELECT body, notes.occurred_at = track_points.occurred_at AS same_time
					 FROM notes
					 JOIN note_locations ON note_locations.note_id = notes.id
					 JOIN track_points ON track_points.id = note_locations.track_point_id
					 ORDER BY body`
				)
				.all()
		).toEqual([
			{ body: 'At the Eiffel Tower', same_time: 1 },
			{ body: 'Croissants', same_time: 1 }
		]);
	});

	it('keeps IDs stable and leaves other rows alone when run again', () => {
		const db = openDatabase(':memory:');
		importLegacyPoints(db, trip, points);
		const ids = () => db.prepare('SELECT id, track_point_id, note_id FROM legacy_points').all();
		const before = ids();

		const { lastInsertRowid: ownPoint } = db
			.prepare('INSERT INTO track_points (occurred_at, latitude, longitude) VALUES (?, ?, ?)')
			.run(Date.parse('2010-04-10T13:00:00Z'), 48.86, 2.35);
		const { lastInsertRowid: memory } = db
			.prepare('INSERT INTO notes (occurred_at, body) VALUES (?, ?)')
			.run(Date.parse('2010-04-10T13:00:00Z'), 'We ate far too many croissants that day');
		db.prepare('INSERT INTO note_locations (note_id, track_point_id) VALUES (?, ?)').run(
			memory,
			before.find((row) => row.id === 11)!.track_point_id
		);

		importLegacyPoints(db, trip, points);

		expect(ids()).toEqual(before);
		expect(db.prepare('SELECT id FROM track_points WHERE id = ?').get(ownPoint)).toBeDefined();
		expect(db.prepare('SELECT * FROM note_locations WHERE note_id = ?').get(memory)).toBeDefined();
	});

	it('removes rows for points no longer included', () => {
		const db = openDatabase(':memory:');
		importLegacyPoints(db, trip, points);

		const summary = importLegacyPoints(db, trip, points.slice(0, 2));

		const count = (table: string) => db.prepare(`SELECT count(*) AS n FROM ${table}`).get()!.n;
		expect(summary.removed).toBe(2);
		expect(count('legacy_points')).toBe(2);
		expect(count('track_points')).toBe(2);
		expect(count('notes')).toBe(1);
	});

	it('leaves deleted rows deleted', () => {
		const db = openDatabase(':memory:');
		importLegacyPoints(db, trip, points);
		const row = (id: number) =>
			db.prepare('SELECT track_point_id, note_id FROM legacy_points WHERE id = ?').get(id)!;
		db.prepare('DELETE FROM notes WHERE id = ?').run(row(11).note_id);
		db.prepare('DELETE FROM track_points WHERE id = ?').run(row(12).track_point_id);

		importLegacyPoints(db, trip, points);

		expect(row(11).note_id).toBeNull();
		expect(row(12).track_point_id).toBeNull();
		expect(db.prepare('SELECT count(*) AS n FROM notes').get()).toEqual({ n: 1 });
		expect(db.prepare('SELECT count(*) AS n FROM track_points').get()).toEqual({ n: 3 });
	});

	it('reuses a person who already exists with the same name', () => {
		const db = openDatabase(':memory:');
		db.prepare('INSERT INTO people (name, immich_person_id) VALUES (?, ?)').run(
			'Remy',
			'immich-remy'
		);

		importLegacyPoints(db, trip, points);
		importLegacyPoints(db, trip, points);

		expect(db.prepare('SELECT name, immich_person_id FROM people ORDER BY name').all()).toEqual([
			{ name: 'Bo', immich_person_id: null },
			{ name: 'Remy', immich_person_id: 'immich-remy' }
		]);
	});

	it('refuses to guess between people with the same name, changing nothing', () => {
		const db = openDatabase(':memory:');
		const insert = db.prepare('INSERT INTO people (name) VALUES (?)');
		insert.run('Remy');
		insert.run('Remy');

		expect(() => importLegacyPoints(db, trip, points)).toThrow(
			'More than one person is named Remy'
		);
		expect(db.prepare('SELECT name FROM people').all()).toEqual([
			{ name: 'Remy' },
			{ name: 'Remy' }
		]);
		expect(db.prepare('SELECT count(*) AS n FROM legacy_users').get()).toEqual({ n: 0 });
	});

	it('keeps each old user linked to the same person after a rename', () => {
		const db = openDatabase(':memory:');
		importLegacyPoints(db, trip, points);
		db.prepare('UPDATE people SET name = ? WHERE name = ?').run('Remy Example', 'Remy');

		importLegacyPoints(db, trip, points);

		expect(db.prepare('SELECT name FROM people ORDER BY name').all()).toEqual([
			{ name: 'Bo' },
			{ name: 'Remy Example' }
		]);
	});
});
