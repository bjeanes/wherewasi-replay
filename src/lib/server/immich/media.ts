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
