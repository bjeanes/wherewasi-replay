import { appendFileSync, readFileSync } from 'node:fs';
import type { AssetResponseDto, BulkIdResponseDto } from '@immich/sdk';

export interface Replacement {
	assetId: string;
	// Of the asset to trash, to check it's the same file when the plan is run.
	checksum: string;
	replacement: string;
	albums: string[];
	reason: string;
}

export interface CopySetAside {
	assetId: string;
	replacement: string;
	reason: string;
}

export interface CopiesPlan {
	name: string;
	replacements: Replacement[];
	setAside: CopySetAside[];
}

// Each batch is journalled before the request, since a request that fails
// part-way may still have been applied.
export type CopiesJournalEntry =
	| { event: 'adding'; albumId: string; assetIds: string[]; at: string }
	| { event: 'added'; albumId: string; assetIds: string[]; at: string }
	| { event: 'sent'; assetIds: string[]; at: string }
	| { event: 'trashed'; assetIds: string[]; at: string };

export interface CopiesStore {
	assets(): Promise<AssetResponseDto[]>;
	albums(): Promise<Map<string, string[]>>;
	addToAlbum(albumId: string, assetIds: string[]): Promise<BulkIdResponseDto[]>;
	trash(assetIds: string[]): Promise<unknown>;
}

export interface CopiesOutcome {
	trashed: Replacement[];
	drifted: Replacement[];
	kept: { replacement: Replacement; albumId: string; error: string }[];
}

const BATCH_SIZE = 100;

// Plans to replace each of `owner`'s assets with a partner's copy of the same
// file. `albums` maps an asset to the albums it's in.
export function planPartnerCopies(
	name: string,
	assets: AssetResponseDto[],
	owner: string,
	albums: Map<string, string[]>
): CopiesPlan {
	const partners = new Map(
		assets.filter((asset) => asset.ownerId !== owner).map((asset) => [asset.checksum, asset])
	);
	const plan: CopiesPlan = { name, replacements: [], setAside: [] };

	for (const asset of assets) {
		if (asset.ownerId !== owner) continue;
		const partner = partners.get(asset.checksum);
		if (!partner) continue;

		const lost = onlyOn(asset, partner);
		if (lost) {
			plan.setAside.push({ assetId: asset.id, replacement: partner.id, reason: lost });
			continue;
		}
		plan.replacements.push({
			assetId: asset.id,
			checksum: asset.checksum,
			replacement: partner.id,
			albums: albums.get(asset.id) ?? [],
			reason: 'the same file as a partner has'
		});
	}

	return plan;
}

// What trashing `asset` would lose, since `partner` doesn't have it.
function onlyOn(asset: AssetResponseDto, partner: AssetResponseDto): string | undefined {
	const named = (a: AssetResponseDto) => (a.people ?? []).filter((person) => person.name);
	const tagged = new Set(named(partner).map((person) => person.id));
	const faces = named(asset).filter((person) => !tagged.has(person.id));
	if (faces.length > 0) {
		return `the partner's copy isn't tagged with ${faces.map((person) => person.name).join(', ')}`;
	}
	if (asset.isFavorite && !partner.isFavorite) return "it's a favourite";
	const description = asset.exifInfo?.description;
	if (description && description !== partner.exifInfo?.description) return 'it has a description';
	if (asset.exifInfo?.rating && asset.exifInfo.rating !== partner.exifInfo?.rating) {
		return 'it has a rating';
	}
	const [mine, theirs] = [asset.exifInfo, partner.exifInfo];
	if (
		takenAt(mine?.dateTimeOriginal) !== takenAt(theirs?.dateTimeOriginal) ||
		(mine?.timeZone ?? null) !== (theirs?.timeZone ?? null)
	) {
		return 'it has a different time';
	}
	if (mine?.latitude !== theirs?.latitude || mine?.longitude !== theirs?.longitude) {
		return 'it has a different location';
	}
	if (asset.isEdited && !partner.isEdited) return "it's been edited";
	if (asset.livePhotoVideoId && !partner.livePhotoVideoId) return "it's a live photo";
	const theirTags = new Set(partner.tags?.map((tag) => tag.id));
	if (asset.tags?.some((tag) => !theirTags.has(tag.id))) return 'it has tags';
	return undefined;
}

export function loadCopiesPlan(path: string): CopiesPlan {
	const plan = JSON.parse(readFileSync(path, 'utf8')) as CopiesPlan;
	if (typeof plan?.name !== 'string' || !/^[\w.-]+$/.test(plan.name)) {
		throw new Error('A plan needs a name made of letters, digits, dots, dashes or underscores');
	}
	if (!Array.isArray(plan.replacements)) throw new Error(`Plan ${plan.name} has no replacements`);

	plan.replacements.forEach((replacement, index) => {
		const where = `Replacement ${index + 1} (${replacement?.assetId})`;
		const ids = [replacement?.assetId, replacement?.replacement, replacement?.checksum];
		if (!ids.every((id) => typeof id === 'string') || !Array.isArray(replacement.albums)) {
			throw new Error(`${where} needs an asset, its checksum, a replacement and albums`);
		}
		if (replacement.assetId === replacement.replacement) {
			throw new Error(`${where} replaces an asset with itself`);
		}
	});

	return plan;
}

// Adds each replacement to the albums of the asset it replaces, then trashes
// that asset. If a replacement can't be added to one of the albums, the asset
// is kept.
export async function trashCopies(
	plan: CopiesPlan,
	store: CopiesStore,
	{ journalPath, write }: { journalPath: string; write: boolean }
): Promise<CopiesOutcome> {
	const current = new Map((await store.assets()).map((asset) => [asset.id, asset]));
	const albums = await store.albums();
	const outcome: CopiesOutcome = { trashed: [], drifted: [], kept: [] };

	const ready = plan.replacements.filter((replacement) => {
		const asset = current.get(replacement.assetId);
		const partner = current.get(replacement.replacement);
		const unchanged =
			asset?.checksum === replacement.checksum &&
			partner?.checksum === replacement.checksum &&
			partner.ownerId !== asset.ownerId &&
			sameMembers(albums.get(asset.id) ?? [], replacement.albums);
		if (!unchanged) outcome.drifted.push(replacement);
		return unchanged;
	});

	if (!write) {
		outcome.trashed = ready;
		return outcome;
	}

	const byAlbum = new Map<string, Replacement[]>();
	for (const replacement of ready) {
		for (const albumId of replacement.albums) {
			byAlbum.set(albumId, [...(byAlbum.get(albumId) ?? []), replacement]);
		}
	}

	const blocked = new Set<Replacement>();
	for (const [albumId, replacements] of byAlbum) {
		for (const batch of batches(replacements)) {
			const assetIds = batch.map((replacement) => replacement.replacement);
			journal(journalPath, { event: 'adding', albumId, assetIds, at: now() });
			const results = await store.addToAlbum(albumId, assetIds);
			const byId = new Map(results.map((result) => [result.id, result]));
			const added: string[] = [];
			for (const replacement of batch) {
				const result = byId.get(replacement.replacement);
				if (result?.success) {
					added.push(replacement.replacement);
				} else if (result?.error !== 'duplicate') {
					const error = result ? (result.errorMessage ?? result.error ?? 'unknown') : 'no result';
					outcome.kept.push({ replacement, albumId, error });
					blocked.add(replacement);
				}
			}
			journal(journalPath, { event: 'added', albumId, assetIds: added, at: now() });
		}
	}

	for (const batch of batches(ready.filter((replacement) => !blocked.has(replacement)))) {
		const assetIds = batch.map((replacement) => replacement.assetId);
		journal(journalPath, { event: 'sent', assetIds, at: now() });
		await store.trash(assetIds);
		journal(journalPath, { event: 'trashed', assetIds, at: now() });
		outcome.trashed.push(...batch);
	}

	return outcome;
}

function batches<T>(items: T[]): T[][] {
	return Array.from({ length: Math.ceil(items.length / BATCH_SIZE) }, (_, index) =>
		items.slice(index * BATCH_SIZE, (index + 1) * BATCH_SIZE)
	);
}

function takenAt(time: string | null | undefined): number | null {
	return time ? Date.parse(time) : null;
}

function sameMembers(a: string[], b: string[]): boolean {
	return a.length === b.length && a.every((id) => b.includes(id));
}

function journal(path: string, entry: CopiesJournalEntry): void {
	appendFileSync(path, `${JSON.stringify(entry)}\n`);
}

function now(): string {
	return new Date().toISOString();
}

export function readCopiesJournal(path: string): CopiesJournalEntry[] {
	return readFileSync(path, 'utf8')
		.split('\n')
		.filter((line) => line.length > 0)
		.map((line) => JSON.parse(line));
}

// Restores every batch sent to the trash, including those whose outcome is
// unknown, since restoring an asset that was never trashed does nothing. Only
// removes what Immich confirmed it added, since a partner's copy may already
// have been in the album. The rest are listed as uncertain.
export function undoCopies(journal: CopiesJournalEntry[]): {
	restore: string[];
	removeFromAlbums: Map<string, string[]>;
	uncertain: Map<string, string[]>;
} {
	const restore = new Set<string>();
	const removeFromAlbums = new Map<string, string[]>();
	const pending = new Map<string, string[]>();
	for (const entry of journal) {
		if (entry.event === 'sent') entry.assetIds.forEach((id) => restore.add(id));
		if (entry.event === 'adding') pending.set(entry.albumId, entry.assetIds);
		if (entry.event === 'added') {
			pending.delete(entry.albumId);
			removeFromAlbums.set(entry.albumId, [
				...(removeFromAlbums.get(entry.albumId) ?? []),
				...entry.assetIds
			]);
		}
	}
	return { restore: [...restore], removeFromAlbums, uncertain: pending };
}
