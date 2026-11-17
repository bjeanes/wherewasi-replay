import { appendFileSync, readFileSync } from 'node:fs';
import type { AssetResponseDto, BulkIdResponseDto } from '@immich/sdk';
import { cameraName, duplicateGroups } from '../immich/sync.ts';
import { untouched } from './duplicates.ts';

export interface Replacement {
	assetId: string;
	// Checked when the plan is run, in case either file has changed.
	checksum: string;
	replacement: string;
	replacementChecksum: string;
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
	owner(): Promise<string>;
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
const DAY_MS = 24 * 60 * 60 * 1000;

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

		const lost = onlyOn(asset, partner, { sameFile: true });
		if (lost) {
			plan.setAside.push({ assetId: asset.id, replacement: partner.id, reason: lost });
			continue;
		}
		plan.replacements.push({
			assetId: asset.id,
			checksum: asset.checksum,
			replacement: partner.id,
			replacementChecksum: partner.checksum,
			albums: albums.get(asset.id) ?? [],
			reason: 'the same file as a partner has'
		});
	}

	return plan;
}

// Plans to replace each of `owner`'s copies that Immich didn't match as a
// duplicate, but the app does, with the camera's original. That may be a
// partner's.
export function planMissedCopies(
	name: string,
	assets: AssetResponseDto[],
	owner: string,
	albums: Map<string, string[]>
): CopiesPlan {
	const plan: CopiesPlan = { name, replacements: [], setAside: [] };
	// A live photo's video is hidden. It goes with its photo.
	const shown = assets.filter((asset) => asset.visibility !== 'hidden');

	for (const group of duplicateGroups(shown)) {
		const copies = group.filter((asset) => asset.ownerId === owner && resaved(asset));
		const originals = group.filter(untouched);
		if (copies.length === 0 || originals.length === 0) continue;
		for (const copy of copies) {
			// Immich sometimes matches similar shots, which join their groups.
			const base = cameraName(copy.originalFileName)?.base;
			const named = originals.filter(
				(asset) => base && cameraName(asset.originalFileName)?.base === base
			);
			if (named.length === 0) {
				plan.setAside.push({
					assetId: copy.id,
					replacement: originals[0].id,
					reason: "there isn't an original with the same name"
				});
				continue;
			}
			// A camera that saved both RAW and JPEG has an original of each.
			const sameType = named.filter((asset) => asset.originalMimeType === copy.originalMimeType);
			const candidates = sameType.length > 0 ? sameType : named;
			if (new Set(candidates.map((asset) => asset.checksum)).size > 1) {
				plan.setAside.push({
					assetId: copy.id,
					replacement: candidates[0].id,
					reason: 'more than one original has the same name'
				});
				continue;
			}
			const [original] = candidates;
			const lost = onlyOn(copy, original, { sameFile: false });
			if (lost) {
				plan.setAside.push({ assetId: copy.id, replacement: original.id, reason: lost });
				continue;
			}
			plan.replacements.push({
				assetId: copy.id,
				checksum: copy.checksum,
				replacement: original.id,
				replacementChecksum: original.checksum,
				albums: albums.get(copy.id) ?? [],
				reason: "a copy of the camera's original"
			});
		}
	}

	return plan;
}

// Only a file that says it was modified well after it was taken, since a file
// without those dates may be an original Immich hasn't read yet.
function resaved(asset: AssetResponseDto): boolean {
	const modified = Date.parse(asset.exifInfo?.modifyDate ?? '');
	const taken = Date.parse(asset.exifInfo?.dateTimeOriginal ?? '');
	return modified - taken >= DAY_MS;
}

// What trashing `asset` would lose, since `kept` doesn't have it. A copy
// that isn't the same file is expected to differ in time, since Google's
// copies guessed at the timezone.
function onlyOn(
	asset: AssetResponseDto,
	kept: AssetResponseDto,
	{ sameFile }: { sameFile: boolean }
): string | undefined {
	if (asset.type !== kept.type) return "it's a different type";
	if (!asset.width || !asset.height || !kept.width || !kept.height) {
		return "Immich doesn't know the size of both";
	}
	if (asset.width * asset.height > kept.width * kept.height) return 'it has more pixels';
	const named = (a: AssetResponseDto) => (a.people ?? []).filter((person) => person.name);
	const tagged = new Set(named(kept).map((person) => person.id));
	const faces = named(asset).filter((person) => !tagged.has(person.id));
	if (faces.length > 0) {
		return `the copy it keeps isn't tagged with ${faces.map((person) => person.name).join(', ')}`;
	}
	if (asset.isFavorite && !kept.isFavorite) return "it's a favourite";
	const description = asset.exifInfo?.description;
	if (description && description !== kept.exifInfo?.description) return 'it has a description';
	if (asset.exifInfo?.rating && asset.exifInfo.rating !== kept.exifInfo?.rating) {
		return 'it has a rating';
	}
	const [mine, theirs] = [asset.exifInfo, kept.exifInfo];
	if (
		sameFile &&
		(takenAt(mine?.dateTimeOriginal) !== takenAt(theirs?.dateTimeOriginal) ||
			(mine?.timeZone ?? null) !== (theirs?.timeZone ?? null))
	) {
		return 'it has a different time';
	}
	const located = mine?.latitude != null && mine?.longitude != null;
	if (
		(sameFile || located) &&
		(mine?.latitude !== theirs?.latitude || mine?.longitude !== theirs?.longitude)
	) {
		return 'it has a different location';
	}
	if (asset.isEdited && !kept.isEdited) return "it's been edited";
	if (asset.livePhotoVideoId && !kept.livePhotoVideoId) return "it's a live photo";
	const theirTags = new Set(kept.tags?.map((tag) => tag.id));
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
		const ids = [
			replacement?.assetId,
			replacement?.checksum,
			replacement?.replacement,
			replacement?.replacementChecksum
		];
		if (!ids.every((id) => typeof id === 'string') || !Array.isArray(replacement.albums)) {
			throw new Error(`${where} needs an asset, a replacement, their checksums and albums`);
		}
	});
	const trashed = new Set(plan.replacements.map((replacement) => replacement.assetId));
	const lost = plan.replacements.find((replacement) => trashed.has(replacement.replacement));
	if (lost) throw new Error(`${lost.replacement} would be trashed, but replaces ${lost.assetId}`);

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
	const owner = await store.owner();
	const outcome: CopiesOutcome = { trashed: [], drifted: [], kept: [] };

	const ready = plan.replacements.filter((replacement) => {
		const asset = current.get(replacement.assetId);
		const kept = current.get(replacement.replacement);
		const unchanged =
			asset?.ownerId === owner &&
			asset.checksum === replacement.checksum &&
			kept?.checksum === replacement.replacementChecksum &&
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
