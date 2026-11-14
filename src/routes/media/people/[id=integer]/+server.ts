import { error } from '@sveltejs/kit';
import { database } from '#lib/server/app.ts';
import { mediaResponse } from '#lib/server/immich/respond.ts';
import type { RequestHandler } from './$types';

export const GET: RequestHandler = ({ params }) => {
	const person = database()
		.prepare('SELECT immich_person_id FROM people WHERE id = ?')
		.get(params.id);
	if (typeof person?.immich_person_id !== 'string') error(404);

	return mediaResponse(
		`/people/${person.immich_person_id}/thumbnail`,
		`people/${person.immich_person_id}`
	);
};
