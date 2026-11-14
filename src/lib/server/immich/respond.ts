import { error } from '@sveltejs/kit';
import { IMMICH_API_KEY, IMMICH_URL, MEDIA_CACHE_DIR } from '$app/env/private';
import { fetchMedia, ImmichUnavailable, streamMedia } from './media.ts';

export async function mediaResponse(path: string, cacheKey: string): Promise<Response> {
	const media = await fromImmich(() =>
		fetchMedia(
			{ url: IMMICH_URL, apiKey: IMMICH_API_KEY, cacheDir: MEDIA_CACHE_DIR },
			path,
			cacheKey
		)
	);
	if (!media) error(404);

	return new Response(media.body, {
		headers: {
			'content-type': media.type,
			'cache-control': 'private, max-age=86400',
			'x-content-type-options': 'nosniff'
		}
	});
}

export async function streamResponse(path: string, range: string | null): Promise<Response> {
	const response = await fromImmich(() =>
		streamMedia({ url: IMMICH_URL, apiKey: IMMICH_API_KEY }, path, range)
	);
	if (!response) error(404);
	return response;
}

async function fromImmich<T>(request: () => Promise<T>): Promise<T> {
	try {
		return await request();
	} catch (cause) {
		if (cause instanceof ImmichUnavailable) {
			console.warn(cause.message, cause.cause ?? '');
			error(cause.cause instanceof DOMException && cause.cause.name === 'TimeoutError' ? 504 : 502);
		}
		throw cause;
	}
}
