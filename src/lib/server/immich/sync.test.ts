import type { AssetResponseDto } from '@immich/sdk';
import { describe, expect, it } from 'vitest';
import { openDatabase } from '../db.ts';
import { choosePhotos, syncImmich, type ImmichPerson } from './sync.ts';

function asset(id: string, overrides: Partial<AssetResponseDto> = {}): AssetResponseDto {
	return {
		id,
		originalFileName: `${id}.jpg`,
		type: 'IMAGE',
		visibility: 'timeline',
		isTrashed: false,
		duplicateId: null,
		fileCreatedAt: '2010-04-10T12:00:00.000Z',
		duration: null,
		width: 3968,
		height: 2232,
		thumbhash: 'processed',
		exifInfo: { fileSizeInByte: 1000, latitude: null, longitude: null, timeZone: null },
		people: [],
		...overrides
	} as AssetResponseDto;
}

function showing(...people: ImmichPerson[]) {
	return { people: people as AssetResponseDto['people'] };
}

const bo = { id: 'immich-bo', name: 'Bo Jeanes' };
const remy = { id: 'immich-remy', name: 'Remy Example' };
const remington = { id: 'immich-remington', name: 'Remington' };
const stranger = { id: 'immich-unnamed', name: '' };

describe('choosePhotos', () => {
	it('keeps the largest of each set of duplicates and only viewable, processed photos', () => {
		const { photos, duplicatesSkipped } = choosePhotos([
			asset('original', { duplicateId: 'd', exifInfo: { fileSizeInByte: 4_000_000 } }),
			asset('copy', { duplicateId: 'd', exifInfo: { fileSizeInByte: 900_000 } }),
			asset('trashed', { isTrashed: true }),
			asset('unprocessed', { thumbhash: null }),
			asset('live-photo-video', { visibility: 'hidden' as AssetResponseDto['visibility'] }),
			asset('video', { type: 'VIDEO' as AssetResponseDto['type'] })
		]);

		expect(photos.map((photo) => photo.id)).toEqual(['original', 'video']);
		expect(duplicatesSkipped).toBe(1);
	});
});

describe('choosePhotos duplicates Immich has not matched', () => {
	it('groups copies by file name, edit suffix and camera', () => {
		const { photos, duplicatesSkipped } = choosePhotos([
			asset('original', {
				originalFileName: 'IMG_0659.JPG',
				fileCreatedAt: '2010-03-22T00:03:38.000Z',
				exifInfo: { fileSizeInByte: 2_000_000, model: 'iPhone 3GS' }
			}),
			asset('edit', {
				originalFileName: 'IMG_0659_2.jpg',
				fileCreatedAt: '2010-03-22T09:03:38.000Z',
				exifInfo: { fileSizeInByte: 1_000_000, model: 'iPhone 3GS' }
			}),
			asset('takeout copy', {
				originalFileName: 'IMG_0659.jpg',
				fileCreatedAt: '2010-03-22T00:03:38.000Z',
				exifInfo: { fileSizeInByte: 500_000 }
			}),
			asset('other phone', {
				originalFileName: 'IMG_0659.JPG',
				fileCreatedAt: '2010-03-22T00:05:00.000Z',
				exifInfo: { fileSizeInByte: 3_000_000, model: 'iPhone 3G' }
			}),
			asset('weeks later', {
				originalFileName: 'IMG_0659.JPG',
				fileCreatedAt: '2010-04-22T00:03:38.000Z',
				exifInfo: { fileSizeInByte: 2_000_000, model: 'iPhone 3GS' }
			})
		]);

		expect(photos.map(({ id }) => id).sort()).toEqual(['original', 'other phone', 'weeks later']);
		expect(duplicatesSkipped).toBe(2);
	});
});

describe('choosePhotos duplicate matching edge cases', () => {
	const at = (time: string) => `2010-04-10T${time}.000Z`;
	const ids = (assets: AssetResponseDto[]) =>
		choosePhotos(assets)
			.photos.map(({ id }) => id)
			.sort();

	it("always honours Immich's own duplicates, even across cameras", () => {
		expect(
			ids([
				asset('a', { duplicateId: 'd', exifInfo: { fileSizeInByte: 2, model: 'iPhone 3GS' } }),
				asset('b', { duplicateId: 'd', exifInfo: { fileSizeInByte: 1, model: 'DMC-LX3' } })
			])
		).toEqual(['a']);
	});

	it('keeps a numbered sequence and generic names apart', () => {
		const named = (id: string, originalFileName: string) =>
			asset(id, { originalFileName, fileCreatedAt: at('12:00:00') });
		expect(
			ids([
				named('p1', 'Paris_01.jpg'),
				named('p2', 'Paris_02.jpg'),
				named('i1', 'image.jpg'),
				named('i2', 'image_1.jpg')
			])
		).toEqual(['i1', 'i2', 'p1', 'p2']);
	});

	it('never swaps a photo for a video of the same name', () => {
		expect(
			ids([
				asset('still', { originalFileName: 'IMG_0700.JPG', fileCreatedAt: at('12:00:00') }),
				asset('clip', {
					originalFileName: 'IMG_0700.MOV',
					type: 'VIDEO' as AssetResponseDto['type'],
					fileCreatedAt: at('12:00:00'),
					exifInfo: { fileSizeInByte: 9_000_000 }
				})
			])
		).toEqual(['clip', 'still']);
	});

	it('joins a camera-less copy to the exact match whatever the order', () => {
		const copy = asset('copy', {
			originalFileName: 'IMG_0701.jpg',
			fileCreatedAt: at('12:00:00'),
			exifInfo: { fileSizeInByte: 1 }
		});
		const threeGs = asset('3gs', {
			originalFileName: 'IMG_0701.JPG',
			fileCreatedAt: at('12:00:00'),
			exifInfo: { fileSizeInByte: 3, model: 'iPhone 3GS' }
		});
		const threeG = asset('3g', {
			originalFileName: 'IMG_0701.JPG',
			fileCreatedAt: at('13:00:00'),
			exifInfo: { fileSizeInByte: 2, model: 'iPhone 3G' }
		});
		expect(ids([threeG, copy, threeGs])).toEqual(['3g', '3gs']);
		expect(ids([copy, threeG, threeGs])).toEqual(['3g', '3gs']);
	});
});

describe('choosePhotos locations', () => {
	it('takes the location from a duplicate when the copy kept has none', () => {
		const { photos } = choosePhotos([
			asset('original', { duplicateId: 'd', exifInfo: { fileSizeInByte: 4_000_000 } }),
			asset('copy', {
				duplicateId: 'd',
				exifInfo: { fileSizeInByte: 900_000, latitude: 52.52, longitude: 13.4 }
			})
		]);

		expect(photos.map(({ id, exifInfo }) => [id, exifInfo?.latitude, exifInfo?.longitude])).toEqual(
			[['original', 52.52, 13.4]]
		);
	});
});

describe('syncImmich', () => {
	const people = (db: ReturnType<typeof openDatabase>) =>
		db.prepare('SELECT name, immich_person_id FROM people ORDER BY name').all();
	const pictured = (db: ReturnType<typeof openDatabase>) =>
		db
			.prepare(
				`SELECT photo_id, name FROM pictured_people
				 JOIN people ON people.id = person_id ORDER BY photo_id, name`
			)
			.all();

	it('stores photos and the named people pictured in them', () => {
		const db = openDatabase(':memory:');
		const report = syncImmich(db, {
			people: [bo, remy, stranger],
			assets: [asset('p1', showing(bo, remy, stranger)), asset('p2')]
		});

		expect(report).toMatchObject({ photos: 2, peopleAdded: 2 });
		expect(people(db)).toEqual([
			{ name: 'Bo Jeanes', immich_person_id: 'immich-bo' },
			{ name: 'Remy Example', immich_person_id: 'immich-remy' }
		]);
		expect(pictured(db)).toEqual([
			{ photo_id: 'p1', name: 'Bo Jeanes' },
			{ photo_id: 'p1', name: 'Remy Example' }
		]);
	});

	// As the legacy import would: a person with something referring to them.
	function addedElsewhere(db: ReturnType<typeof openDatabase>, name: string) {
		const { lastInsertRowid } = db.prepare('INSERT INTO people (name) VALUES (?)').run(name);
		db.prepare('INSERT INTO notes (person_id, occurred_at, body) VALUES (?, ?, ?)').run(
			lastInsertRowid,
			0,
			`A note by ${name}`
		);
	}

	it('only adds people who are pictured in the trip', () => {
		const db = openDatabase(':memory:');
		const report = syncImmich(db, {
			people: [bo, remy, remington],
			assets: [asset('p1', showing(bo))]
		});

		expect(report.peopleAdded).toBe(1);
		expect(people(db)).toEqual([{ name: 'Bo Jeanes', immich_person_id: 'immich-bo' }]);
	});

	it('removes people who are no longer pictured or referred to', () => {
		const db = openDatabase(':memory:');
		addedElsewhere(db, 'Tess Example');
		syncImmich(db, { people: [bo, remy], assets: [asset('p1', showing(bo, remy))] });

		const report = syncImmich(db, { people: [bo, remy], assets: [asset('p1', showing(bo))] });

		expect(report.peopleRemoved).toBe(1);
		expect(people(db).map(({ name }) => name)).toEqual(['Bo Jeanes', 'Tess Example']);
	});

	it('links someone added elsewhere to the only person with their name', () => {
		const db = openDatabase(':memory:');
		addedElsewhere(db, 'Remy Example');

		const report = syncImmich(db, { people: [remy], assets: [] });

		expect(report.peopleLinked).toEqual(['Remy Example']);
		expect(people(db)).toEqual([{ name: 'Remy Example', immich_person_id: 'immich-remy' }]);
	});

	it('leaves someone unlinked when more than one person has their name', () => {
		const db = openDatabase(':memory:');
		addedElsewhere(db, 'Remy Example');

		const report = syncImmich(db, {
			people: [remy, { id: 'immich-remy-2', name: 'Remy Example' }],
			assets: []
		});

		expect(report.peopleUnresolved).toEqual(['Remy Example']);
		expect(people(db)).toEqual([{ name: 'Remy Example', immich_person_id: null }]);
	});

	it('follows a rename in Immich', () => {
		const db = openDatabase(':memory:');
		syncImmich(db, { people: [remington], assets: [asset('p1', showing(remington))] });

		const renamed = { ...remington, name: 'Remy Example' };
		syncImmich(db, { people: [renamed], assets: [asset('p1', showing(renamed))] });

		expect(people(db)).toEqual([{ name: 'Remy Example', immich_person_id: 'immich-remington' }]);
	});

	const threePhotos = (...people: ImmichPerson[]) =>
		['p1', 'p2', 'p3'].map((id) => asset(id, showing(...people)));

	it('follows a merge in Immich, using the faces that moved', () => {
		const db = openDatabase(':memory:');
		syncImmich(db, {
			people: [bo, remy, remington],
			assets: [...threePhotos(bo, remington), asset('p4', showing(remy, remington))]
		});
		const remingtonRow = db.prepare('SELECT id FROM people WHERE name = ?').get('Remington')!.id;
		db.prepare('INSERT INTO notes (person_id, occurred_at, body) VALUES (?, ?, ?)').run(
			remingtonRow,
			0,
			'Written as Remington'
		);

		const report = syncImmich(db, {
			people: [bo, remy],
			assets: [...threePhotos(bo, remy), asset('p4', showing(remy))]
		});

		expect(report.peopleMerged).toEqual(['Remington into Remy Example']);
		expect(people(db)).toEqual([
			{ name: 'Bo Jeanes', immich_person_id: 'immich-bo' },
			{ name: 'Remy Example', immich_person_id: 'immich-remy' }
		]);
		expect(db.prepare('SELECT name FROM notes JOIN people ON people.id = person_id').get()).toEqual(
			{ name: 'Remy Example' }
		);
		expect(pictured(db).filter(({ photo_id }) => photo_id === 'p4')).toEqual([
			{ photo_id: 'p4', name: 'Remy Example' }
		]);
	});

	it('does not mistake someone who was already in the photos for a merge', () => {
		const db = openDatabase(':memory:');
		syncImmich(db, { people: [bo, remington], assets: threePhotos(bo, remington) });

		const report = syncImmich(db, { people: [bo], assets: threePhotos(bo) });

		expect(report.peopleMerged).toEqual([]);
		expect(report.peopleUnresolved).toEqual(['Remington']);
	});

	it('does not take someone just named for a merge', () => {
		const db = openDatabase(':memory:');
		const stranger = { id: 'immich-dana', name: '' };
		syncImmich(db, {
			people: [bo, remington, stranger],
			assets: threePhotos(bo, remington, stranger)
		});

		const report = syncImmich(db, {
			people: [bo, { ...stranger, name: 'Dana' }],
			assets: threePhotos(bo, stranger)
		});

		expect(report.peopleMerged).toEqual([]);
		expect(report.peopleUnresolved).toEqual(['Remington']);
	});

	it('keeps an unresolved person, and their faces, so a later sync can resolve them', () => {
		const db = openDatabase(':memory:');
		syncImmich(db, { people: [bo, remington], assets: threePhotos(bo, remington) });
		syncImmich(db, { people: [bo], assets: threePhotos(bo) });

		expect(people(db)).toContainEqual({ name: 'Remington', immich_person_id: 'immich-remington' });
		expect(pictured(db).filter(({ name }) => name === 'Remington')).toHaveLength(3);

		const report = syncImmich(db, {
			people: [bo, { id: 'immich-remy-new', name: 'Remington' }],
			assets: threePhotos(bo)
		});
		expect(report.peopleLinked).toEqual(['Remington']);
	});

	it('keeps the link and name of someone whose name was cleared in Immich', () => {
		const db = openDatabase(':memory:');
		syncImmich(db, { people: [bo, remington], assets: threePhotos(bo, remington) });

		const report = syncImmich(db, {
			people: [bo, { ...remington, name: '' }],
			assets: threePhotos(bo, { ...remington, name: '' })
		});

		expect(report.peopleMerged).toEqual([]);
		expect(report.peopleUnresolved).toEqual([]);
		expect(people(db)).toContainEqual({ name: 'Remington', immich_person_id: 'immich-remington' });
	});

	it('takes the Immich name when linking someone added elsewhere', () => {
		const db = openDatabase(':memory:');
		addedElsewhere(db, 'Remy Example');

		syncImmich(db, { people: [remy], assets: [] });
		syncImmich(db, { people: [{ ...remy, name: 'Remy' }], assets: [] });

		expect(people(db)).toEqual([{ name: 'Remy', immich_person_id: 'immich-remy' }]);
	});

	it('refuses to remove every photo when Immich returns none', () => {
		const db = openDatabase(':memory:');
		syncImmich(db, { people: [], assets: [asset('p1')] });

		expect(() => syncImmich(db, { people: [], assets: [] })).toThrow('Immich returned no photos');
	});

	it('removes photos that are no longer in the trip', () => {
		const db = openDatabase(':memory:');
		syncImmich(db, { people: [bo], assets: [asset('p1', showing(bo)), asset('p2')] });

		const report = syncImmich(db, { people: [bo], assets: [asset('p2')] });

		expect(report.photosRemoved).toBe(1);
		expect(db.prepare('SELECT id FROM photos').all()).toEqual([{ id: 'p2' }]);
		expect(pictured(db)).toEqual([]);
	});

	it('keeps the name each photo was uploaded with', () => {
		const db = openDatabase(':memory:');
		syncImmich(db, {
			people: [],
			assets: [asset('p1', { originalFileName: 'wherewasi-529.jpg' })]
		});

		expect(db.prepare('SELECT id, file_name FROM photos').all()).toEqual([
			{ id: 'p1', file_name: 'wherewasi-529.jpg' }
		]);
	});

	it('fills in the name of a photo synced before names were kept', () => {
		const db = openDatabase(':memory:');
		syncImmich(db, { people: [], assets: [asset('p1')] });
		db.exec('UPDATE photos SET file_name = NULL');

		syncImmich(db, {
			people: [],
			assets: [asset('p1', { originalFileName: 'wherewasi-529.jpg' })]
		});

		expect(db.prepare('SELECT file_name FROM photos').get()).toEqual({
			file_name: 'wherewasi-529.jpg'
		});
	});

	it('corrects the times of photos from a camera with a wrong clock and no timezone', () => {
		const db = openDatabase(':memory:');
		const lx3 = (id: string, timeZone: string | null) =>
			asset(id, {
				fileCreatedAt: '2010-03-21T06:49:04.000Z',
				exifInfo: { fileSizeInByte: 1000, model: 'DMC-LX3', timeZone }
			});

		syncImmich(db, {
			people: [],
			assets: [lx3('clock-wrong', null), lx3('knew-its-zone', 'Europe/London')],
			clockOffsets: new Map([['DMC-LX3', -10]])
		});

		expect(
			db
				.prepare('SELECT id, taken_at FROM photos ORDER BY id')
				.all()
				.map(({ id, taken_at }) => ({ id, takenAt: new Date(taken_at as number).toISOString() }))
		).toEqual([
			{ id: 'clock-wrong', takenAt: '2010-03-20T20:49:04.000Z' },
			{ id: 'knew-its-zone', takenAt: '2010-03-21T06:49:04.000Z' }
		]);
	});
});
