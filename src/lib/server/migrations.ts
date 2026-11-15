export const migrations: string[] = [
	`
	CREATE TABLE people (
		id INTEGER PRIMARY KEY,
		name TEXT NOT NULL,
		immich_person_id TEXT UNIQUE
	) STRICT;

	CREATE TABLE track_points (
		id INTEGER PRIMARY KEY,
		occurred_at INTEGER NOT NULL, -- Unix milliseconds
		latitude REAL NOT NULL,
		longitude REAL NOT NULL,
		accuracy REAL -- metres
	) STRICT;

	CREATE INDEX track_points_occurred_at ON track_points (occurred_at);

	CREATE TABLE track_point_people (
		track_point_id INTEGER PRIMARY KEY REFERENCES track_points (id) ON DELETE CASCADE,
		person_id INTEGER NOT NULL REFERENCES people (id)
	) STRICT;

	CREATE TABLE notes (
		id INTEGER PRIMARY KEY,
		person_id INTEGER REFERENCES people (id),
		occurred_at INTEGER NOT NULL, -- Unix milliseconds
		body TEXT NOT NULL
	) STRICT;

	CREATE INDEX notes_occurred_at ON notes (occurred_at);

	CREATE TABLE note_locations (
		note_id INTEGER PRIMARY KEY REFERENCES notes (id) ON DELETE CASCADE,
		track_point_id INTEGER NOT NULL REFERENCES track_points (id) ON DELETE CASCADE
	) STRICT;

	CREATE TABLE legacy_users (
		id INTEGER PRIMARY KEY,
		person_id INTEGER NOT NULL REFERENCES people (id)
	) STRICT;

	CREATE TABLE legacy_points (
		id INTEGER PRIMARY KEY,
		-- NULL once deleted in the app, so that a re-import doesn't recreate it
		track_point_id INTEGER UNIQUE REFERENCES track_points (id) ON DELETE SET NULL,
		note_id INTEGER UNIQUE REFERENCES notes (id) ON DELETE SET NULL,
		kind TEXT NOT NULL CHECK (kind IN ('location', 'post', 'tweet')),
		place TEXT,
		tweet_id TEXT,
		has_photo INTEGER NOT NULL CHECK (has_photo IN (0, 1))
	) STRICT;
	`,
	`
	CREATE TABLE photos (
		id TEXT PRIMARY KEY, -- Immich asset ID
		taken_at INTEGER NOT NULL, -- Unix milliseconds
		time_zone TEXT,
		latitude REAL,
		longitude REAL,
		kind TEXT NOT NULL CHECK (kind IN ('image', 'video')),
		duration_ms INTEGER,
		width INTEGER,
		height INTEGER,
		thumbhash TEXT
	) STRICT;

	CREATE INDEX photos_taken_at ON photos (taken_at);

	CREATE TABLE pictured_people (
		photo_id TEXT NOT NULL REFERENCES photos (id) ON DELETE CASCADE,
		person_id INTEGER NOT NULL REFERENCES people (id),
		PRIMARY KEY (photo_id, person_id)
	) STRICT;
	`,
	`
	ALTER TABLE photos ADD COLUMN city TEXT;
	ALTER TABLE photos ADD COLUMN state TEXT;
	ALTER TABLE photos ADD COLUMN country TEXT;
	`,
	`
	ALTER TABLE photos ADD COLUMN file_name TEXT; -- as uploaded to Immich
	`
];
