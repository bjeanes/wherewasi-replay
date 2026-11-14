import { randomUUID } from 'node:crypto';
import { mkdir, readFile, rename, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';

export interface Media {
	body: Uint8Array<ArrayBuffer>;
	type: string;
}

export interface MediaSource {
	url: string;
	apiKey: string;
	cacheDir?: string;
}

export class ImmichUnavailable extends Error {}

const TIMEOUT_MS = 10_000;

// Whatever manages the cache directory, such as a tmpfiles rule, is
// responsible for expiring it.
export async function fetchMedia(
	{ url, apiKey, cacheDir }: MediaSource,
	path: string,
	cacheKey: string
): Promise<Media | undefined> {
	const cached = cacheDir && join(cacheDir, cacheKey);
	if (cached) {
		try {
			const [body, type] = await Promise.all([
				readFile(cached),
				readFile(`${cached}.type`, 'utf8')
			]);
			return { body, type };
		} catch {
			// Not cached yet.
		}
	}

	let response: Response;
	try {
		response = await fetch(`${url.replace(/\/$/, '')}/api${path}`, {
			headers: { 'x-api-key': apiKey },
			redirect: 'error',
			signal: AbortSignal.timeout(TIMEOUT_MS)
		});
	} catch (error) {
		throw new ImmichUnavailable(`Couldn't reach Immich for ${path}`, { cause: error });
	}
	// Immich answers 404 for a thumbnail it hasn't generated yet, and reportedly
	// 400 for a deleted asset.
	if (response.status === 400 || response.status === 404) return undefined;
	if (!response.ok) throw new ImmichUnavailable(`Immich returned ${response.status} for ${path}`);

	const type = response.headers.get('content-type') ?? '';
	if (!type.startsWith('image/'))
		throw new ImmichUnavailable(`Immich returned ${type} for ${path}`);

	const media = { body: new Uint8Array(await response.arrayBuffer()), type };
	if (cached) await cache(cached, media);
	return media;
}

const PASSED_ON = [
	'content-type',
	'content-length',
	'content-range',
	'accept-ranges',
	'etag',
	'last-modified'
];

// Videos are streamed straight through, bypassing the disk cache, since they
// can be large and the browser fetches them in ranges as it plays.
export async function streamMedia(
	{ url, apiKey }: MediaSource,
	path: string,
	range: string | null
): Promise<Response | undefined> {
	// The timeout only covers waiting for Immich to start answering. The stream
	// that follows lasts as long as someone keeps watching.
	const abort = new AbortController();
	const timer = setTimeout(() => abort.abort(new DOMException('', 'TimeoutError')), TIMEOUT_MS);
	let response: Response;
	try {
		response = await fetch(`${url.replace(/\/$/, '')}/api${path}`, {
			headers: {
				'x-api-key': apiKey,
				// Decoding a compressed body would leave content-range describing other bytes.
				'accept-encoding': 'identity',
				...(range && { range })
			},
			redirect: 'error',
			signal: abort.signal
		});
	} catch (error) {
		throw new ImmichUnavailable(`Couldn't reach Immich for ${path}`, { cause: error });
	} finally {
		clearTimeout(timer);
	}
	if (response.status === 400 || response.status === 404) return undefined;
	// 416 means the range asked for was past the end, which the browser handles.
	if (!response.ok && response.status !== 416) {
		throw new ImmichUnavailable(`Immich returned ${response.status} for ${path}`);
	}
	const type = response.headers.get('content-type') ?? '';
	if (response.ok && !type.startsWith('video/')) {
		throw new ImmichUnavailable(`Immich returned ${type} for ${path}`);
	}

	const headers = new Headers({ 'x-content-type-options': 'nosniff' });
	if (response.status === 416) {
		const contentRange = response.headers.get('content-range');
		if (contentRange) headers.set('content-range', contentRange);
		await response.body?.cancel();
		return new Response(null, { status: 416, headers });
	}
	headers.set('cache-control', 'private, max-age=86400');
	for (const name of PASSED_ON) {
		const value = response.headers.get(name);
		if (value) headers.set(name, value);
	}
	return new Response(response.body, { status: response.status, headers });
}

// Since the body is renamed into place last, a reader never sees it half
// written or without its type.
async function cache(path: string, { body, type }: Media): Promise<void> {
	try {
		await mkdir(dirname(path), { recursive: true });
		const writeAtomically = async (target: string, data: Uint8Array | string) => {
			const temporary = `${target}.${randomUUID()}.tmp`;
			await writeFile(temporary, data);
			await rename(temporary, target);
		};
		await writeAtomically(`${path}.type`, type);
		await writeAtomically(path, body);
	} catch (error) {
		console.warn(`Couldn't cache ${path}`, error);
	}
}
