import { error } from '@sveltejs/kit';
import { database } from '#lib/server/app.ts';
import { mediaResponse } from '#lib/server/immich/respond.ts';
import type { RequestHandler } from './$types';

const SIZES = ['thumbnail', 'preview'];

export const GET: RequestHandler = ({ params }) => {
	if (!SIZES.includes(params.size)) error(404);
	// Only photos from the trip, so that the proxy doesn't expose the rest of the library.
	if (!database().prepare('SELECT 1 FROM photos WHERE id = ?').get(params.id)) error(404);

	return mediaResponse(
		`/assets/${params.id}/thumbnail?size=${params.size}`,
		`photos/${params.size}/${params.id}`
	);
};
