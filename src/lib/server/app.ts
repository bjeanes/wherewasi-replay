import type { DatabaseSync } from 'node:sqlite';
import { DATABASE_PATH } from '$app/env/private';
import { openDatabase } from './db.ts';

let db: DatabaseSync | undefined;

export function database(): DatabaseSync {
	db ??= openDatabase(DATABASE_PATH);
	return db;
}
