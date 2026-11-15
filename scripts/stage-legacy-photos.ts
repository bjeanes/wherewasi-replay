import { copyFileSync, existsSync, mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { legacyPhotos, sidecar } from '../src/lib/server/curation/legacy-photos.ts';
import { openDatabase } from '../src/lib/server/db.ts';
import { env } from './lib/env.ts';

// The old app stored each point's photo under a path built from its ID in hex,
// one digit per directory: point 2586 (0xa1a) is at a/1/a/2586.
const pictureOf = (id: number) =>
	join(
		env('LEGACY_PHOTOS_DIR'),
		'uploads/point/picture',
		...id.toString(16),
		String(id),
		'picture.jpeg'
	);

const out = join(env('CURATION_DIR'), 'legacy-photos');
if (existsSync(out)) throw new Error(`${out} already exists. Remove it to stage again.`);
mkdirSync(out, { recursive: true });

const photos = legacyPhotos(openDatabase(env('DATABASE_PATH')));
for (const photo of photos) {
	const name = `wherewasi-${photo.pointId}.jpg`;
	copyFileSync(pictureOf(photo.pointId), join(out, name));
	writeFileSync(join(out, `${name}.xmp`), sidecar(photo));
}

const unplaced = photos.filter((photo) => !photo.place).length;
console.log(`Staged ${photos.length} photos in ${out}, ${unplaced} of them without a location.`);
