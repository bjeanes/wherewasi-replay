import { DatabaseSync } from 'node:sqlite';
import { migrations } from './migrations.ts';

export function openDatabase(path: string): DatabaseSync {
	const db = new DatabaseSync(path);
	db.exec('PRAGMA foreign_keys = ON');
	db.exec('PRAGMA journal_mode = WAL');
	migrate(db);
	return db;
}

function migrate(db: DatabaseSync): void {
	db.exec('CREATE TABLE IF NOT EXISTS schema_migrations (version INTEGER PRIMARY KEY) STRICT');
	const row = db.prepare('SELECT max(version) AS version FROM schema_migrations').get();
	const applied = Number(row?.version ?? 0);

	migrations.slice(applied).forEach((sql, index) => {
		transaction(db, () => {
			db.exec(sql);
			db.prepare('INSERT INTO schema_migrations (version) VALUES (?)').run(applied + index + 1);
		});
	});
}

export function transaction<T>(db: DatabaseSync, fn: () => T): T {
	db.exec('BEGIN');
	try {
		const result = fn();
		db.exec('COMMIT');
		return result;
	} catch (error) {
		// SQLite has already rolled back after some errors.
		if (db.isTransaction) db.exec('ROLLBACK');
		throw error;
	}
}
