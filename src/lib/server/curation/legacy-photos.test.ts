import { describe, expect, it } from 'vitest';
import { openDatabase } from '../db.ts';
import { describe as describePhoto, legacyPhotos, sidecar } from './legacy-photos.ts';

const PARIS_NOON = Date.UTC(2010, 4, 1, 10, 0);

describe('legacyPhotos', () => {
	it('gives each photo its local time zone, its note, who posted it and a location it trusts', () => {
		const db = openDatabase(':memory:');
		db.exec(`
			INSERT INTO people (id, name) VALUES (1, 'Remy Example');
			INSERT INTO track_points (id, occurred_at, latitude, longitude, accuracy) VALUES
				(1, ${PARIS_NOON}, 48.85, 2.35, NULL),
				(2, ${PARIS_NOON + 60_000}, 48.85, 2.35, NULL),
				(3, ${PARIS_NOON + 120_000}, 51.5, -0.12, 50000);
			INSERT INTO track_point_people (track_point_id, person_id) VALUES (1, 1), (2, 1), (3, 1);
			INSERT INTO notes (id, person_id, occurred_at, body) VALUES (1, 1, ${PARIS_NOON}, 'Notre Dame!');
			INSERT INTO legacy_points (id, track_point_id, note_id, kind, has_photo) VALUES
				(10, 1, 1, 'post', 1), (11, 2, NULL, 'post', 1), (12, 3, NULL, 'post', 1);
		`);

		expect(legacyPhotos(db)).toEqual([
			{
				pointId: 10,
				takenAt: PARIS_NOON,
				timeZone: 'Europe/Paris',
				place: { latitude: 48.85, longitude: 2.35 },
				note: 'Notre Dame!',
				photographer: 'Remy Example'
			},
			{
				pointId: 11,
				takenAt: PARIS_NOON + 60_000,
				timeZone: 'Europe/Paris',
				place: { latitude: 48.85, longitude: 2.35 },
				note: null,
				photographer: 'Remy Example'
			},
			{
				pointId: 12,
				takenAt: PARIS_NOON + 120_000,
				timeZone: 'Europe/Paris',
				place: null,
				note: null,
				photographer: 'Remy Example'
			}
		]);
	});
});

describe('sidecar', () => {
	const photo = {
		pointId: 10,
		takenAt: PARIS_NOON,
		timeZone: 'Europe/Paris',
		place: { latitude: 48.85, longitude: -2.35 },
		note: 'Fish & chips <3',
		photographer: 'Remy Example'
	};

	it('writes the local time with its offset, the location and the description', () => {
		const xmp = sidecar(photo);
		expect(xmp).toContain(
			'<exif:DateTimeOriginal>2010-05-01T12:00:00+02:00</exif:DateTimeOriginal>'
		);
		expect(xmp).toContain('<exif:GPSLatitude>48,51.000000N</exif:GPSLatitude>');
		expect(xmp).toContain('<exif:GPSLongitude>2,21.000000W</exif:GPSLongitude>');
		expect(xmp).toContain('Fish &amp; chips &lt;3');
	});

	it('leaves out a location it does not trust', () => {
		expect(sidecar({ ...photo, place: null })).not.toContain('GPS');
	});
});

describe('describe', () => {
	it('says who posted the photo and where it came from', () => {
		const photo = {
			pointId: 1,
			takenAt: 0,
			timeZone: 'UTC',
			place: null,
			note: null,
			photographer: null
		};
		expect(describePhoto({ ...photo, note: 'Notre Dame!', photographer: 'Bo Jeanes' })).toBe(
			'Notre Dame!\n\nPosted by Bo Jeanes to wherewasi, the app we used to log the trip.'
		);
		expect(describePhoto(photo)).toBe('Posted to wherewasi, the app we used to log the trip.');
	});
});
