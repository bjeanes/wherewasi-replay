import { error } from '@sveltejs/kit';
import { IMMICH_API_KEY, IMMICH_URL, MEDIA_CACHE_DIR } from '$app/env/private';
import { fetchMedia, ImmichUnavailable } from './media.ts';

export async function mediaResponse(path: string, cacheKey: string): Promise<Response> {
	let media;
	try {
		media = await fetchMedia(
			{ url: IMMICH_URL, apiKey: IMMICH_API_KEY, cacheDir: MEDIA_CACHE_DIR },
			path,
			cacheKey
		);
	} catch (cause) {
		if (cause instanceof ImmichUnavailable) {
			console.warn(cause.message, cause.cause ?? '');
			error(cause.cause instanceof DOMException && cause.cause.name === 'TimeoutError' ? 504 : 502);
		}
		throw cause;
	}
	if (!media) error(404);

	return new Response(media.body, {
		headers: {
			'content-type': media.type,
			'cache-control': 'private, max-age=86400',
			'x-content-type-options': 'nosniff'
		}
	});
}
