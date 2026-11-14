import { error } from '@sveltejs/kit';
import { database } from '#lib/server/app.ts';
import { streamResponse } from '#lib/server/immich/respond.ts';
import type { RequestHandler } from './$types';

export const GET: RequestHandler = ({ params, request }) => {
	// Only videos from the trip, as with the thumbnails.
	const query = "SELECT 1 FROM photos WHERE id = ? AND kind = 'video'";
	if (!database().prepare(query).get(params.id)) error(404);

	return streamResponse(`/assets/${params.id}/video/playback`, request.headers.get('range'));
};
