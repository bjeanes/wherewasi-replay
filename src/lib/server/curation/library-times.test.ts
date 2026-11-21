import type { AssetResponseDto } from '@immich/sdk';
import { describe, expect, it } from 'vitest';
import {
	parseExifCsv,
	planLibraryTimes,
	type ExifTimes,
	type LibraryTimesConfig
} from './library-times.ts';

const OWNER = 'owner';
const BRISBANE = { latitude: -27.47, longitude: 153.02 };
const DENVER = { latitude: 39.74, longitude: -104.99 };
const config: LibraryTimesConfig = {
	homes: [
		{ from: '2005-07-01', zone: 'Australia/Brisbane' },
		{ from: '2011-03-01', zone: 'America/Denver' }
	]
};

function photo(
	path: string,
	clock: string,
	exif: Partial<ExifTimes> = {},
	immich: { dateTimeOriginal?: string; timeZone?: string | null } = {}
): { exif: ExifTimes; asset: AssetResponseDto } {
	return {
		exif: {
			path,
			model: 'DMC-LX3',
			clock: Date.parse(`${clock}Z`),
			fromName: false,
			offsetMinutes: null,
			cameraZoneMinutes: null,
			cameraDstMinutes: null,
			gpsTime: null,
			latitude: null,
			longitude: null,
			...exif
		},
		asset: {
			id: path,
			originalPath: path,
			ownerId: OWNER,
			isTrashed: false,
			type: 'IMAGE',
			exifInfo: {
				// Immich reads a clock without a zone as UTC.
				dateTimeOriginal: immich.dateTimeOriginal ?? `${clock}+00:00`,
				timeZone: immich.timeZone ?? null
			}
		} as AssetResponseDto
	};
}

function plan(photos: ReturnType<typeof photo>[], options: Partial<LibraryTimesConfig> = {}) {
	return planLibraryTimes(
		'test',
		photos.map((each) => each.asset),
		photos.map((each) => each.exif),
		{ ...config, ...options },
		{ owner: OWNER }
	);
}

describe('parseExifCsv', () => {
	it('reads the columns it needs, and drops a position of 0,0', () => {
		const csv = [
			'SourceFile,Model,DateTimeOriginal,SubSecTimeOriginal,OffsetTimeOriginal,GPSDateTime,GPSLatitude,GPSLongitude,TimeZone,DaylightSavings',
			'"/data/library/a, b.jpg",Pixel,2019:12:20 22:13:36,225,+11:00,2019:12:20 11:12:40Z,-37.79,144.99,,',
			'/data/library/c.jpg,Canon EOS REBEL T4i,2012:12:13 21:38:49,00,,,0,0,-300,60',
			'/data/library/2012-07-31 19.05.26.jpg,,,,,,39.74,-104.99,,',
			'/data/library/IMG_1234.jpg,,,,,,,,,',
			'/data/library/IMG_20081399_120000.jpg,,,,,,,,,',
			'/data/library/d.mov,,,,,,,,,'
		].join('\n');

		expect(parseExifCsv(csv)).toEqual([
			{
				path: '/data/library/a, b.jpg',
				model: 'Pixel',
				clock: Date.parse('2019-12-20T22:13:36Z'),
				fromName: false,
				offsetMinutes: 660,
				cameraZoneMinutes: null,
				cameraDstMinutes: null,
				gpsTime: Date.parse('2019-12-20T11:12:40Z'),
				latitude: -37.79,
				longitude: 144.99
			},
			{
				path: '/data/library/c.jpg',
				model: 'Canon EOS REBEL T4i',
				clock: Date.parse('2012-12-13T21:38:49Z'),
				fromName: false,
				offsetMinutes: null,
				cameraZoneMinutes: -300,
				cameraDstMinutes: 60,
				gpsTime: null,
				latitude: null,
				longitude: null
			},
			{
				path: '/data/library/2012-07-31 19.05.26.jpg',
				model: '',
				clock: Date.parse('2012-07-31T19:05:26Z'),
				fromName: true,
				offsetMinutes: null,
				cameraZoneMinutes: null,
				cameraDstMinutes: null,
				gpsTime: null,
				latitude: 39.74,
				longitude: -104.99
			}
		]);
	});
});

describe('parseExifCsv without optional columns', () => {
	it('reads a CSV that has no column for tags no file had', () => {
		const csv = ['SourceFile,DateTimeOriginal,GPSLatitude', '/a.jpg,2010:01:01 10:00:00,-'].join(
			'\n'
		);

		expect(parseExifCsv(csv)).toMatchObject([
			{ path: '/a.jpg', model: '', offsetMinutes: null, cameraZoneMinutes: null, latitude: null }
		]);
	});
});

describe('planLibraryTimes', () => {
	it('takes the moment from the offset the camera wrote, and the zone from where', () => {
		const { changes } = plan([
			photo('a', '2012-06-01T10:00:00', { model: 'Pixel', offsetMinutes: -360, ...DENVER })
		]);

		expect(changes).toEqual([
			{
				assetId: 'a',
				before: { dateTimeOriginal: '2012-06-01T10:00:00+00:00', timeZone: null },
				after: { dateTimeOriginal: '2012-06-01T10:00:00-06:00', timeZone: 'America/Denver' },
				reason: 'the offset the camera wrote'
			}
		]);
	});

	it("measures a camera's clock from its GPS time, allowing for drift", () => {
		// A clock on Brisbane time, three minutes fast, in Denver.
		const { changes } = plan([
			photo('a', '2013-02-03T06:38:28', {
				gpsTime: Date.parse('2013-02-02T20:35:28Z'),
				...DENVER
			})
		]);

		expect(changes[0].after).toEqual({
			dateTimeOriginal: '2013-02-02T13:38:28-07:00',
			timeZone: 'America/Denver'
		});
	});

	it('ignores a GPS time from a stale fix', () => {
		const { changes } = plan([
			photo('a', '2013-02-03T06:38:28', { gpsTime: Date.parse('2013-02-02T20:31:00Z') })
		]);

		expect(changes[0].reason).toBe("the camera's clock on home time");
	});

	it("takes a phone's clock to be on local time where it was", () => {
		const { changes } = plan([photo('a', '2009-09-01T12:00:00', { model: 'iPhone', ...DENVER })]);

		expect(changes[0].after.dateTimeOriginal).toBe('2009-09-01T12:00:00-06:00');
	});

	it('fills in a camera between two measurements that agree', () => {
		const measured = (path: string, clock: string, gps: string) =>
			photo(path, clock, { gpsTime: Date.parse(gps), ...DENVER });
		const { changes } = plan([
			measured('before', '2013-02-03T10:00:00', '2013-02-03T00:00:00Z'),
			photo('between', '2013-03-01T10:00:00'),
			measured('after', '2013-04-01T10:00:00', '2013-04-01T00:00:00Z')
		]);

		expect(changes.find((change) => change.assetId === 'between')).toMatchObject({
			after: { dateTimeOriginal: '2013-02-28T17:00:00-07:00', timeZone: 'America/Denver' },
			reason: "the camera's clock, measured either side"
		});
	});

	it('sets aside a photo between two measurements that disagree, since the clock changed', () => {
		const { setAside } = plan([
			photo('before', '2012-12-16T10:00:00', { gpsTime: Date.parse('2012-12-16T15:00:00Z') }),
			photo('between', '2012-12-20T10:00:00'),
			photo('after', '2012-12-27T10:00:00', { gpsTime: Date.parse('2012-12-27T00:00:00Z') })
		]);

		expect(setAside).toEqual([
			{ assetId: 'between', reason: "the camera's clock changed around then" }
		]);
	});

	it("uses a model's zone setting, read the way its measured photos match", () => {
		const t4i = { model: 'Canon EOS REBEL T4i', cameraZoneMinutes: -300, cameraDstMinutes: 60 };
		const { changes } = plan([
			photo('measured', '2012-12-13T20:00:00', {
				...t4i,
				gpsTime: Date.parse('2012-12-14T01:00:00Z')
			}),
			photo('a', '2012-12-13T21:38:49', { ...t4i, ...DENVER })
		]);

		expect(changes.find((change) => change.assetId === 'a')).toMatchObject({
			after: { dateTimeOriginal: '2012-12-13T19:38:49-07:00' },
			reason: 'the zone the camera was set to'
		});
	});

	it("ignores a model's zone setting when none of its photos can check it", () => {
		const { changes } = plan([photo('a', '2008-06-01T12:00:00', { cameraZoneMinutes: -300 })]);

		expect(changes[0].reason).toBe("the camera's clock on home time");
	});

	it("doesn't fill a phone's clock from its neighbours, since it follows the phone around", () => {
		const iphone = (path: string, clock: string, place = {}) =>
			photo(path, clock, { model: 'iPhone', ...place });
		const { changes } = plan([
			iphone('before', '2008-06-01T12:00:00', BRISBANE),
			iphone('between', '2008-06-10T12:00:00'),
			iphone('after', '2008-06-20T12:00:00', BRISBANE)
		]);

		expect(changes.find((change) => change.assetId === 'between')?.reason).toBe(
			"the camera's clock on home time"
		);
	});

	it("doesn't fill photos without a model from each other", () => {
		const unknown = (path: string, clock: string, gps?: string) =>
			photo(path, clock, { model: '', ...(gps && { gpsTime: Date.parse(gps) }) });
		const { changes } = plan([
			unknown('before', '2008-06-01T12:00:00', '2008-06-01T17:00:00Z'),
			unknown('between', '2008-06-10T12:00:00'),
			unknown('after', '2008-06-20T12:00:00', '2008-06-20T17:00:00Z')
		]);

		expect(changes.find((change) => change.assetId === 'between')?.reason).toBe(
			"the camera's clock on home time"
		);
	});

	it('ignores a GPS time off the hour, unless the zone there is too', () => {
		const offHour = (path: string, place: object) =>
			photo(path, '2015-01-10T12:00:00', {
				model: path,
				gpsTime: Date.parse('2015-01-10T06:30:00Z'),
				...place
			});
		const delhi = { latitude: 28.61, longitude: 77.21 };
		const { changes, setAside } = plan([offHour('brisbane', BRISBANE), offHour('delhi', delhi)]);

		expect(changes.map((change) => [change.assetId, change.reason])).toEqual([
			['delhi', 'its GPS time']
		]);
		// Without its GPS time, it falls back to home time, but it was located elsewhere.
		expect(setAside.map((aside) => aside.assetId)).toEqual(['brisbane']);
	});

	it.each([
		[{ offsetHours: 10 }, '2010-04-10T12:00:00+02:00'],
		[{ zone: 'Australia/Brisbane' }, '2010-04-10T12:00:00+02:00']
	])('uses a clock as remembered: %j', (clock, expected) => {
		const paris = { latitude: 48.86, longitude: 2.35 };
		const { changes } = plan([photo('a', '2010-04-10T20:00:00', paris)], {
			clocks: [{ model: 'DMC-LX3', from: '2010-03-20', to: '2010-06-06', ...clock }]
		});

		expect(changes[0]).toMatchObject({
			after: { dateTimeOriginal: expected, timeZone: 'Europe/Paris' },
			reason: "the camera's clock, as remembered"
		});
	});

	it('otherwise takes the clock to be on home time', () => {
		const { changes } = plan([photo('a', '2008-06-01T12:00:00')]);

		expect(changes[0].after).toEqual({
			dateTimeOriginal: '2008-06-01T12:00:00+10:00',
			timeZone: 'Australia/Brisbane'
		});
	});

	it('sets aside a photo on home time if one nearby was taken elsewhere', () => {
		const { setAside } = plan([
			photo('phone', '2008-06-01T13:00:00', { model: 'iPhone', ...DENVER }),
			photo('camera', '2008-06-02T03:00:00')
		]);

		expect(setAside).toEqual([
			{
				assetId: 'camera',
				reason: "taken while in America/Denver, with the camera's clock unknown"
			}
		]);
	});

	it('sets aside a photo on home time that Immich has located elsewhere', () => {
		const located = photo('a', '2008-06-01T12:00:00');
		located.asset.exifInfo!.latitude = DENVER.latitude;
		located.asset.exifInfo!.longitude = DENVER.longitude;

		expect(plan([located]).setAside.map((aside) => aside.reason)).toEqual([
			"taken while in America/Denver, with the camera's clock unknown"
		]);
	});

	it('leaves a photo alone when Immich already has its moment and offset', () => {
		const { changes } = plan([
			photo(
				'a',
				'2008-06-01T12:00:00',
				{ ...BRISBANE },
				{ dateTimeOriginal: '2008-06-01T02:00:00+00:00', timeZone: 'UTC+10' }
			)
		]);

		expect(changes).toEqual([]);
	});

	it("keeps Immich's zone when nothing says where a photo was taken", () => {
		const { changes } = plan([photo('a', '2013-02-03T06:38:28', {}, { timeZone: 'UTC+10' })], {
			clocks: [{ model: 'DMC-LX3', from: '2013-01-01', to: '2013-12-31', offsetHours: 10 }]
		});

		expect(changes[0].after).toEqual({
			dateTimeOriginal: '2013-02-03T06:38:28+10:00',
			timeZone: 'UTC+10'
		});
	});

	it("sets aside a photo that would move more than a day, since the camera's date may be wrong", () => {
		const { setAside } = plan([
			photo('a', '2008-06-01T12:00:00', {}, { dateTimeOriginal: '2010-06-01T12:00:00+00:00' })
		]);

		expect(setAside.map((aside) => aside.reason)).toEqual([
			"more than a day from Immich's time, so the camera's date may be wrong"
		]);
	});

	it('leaves alone photos from before `since`', () => {
		expect(plan([photo('a', '2008-06-01T12:00:00')], { since: '2009-01-01' })).toMatchObject({
			changes: [],
			setAside: []
		});
	});

	it("leaves out other people's photos and those in the trash", () => {
		const theirs = photo('theirs', '2008-06-01T12:00:00');
		theirs.asset.ownerId = 'partner';
		const trashed = photo('trashed', '2008-06-01T12:00:00');
		trashed.asset.isTrashed = true;

		expect(plan([theirs, trashed])).toMatchObject({ changes: [], setAside: [] });
	});
});

describe('planLibraryTimes, for a file without a date', () => {
	function named(
		name: string,
		immich: { dateTimeOriginal: string; timeZone: string | null },
		at = {}
	) {
		const clock = /(\d{4})-?(\d\d)-?(\d\d)[ _]?(\d\d)\.?(\d\d)\.?(\d\d)/.exec(name)!;
		const [, year, month, day, hour, minute, second] = clock;
		return photo(
			name,
			`${year}-${month}-${day}T${hour}:${minute}:${second}`,
			{ model: '', fromName: true, ...at },
			immich
		);
	}

	it("keeps Immich's local time when the name matches it, and corrects the zone", () => {
		const { changes } = plan([
			named(
				'2012-07-31 19.05.26.jpg',
				{ dateTimeOriginal: '2012-07-31T09:05:26+00:00', timeZone: 'UTC+10' },
				DENVER
			)
		]);

		expect(changes).toEqual([
			{
				assetId: '2012-07-31 19.05.26.jpg',
				before: { dateTimeOriginal: '2012-07-31T09:05:26+00:00', timeZone: 'UTC+10' },
				after: { dateTimeOriginal: '2012-07-31T19:05:26-06:00', timeZone: 'America/Denver' },
				reason: "the time in its name, matching Immich's local time"
			}
		]);
	});

	it("keeps Immich's moment when the name matches it in the zone of a photo nearby", () => {
		const burst = named('00001IMG_00001_BURST20120731190526.jpg', {
			dateTimeOriginal: '2012-08-01T01:05:27+00:00',
			timeZone: 'UTC+10'
		});
		const phone = photo('phone', '2012-07-31T18:00:00', { model: 'iPhone', ...DENVER });

		expect(plan([burst, phone]).changes.find((c) => c.assetId === burst.asset.id)).toEqual({
			assetId: burst.asset.id,
			before: { dateTimeOriginal: '2012-08-01T01:05:27+00:00', timeZone: 'UTC+10' },
			after: { dateTimeOriginal: '2012-07-31T19:05:27-06:00', timeZone: 'America/Denver' },
			reason: "the time in its name, matching Immich's moment"
		});
	});

	it('otherwise takes the zone to be home', () => {
		const { changes } = plan([
			named('IMG_20080601_120000.jpg', {
				dateTimeOriginal: '2008-06-01T01:00:00+00:00',
				timeZone: 'UTC+11'
			})
		]);

		expect(changes[0].after).toEqual({
			dateTimeOriginal: '2008-06-01T12:00:00+10:00',
			timeZone: 'Australia/Brisbane'
		});
	});

	it('sets aside a photo whose name matches neither, and never uses the time in the name', () => {
		const { changes, setAside } = plan([
			named('IMG_20080601_120000.jpg', {
				dateTimeOriginal: '2008-06-03T12:00:00+00:00',
				timeZone: 'UTC+10'
			})
		]);

		expect(changes).toEqual([]);
		expect(setAside.map((aside) => aside.reason)).toEqual([
			"the time in its name matches neither Immich's local time nor its moment"
		]);
	});

	it("reads a time without Immich's zone as UTC", () => {
		const { changes } = plan([
			named(
				'2012-07-31 19.05.26.jpg',
				{ dateTimeOriginal: '2012-07-31T19:05:26+00:00', timeZone: null },
				DENVER
			)
		]);

		expect(changes[0].after).toEqual({
			dateTimeOriginal: '2012-07-31T19:05:26-06:00',
			timeZone: 'America/Denver'
		});
	});

	it('looks for photos nearby around the moment each zone gives', () => {
		const burst = named('00001IMG_00001_BURST20080731190526.jpg', {
			dateTimeOriginal: '2008-07-31T09:05:26+00:00',
			timeZone: 'UTC+10'
		});
		// Near the moment on Denver's time, and on home's, which rules home out.
		const after = photo('after', '2008-07-31T23:00:00', { model: 'iPhone', ...DENVER });
		const before = photo('before', '2008-07-30T21:00:00', { model: 'iPhone', ...DENVER });

		expect(
			plan([burst, after, before]).changes.find((c) => c.assetId === burst.asset.id)?.after
		).toEqual({
			dateTimeOriginal: '2008-07-31T19:05:26-06:00',
			timeZone: 'America/Denver'
		});
	});

	it('leaves alone photos from before `since`', () => {
		const old = named('IMG_20080601_120000.jpg', {
			dateTimeOriginal: '2008-06-01T01:00:00+00:00',
			timeZone: 'UTC+11'
		});

		expect(plan([old], { since: '2009-01-01' })).toMatchObject({ changes: [], setAside: [] });
	});

	it('sets aside a photo that fits more than one zone, such as home before a trip', () => {
		const burst = named('00001IMG_00001_BURST20080730120000.jpg', {
			dateTimeOriginal: '2008-07-30T12:00:00+00:00',
			timeZone: null
		});
		const phone = photo('phone', '2008-07-30T18:00:00', { model: 'iPhone', ...DENVER });

		expect(plan([burst, phone]).setAside).toEqual([
			{ assetId: burst.asset.id, reason: "couldn't tell where it was taken" }
		]);
	});

	it('tries zones just ahead of UTC too', () => {
		const burst = named('00001IMG_00001_BURST20120731120000.jpg', {
			dateTimeOriginal: '2012-07-31T02:00:00+00:00',
			timeZone: 'UTC+10'
		});
		const phone = photo('phone', '2012-07-31T12:00:00', {
			model: 'iPhone',
			latitude: 51.51,
			longitude: -0.13
		});

		expect(plan([burst, phone]).changes.find((c) => c.assetId === burst.asset.id)?.after).toEqual({
			dateTimeOriginal: '2012-07-31T12:00:00+01:00',
			timeZone: 'Europe/London'
		});
	});
});
