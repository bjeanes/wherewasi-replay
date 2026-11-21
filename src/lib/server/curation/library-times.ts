import type { AssetResponseDto } from '@immich/sdk';
import tzLookup from 'tz-lookup';
import { offsetMs as zoneOffsetMs } from '../../explore.ts';
import { localTime } from './legacy-photos.ts';
import type { Change, Plan } from './plan.ts';

const HOUR_MS = 60 * 60 * 1000;
const DAY_MS = 24 * HOUR_MS;
const QUARTER_HOUR_MS = 15 * 60 * 1000;
const CLOCK_DRIFT_MS = 5 * 60 * 1000; // a camera's clock can be this far out
const AGREEING_MEASUREMENTS_MS = 180 * DAY_MS;
const SINGLE_MEASUREMENT_MS = 30 * DAY_MS;
const NEARBY_MS = 12 * HOUR_MS; // photos this close in time are assumed to be in the same place
const TRUSTED_SETTING = 0.9; // share of a model's measured photos its zone setting must match
const FURTHEST_MOVE_MS = 26 * HOUR_MS; // from UTC-12 to UTC+14
const SAME_MOMENT_MS = 1000;
// Phones set their clocks from the network, so they're on local time.
const PHONE = /iphone|ipad|pixel|nexus|galaxy|^sm-|htc|moto/i;
// Names a phone or app gives a photo as it's taken, on local time.
const NAMED_AT = [
	/BURST(\d{4})(\d\d)(\d\d)(\d\d)(\d\d)(\d\d)/, // Pixel bursts
	/^(\d{4})-(\d\d)-(\d\d) (\d\d)\.(\d\d)\.(\d\d)/, // Dropbox's camera uploads
	/^(?:IMG|PANO)_(\d{4})(\d\d)(\d\d)_(\d\d)(\d\d)(\d\d)/ // Android cameras
];

export interface ExifTimes {
	path: string;
	model: string;
	clock: number; // the camera's clock, as if it were UTC
	fromName: boolean; // the clock is the time in the file's name, as it has no date
	offsetMinutes: number | null; // OffsetTimeOriginal
	cameraZoneMinutes: number | null; // the zone a Canon was set to
	cameraDstMinutes: number | null;
	gpsTime: number | null;
	latitude: number | null;
	longitude: number | null;
}

export interface LibraryTimesConfig {
	// Where the owner lived, from each date on. Otherwise, a camera's clock is
	// taken to be on that zone's time.
	homes: { from: string; zone: string }[];
	// Photos from before this date, by the camera's clock, are left alone.
	since?: string;
	// A camera's clock as the owner remembers it, by the camera's own dates:
	// hours ahead of UTC, or a zone's time, such as for someone else's camera.
	clocks?: ({ model: string; from: string; to: string } & (
		{ offsetHours: number } | { zone: string }
	))[];
}

export interface TimesPlan extends Plan {
	setAside: { assetId: string; reason: string }[];
}

interface Evidence {
	exif: ExifTimes;
	asset: AssetResponseDto;
	offsetMs?: number; // how far the clock was ahead of UTC
	how?: string;
	zone?: string; // from where it was taken
}

// Parses `exiftool -csv -n` output with the columns the README asks for.
export function parseExifCsv(text: string): ExifTimes[] {
	const [header, ...lines] = text.split(/\r?\n/).filter((line) => line.length > 0);
	const columns = splitCsv(header);
	const required = (name: string) => {
		const index = columns.indexOf(name);
		if (index < 0) throw new Error(`The CSV has no ${name} column`);
		return index;
	};
	// exiftool leaves out a column that no file has a value for.
	const optional = (name: string) => columns.indexOf(name);
	const [path, taken] = ['SourceFile', 'DateTimeOriginal'].map(required);
	const [model, offset, gps, latitude, longitude, cameraZone, cameraDst] = [
		'Model',
		'OffsetTimeOriginal',
		'GPSDateTime',
		'GPSLatitude',
		'GPSLongitude',
		'TimeZone',
		'DaylightSavings'
	].map(optional);

	return lines.flatMap((line) => {
		const fields = splitCsv(line);
		const field = (index: number) => (index < 0 ? undefined : fields[index]);
		const dated = exifTime(field(taken));
		const clock = dated ?? nameTime(fields[path]);
		if (clock === null) return [];
		const lat = number(field(latitude));
		const lng = number(field(longitude));
		return [
			{
				path: fields[path],
				model: field(model) ?? '',
				clock,
				fromName: dated === null,
				offsetMinutes: offsetMinutes(field(offset)),
				cameraZoneMinutes: number(field(cameraZone)),
				cameraDstMinutes: number(field(cameraDst)),
				gpsTime: exifTime(field(gps)),
				latitude: located(lat, lng) ? lat : null,
				longitude: located(lat, lng) ? lng : null
			}
		];
	});
}

// Plans to give each of `owner`'s photos the moment it was taken, and the zone
// where, from the strongest clue about its camera's clock. A photo is set aside
// where the clues contradict each other.
export function planLibraryTimes(
	name: string,
	assets: AssetResponseDto[],
	exif: ExifTimes[],
	config: LibraryTimesConfig,
	{ owner }: { owner: string }
): TimesPlan {
	const byPath = new Map(
		assets
			.filter((asset) => asset.ownerId === owner && !asset.isTrashed && asset.type === 'IMAGE')
			.map((asset) => [asset.originalPath, asset])
	);
	const all: Evidence[] = exif.flatMap((each) => {
		const asset = byPath.get(each.path);
		return asset?.exifInfo?.dateTimeOriginal ? [{ exif: each, asset }] : [];
	});
	const photos = all.filter((photo) => !photo.exif.fromName);
	const since = config.since ? Date.parse(config.since) : -Infinity;
	photos.sort((a, b) => a.exif.clock - b.exif.clock);

	for (const photo of photos) measure(photo);
	const anchors = photos.filter((photo) => photo.offsetMs !== undefined && photo.zone);
	anchors.sort((a, b) => moment(a) - moment(b));

	const clockChangedAround = new Set<Evidence>();
	for (const [model, camera] of Object.entries(Object.groupBy(photos, (p) => p.exif.model))) {
		// Photos without a model may be from any number of cameras, and a phone's
		// clock follows it around, so neither can be filled from its neighbours.
		const stretches = model !== '' && !PHONE.test(model);
		for (const photo of fillClocks(camera!, config, { stretches })) clockChangedAround.add(photo);
	}

	const plan: TimesPlan = { name, changes: [], setAside: [] };
	const setAside = (photo: Evidence, reason: string) =>
		plan.setAside.push({ assetId: photo.asset.id, reason });
	for (const photo of photos) {
		if (photo.exif.clock < since) continue;
		if (photo.offsetMs === undefined && clockChangedAround.has(photo)) {
			setAside(photo, "the camera's clock changed around then");
			continue;
		}
		if (photo.offsetMs === undefined) {
			const home = homeAt(config, photo.exif.clock);
			if (!home) {
				setAside(photo, 'before the first home');
				continue;
			}
			photo.offsetMs = onZoneTime(home, photo.exif.clock);
			photo.how = "the camera's clock on home time";
			const away = [photo.zone, ...zonesNear(anchors, moment(photo))].find(
				(zone) => zone && offsetIn(zone, moment(photo)) !== offsetIn(home, moment(photo))
			);
			if (away) {
				setAside(photo, `taken while in ${away}, with the camera's clock unknown`);
				continue;
			}
			photo.zone = home;
		}
		// Immich's zone outranks home, since it may come from where the photo was.
		photo.zone ??=
			nearestZone(anchors, moment(photo)) ??
			photo.asset.exifInfo?.timeZone ??
			homeAt(config, moment(photo));
		if (!photo.zone) {
			setAside(photo, "couldn't tell where it was taken");
			continue;
		}
		const move = Math.abs(moment(photo) - Date.parse(photo.asset.exifInfo!.dateTimeOriginal!));
		if (move > FURTHEST_MOVE_MS) {
			setAside(photo, "more than a day from Immich's time, so the camera's date may be wrong");
			continue;
		}

		const change = changeFor(photo.asset, moment(photo), photo.zone, photo.how!);
		if (change) plan.changes.push(change);
	}

	for (const photo of all.filter((each) => each.exif.fromName)) {
		if (photo.exif.clock < since) continue;
		const corrected = correctedByName(photo, anchors, config);
		if (typeof corrected === 'string') {
			setAside(photo, corrected);
			continue;
		}
		const change = changeFor(photo.asset, corrected.taken, corrected.zone, corrected.how);
		if (change) plan.changes.push(change);
	}

	return plan;
}

// When a file has no date, Immich takes its time from somewhere less reliable,
// such as when it was copied. It may still have the right moment or the right
// local time, with the wrong zone. The time in the name shows which to keep.
// Unlike the main pass, this doesn't fall back to Immich's zone, since that's
// the part most likely to be wrong.
function correctedByName(
	photo: Evidence,
	anchors: Evidence[],
	config: LibraryTimesConfig
): { taken: number; zone: string; how: string } | string {
	const { dateTimeOriginal, timeZone, latitude, longitude } = photo.asset.exifInfo!;
	const current = Date.parse(dateTimeOriginal!);
	const lat = photo.exif.latitude ?? latitude ?? null;
	const lng = photo.exif.longitude ?? longitude ?? null;
	const position = located(lat, lng) ? tzLookup(lat!, lng!) : undefined;

	// Immich reads a time without a zone as UTC.
	const wallClock = current + (timeZone ? offsetIn(timeZone, current) : 0);
	if (Math.abs(wallClock - photo.exif.clock) <= CLOCK_DRIFT_MS) {
		const takenIn = (zone: string) => wallClock - onZoneTime(zone, wallClock);
		// Immich's moment may be most of a day out, so each zone near the local
		// time is tried, from UTC-12 to UTC+14, and kept if the photos near its
		// own moment agree. Home is kept if none are near its moment.
		const home = homeAt(config, wallClock);
		const tried = new Set([
			...[-14, -1, 12].flatMap((hours) => zonesNear(anchors, wallClock + hours * HOUR_MS)),
			...(home ? [home] : [])
		]);
		const nearby = position
			? [position]
			: [...tried].filter((zone) => {
					const nearest = nearestZone(anchors, takenIn(zone));
					return nearest === zone || (zone === home && nearest === undefined);
				});
		if (nearby.length !== 1) return "couldn't tell where it was taken";
		return {
			taken: takenIn(nearby[0]),
			zone: nearby[0],
			how: "the time in its name, matching Immich's local time"
		};
	}

	const zone = position ?? nearestZone(anchors, current) ?? homeAt(config, current);
	if (!zone) return 'before the first home';
	if (Math.abs(current + offsetIn(zone, current) - photo.exif.clock) <= CLOCK_DRIFT_MS) {
		return { taken: current, zone, how: "the time in its name, matching Immich's moment" };
	}
	return "the time in its name matches neither Immich's local time nor its moment";
}

function measure(photo: Evidence): void {
	const { exif, asset } = photo;
	const latitude = exif.latitude ?? asset.exifInfo?.latitude ?? null;
	const longitude = exif.longitude ?? asset.exifInfo?.longitude ?? null;
	if (located(latitude, longitude)) photo.zone = tzLookup(latitude!, longitude!);

	if (exif.offsetMinutes !== null) {
		photo.offsetMs = exif.offsetMinutes * 60_000;
		photo.how = 'the offset the camera wrote';
	} else if (exif.gpsTime !== null && gpsOffset(exif, photo.zone) !== undefined) {
		photo.offsetMs = gpsOffset(exif, photo.zone);
		photo.how = 'its GPS time';
	} else if (exif.latitude !== null && exif.longitude !== null && PHONE.test(exif.model)) {
		photo.offsetMs = onZoneTime(photo.zone!, exif.clock);
		photo.how = "a phone's clock where it was taken";
	}
}

// If the clock and GPS time aren't a whole number of hours apart, give or take
// drift, the GPS fix was probably stale. The exception is a zone, such as
// India's, that is itself off the hour.
function gpsOffset(exif: ExifTimes, zone: string | undefined): number | undefined {
	const ahead = exif.clock - exif.gpsTime!;
	const hours = Math.round(ahead / HOUR_MS) * HOUR_MS;
	const quarters = Math.round(ahead / QUARTER_HOUR_MS) * QUARTER_HOUR_MS;
	const offHour = zone !== undefined && offsetIn(zone, exif.gpsTime!) === quarters;
	const rounded = offHour ? quarters : hours;
	if (Math.abs(rounded) > 14 * HOUR_MS || Math.abs(ahead - rounded) > CLOCK_DRIFT_MS) {
		return undefined;
	}
	return rounded;
}

// Works out the clock of each of a camera's photos that wasn't measured, from
// the owner's memory, its zone setting or its measurements either side. Returns
// those between two measurements that disagree.
function fillClocks(
	photos: Evidence[],
	config: LibraryTimesConfig,
	{ stretches }: { stretches: boolean }
): Evidence[] {
	const measured = photos.filter((photo) => photo.offsetMs !== undefined);
	const setting = settingReading(measured);
	const changedAround: Evidence[] = [];
	let next = 0;
	for (const photo of photos) {
		if (photo.offsetMs !== undefined) continue;
		while (next < measured.length && measured[next].exif.clock < photo.exif.clock) next++;
		const before = measured[next - 1];
		const after = measured[next];
		const apart = before && after ? after.exif.clock - before.exif.clock : Infinity;

		const remembered = rememberedClock(photo.exif, config);
		if (remembered !== undefined) {
			photo.offsetMs = remembered;
			photo.how = "the camera's clock, as remembered";
		} else if (setting && photo.exif.cameraZoneMinutes !== null) {
			photo.offsetMs = setting(photo.exif) * 60_000;
			photo.how = 'the zone the camera was set to';
		} else if (!stretches) {
			continue;
		} else if (apart <= AGREEING_MEASUREMENTS_MS && before.offsetMs === after.offsetMs) {
			photo.offsetMs = before.offsetMs;
			photo.how = "the camera's clock, measured either side";
		} else if (apart <= AGREEING_MEASUREMENTS_MS) {
			changedAround.push(photo);
		} else {
			const nearest = [before, after]
				.filter((each) => each !== undefined)
				.sort(
					(a, b) =>
						Math.abs(a.exif.clock - photo.exif.clock) - Math.abs(b.exif.clock - photo.exif.clock)
				)[0];
			if (nearest && Math.abs(nearest.exif.clock - photo.exif.clock) <= SINGLE_MEASUREMENT_MS) {
				photo.offsetMs = nearest.offsetMs;
				photo.how = "the camera's clock, measured shortly before or after";
			}
		}
	}
	return changedAround;
}

// How to read a model's zone setting, if its measured photos show one way that
// matches. Canon's T4i, for one, leaves daylight saving out of its clock.
function settingReading(measured: Evidence[]): ((exif: ExifTimes) => number) | undefined {
	const set = measured.filter((photo) => photo.exif.cameraZoneMinutes !== null);
	if (set.length === 0) return undefined;
	const readings = [
		(exif: ExifTimes) => exif.cameraZoneMinutes!,
		(exif: ExifTimes) => exif.cameraZoneMinutes! + (exif.cameraDstMinutes ?? 0)
	];
	return readings.find(
		(reading) =>
			set.filter((photo) => reading(photo.exif) * 60_000 === photo.offsetMs).length >=
			TRUSTED_SETTING * set.length
	);
}

function rememberedClock(exif: ExifTimes, config: LibraryTimesConfig): number | undefined {
	const clock = config.clocks?.find(
		(each) =>
			each.model === exif.model &&
			exif.clock >= Date.parse(each.from) &&
			exif.clock < Date.parse(each.to) + DAY_MS
	);
	if (!clock) return undefined;
	return 'zone' in clock ? onZoneTime(clock.zone, exif.clock) : clock.offsetHours * HOUR_MS;
}

// How far ahead of UTC a clock on `zone`'s time was. It's looked up near the
// clock's own time, then again at the moment, in case of a change for daylight
// saving.
function onZoneTime(zone: string, clock: number): number {
	return offsetIn(zone, clock - offsetIn(zone, clock));
}

function homeAt(config: LibraryTimesConfig, time: number): string | undefined {
	return config.homes.findLast((home) => Date.parse(home.from) <= time)?.zone;
}

// The photos with a location, within `NEARBY_MS` of `time`.
function anchorsNear(anchors: Evidence[], time: number): Evidence[] {
	let low = 0;
	let high = anchors.length;
	while (low < high) {
		const middle = (low + high) >> 1;
		if (moment(anchors[middle]) < time - NEARBY_MS) low = middle + 1;
		else high = middle;
	}
	const near: Evidence[] = [];
	for (let i = low; i < anchors.length && moment(anchors[i]) <= time + NEARBY_MS; i++) {
		near.push(anchors[i]);
	}
	return near;
}

function zonesNear(anchors: Evidence[], time: number): string[] {
	return [...new Set(anchorsNear(anchors, time).map((anchor) => anchor.zone!))];
}

function nearestZone(anchors: Evidence[], time: number): string | undefined {
	const near = anchorsNear(anchors, time);
	near.sort((a, b) => Math.abs(moment(a) - time) - Math.abs(moment(b) - time));
	return near[0]?.zone;
}

function moment(photo: Evidence): number {
	return photo.exif.clock - photo.offsetMs!;
}

// Only planned where Immich has a different moment, or a zone with a different
// offset at that moment.
function changeFor(
	asset: AssetResponseDto,
	taken: number,
	zone: string,
	how: string
): Change | undefined {
	const { dateTimeOriginal, timeZone } = asset.exifInfo!;
	const current = Date.parse(dateTimeOriginal!);
	const sameMoment = Math.abs(current - taken) < SAME_MOMENT_MS;
	const sameOffset = timeZone != null && offsetIn(timeZone, taken) === offsetIn(zone, taken);
	if (sameMoment && sameOffset) return undefined;
	return {
		assetId: asset.id,
		before: { dateTimeOriginal, timeZone: timeZone ?? null },
		after: {
			dateTimeOriginal: localTime(taken, intlZone(zone)),
			timeZone: zone
		},
		reason: how
	};
}

export function intlZone(zone: string): string {
	const fixed = /^UTC([+-])(\d{1,2})(?::(\d\d))?$/.exec(zone);
	return fixed ? `${fixed[1]}${fixed[2].padStart(2, '0')}:${fixed[3] ?? '00'}` : zone;
}

// When Immich works out a zone itself, it stores a fixed offset, such as "UTC+10".
function offsetIn(zone: string, time: number): number {
	const fixed = /^UTC([+-])(\d{1,2})(?::(\d\d))?$/.exec(zone);
	if (!fixed) return zoneOffsetMs(zone, time);
	return (
		(fixed[1] === '-' ? -1 : 1) * (Number(fixed[2]) * HOUR_MS + Number(fixed[3] ?? 0) * 60_000)
	);
}

// A receiver without a fix can write 0,0.
function located(latitude: number | null, longitude: number | null): boolean {
	return (
		latitude !== null &&
		longitude !== null &&
		(Math.abs(latitude) > 0.01 || Math.abs(longitude) > 0.01)
	);
}

function number(text: string | undefined): number | null {
	const value = text ? Number(text) : NaN;
	return Number.isFinite(value) ? value : null;
}

function exifTime(text: string | undefined): number | null {
	const match = /^(\d{4}):(\d\d):(\d\d) (\d\d):(\d\d):(\d\d)/.exec(text ?? '');
	if (!match) return null;
	const [, year, month, day, hour, minute, second] = match.map(Number);
	return Date.UTC(year, month - 1, day, hour, minute, second);
}

function nameTime(path: string): number | null {
	const name = path.slice(path.lastIndexOf('/') + 1);
	const match = NAMED_AT.map((pattern) => pattern.exec(name)).find((each) => each !== null);
	if (!match) return null;
	const [, year, month, day, hour, minute, second] = match.map(Number);
	const time = Date.UTC(year, month - 1, day, hour, minute, second);
	// Date.UTC rolls a day or month that's out of range over into the next.
	const date = new Date(time);
	const real = date.getUTCMonth() === month - 1 && date.getUTCDate() === day;
	return real && hour < 24 && minute < 60 && second < 60 ? time : null;
}

function offsetMinutes(text: string | undefined): number | null {
	const match = /^([+-])(\d\d):(\d\d)$/.exec(text ?? '');
	if (!match) return null;
	return (match[1] === '-' ? -1 : 1) * (Number(match[2]) * 60 + Number(match[3]));
}

function splitCsv(line: string): string[] {
	const fields: string[] = [];
	let field = '';
	let quoted = false;
	for (let i = 0; i < line.length; i++) {
		const char = line[i];
		if (quoted && char === '"' && line[i + 1] === '"') {
			field += '"';
			i++;
		} else if (char === '"') quoted = !quoted;
		else if (char === ',' && !quoted) {
			fields.push(field);
			field = '';
		} else field += char;
	}
	fields.push(field);
	return fields;
}
