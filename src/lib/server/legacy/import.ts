import type { DatabaseSync } from 'node:sqlite';
import { transaction } from '../db.ts';
import type { Trip } from '../trip.ts';
import type { CopyRow } from './pg-copy.ts';

export type Kind = 'location' | 'post' | 'tweet';

// Tweets drafted offline were geotagged with wherever the phone last had a fix
// when they were finally sent, which could be a country behind.
export const TWEET_ACCURACY_METRES = 50_000;

export interface LegacyPoint {
	id: number;
	userId: number | null;
	occurredAt: Date;
	latitude: number;
	longitude: number;
	place: string | null;
	message: string | null;
	tweetId: string | null;
	hasPhoto: boolean;
}

export function parsePoint(row: CopyRow): LegacyPoint {
	// Rails stored this as UTC (`config.time_zone = 'UTC'`) without a zone.
	const occurredAt = new Date(`${row.occurred_at?.replace(' ', 'T')}Z`);
	if (isNaN(occurredAt.valueOf())) {
		throw new Error(`Point ${row.id} has an unreadable time: ${row.occurred_at}`);
	}

	const tweetId = present(row.tweet_id);
	return {
		id: Number(row.id),
		userId: row.user_id === null ? null : Number(row.user_id),
		occurredAt,
		latitude: Number(row.latitude),
		longitude: Number(row.longitude),
		place: present(row.location),
		message: present(row.message),
		tweetId: tweetId === '0' ? null : tweetId,
		hasPhoto: present(row.picture) !== null
	};
}

function present(value: string | null): string | null {
	return value === null || value.trim() === '' ? null : value;
}

export function kindOf(point: LegacyPoint): Kind {
	if (point.tweetId !== null) return 'tweet';
	if (point.message !== null || point.hasPhoto) return 'post';
	return 'location';
}

export interface ImportSummary {
	trackPoints: Record<Kind, number>;
	notes: number;
	skipped: number;
	removed: number;
}

interface LegacyRow {
	id: number;
	track_point_id: number | null;
	note_id: number | null;
}

// Updates rows from earlier imports in place. Anything added in the app since
// then refers to these rows by ID, and those references must stay valid.
export function importLegacyPoints(
	db: DatabaseSync,
	trip: Trip,
	points: LegacyPoint[]
): ImportSummary {
	const excluded = new Set(trip.legacy.excludePointIds);

	const included = points.filter(
		(point) =>
			point.userId !== null &&
			trip.legacy.users.has(point.userId) &&
			point.occurredAt >= trip.start &&
			point.occurredAt < trip.end &&
			!excluded.has(point.id)
	);

	const summary: ImportSummary = {
		trackPoints: { location: 0, post: 0, tweet: 0 },
		notes: 0,
		skipped: points.length - included.length,
		removed: 0
	};

	transaction(db, () => {
		const personIdByUserId = importPeople(db, trip);

		const previous = new Map(
			(
				db
					.prepare('SELECT id, track_point_id, note_id FROM legacy_points')
					.all() as unknown as LegacyRow[]
			).map((row) => [row.id, row])
		);
		const includedIds = new Set(included.map((point) => point.id));
		const deleteTrackPoint = db.prepare('DELETE FROM track_points WHERE id = ?');
		const deleteNote = db.prepare('DELETE FROM notes WHERE id = ?');
		const deleteLegacyPoint = db.prepare('DELETE FROM legacy_points WHERE id = ?');
		for (const row of previous.values()) {
			if (includedIds.has(row.id)) continue;
			if (row.track_point_id !== null) deleteTrackPoint.run(row.track_point_id);
			if (row.note_id !== null) deleteNote.run(row.note_id);
			deleteLegacyPoint.run(row.id);
			summary.removed++;
		}

		const insertTrackPoint = db.prepare(
			'INSERT INTO track_points (occurred_at, latitude, longitude, accuracy) VALUES (?, ?, ?, ?)'
		);
		const updateTrackPoint = db.prepare(
			'UPDATE track_points SET occurred_at = ?, latitude = ?, longitude = ?, accuracy = ? WHERE id = ?'
		);
		const upsertTrackPointPerson = db.prepare(
			`INSERT INTO track_point_people (track_point_id, person_id) VALUES (?, ?)
			 ON CONFLICT (track_point_id) DO UPDATE SET person_id = excluded.person_id`
		);
		const insertNote = db.prepare(
			'INSERT INTO notes (person_id, occurred_at, body) VALUES (?, ?, ?)'
		);
		const updateNote = db.prepare(
			'UPDATE notes SET person_id = ?, occurred_at = ?, body = ? WHERE id = ?'
		);
		const insertNoteLocation = db.prepare(
			'INSERT INTO note_locations (note_id, track_point_id) VALUES (?, ?)'
		);
		const upsertLegacyPoint = db.prepare(
			`INSERT INTO legacy_points (id, track_point_id, note_id, kind, place, tweet_id, has_photo)
			 VALUES (?, ?, ?, ?, ?, ?, ?)
			 ON CONFLICT (id) DO UPDATE SET
			   kind = excluded.kind, place = excluded.place,
			   tweet_id = excluded.tweet_id, has_photo = excluded.has_photo`
		);

		for (const point of included) {
			const personId = personIdByUserId.get(point.userId!)!;
			const kind = kindOf(point);
			const earlier = previous.get(point.id);
			const trackPointValues = [
				point.occurredAt.valueOf(),
				point.latitude,
				point.longitude,
				kind === 'tweet' ? TWEET_ACCURACY_METRES : null
			] as const;

			let trackPointId: number | bigint | null;
			if (earlier === undefined) {
				trackPointId = insertTrackPoint.run(...trackPointValues).lastInsertRowid;
			} else {
				trackPointId = earlier.track_point_id;
				if (trackPointId !== null) updateTrackPoint.run(...trackPointValues, trackPointId);
			}
			if (trackPointId !== null) {
				upsertTrackPointPerson.run(trackPointId, personId);
				summary.trackPoints[kind]++;
			}

			let noteId: number | bigint | null = null;
			if (point.message !== null) {
				const noteValues = [personId, point.occurredAt.valueOf(), point.message] as const;
				if (earlier === undefined) {
					noteId = insertNote.run(...noteValues).lastInsertRowid;
					if (trackPointId !== null) insertNoteLocation.run(noteId, trackPointId);
				} else {
					noteId = earlier.note_id;
					if (noteId !== null) updateNote.run(...noteValues, noteId);
				}
				if (noteId !== null) summary.notes++;
			}

			upsertLegacyPoint.run(
				point.id,
				trackPointId,
				noteId,
				kind,
				point.place,
				point.tweetId,
				point.hasPhoto ? 1 : 0
			);
		}
	});

	return summary;
}

// Each old user keeps the person they were linked to before, even if that
// person has since been renamed. Only new users are matched by name.
function importPeople(db: DatabaseSync, trip: Trip): Map<number, number | bigint> {
	const linkedBefore = new Map(
		(
			db
				.prepare(
					'SELECT legacy_users.id, person_id FROM legacy_users JOIN people ON people.id = person_id'
				)
				.all() as { id: number; person_id: number }[]
		).map((row) => [row.id, row.person_id])
	);
	db.exec('DELETE FROM legacy_users');

	const findPerson = db.prepare('SELECT id FROM people WHERE name = ?');
	const insertPerson = db.prepare('INSERT INTO people (name) VALUES (?)');
	const insertLegacyUser = db.prepare('INSERT INTO legacy_users (id, person_id) VALUES (?, ?)');

	const personIdByUserId = new Map<number, number | bigint>();
	for (const [userId, name] of trip.legacy.users) {
		let personId: number | bigint | undefined = linkedBefore.get(userId);
		if (personId === undefined) {
			const matches = findPerson.all(name);
			if (matches.length > 1) {
				throw new Error(
					`More than one person is named ${name}, so legacy user ${userId} is ambiguous`
				);
			}
			personId = (matches[0]?.id as number | undefined) ?? insertPerson.run(name).lastInsertRowid;
		}
		insertLegacyUser.run(userId, personId);
		personIdByUserId.set(userId, personId);
	}
	return personIdByUserId;
}
