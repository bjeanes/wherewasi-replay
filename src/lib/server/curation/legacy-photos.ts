import type { DatabaseSync } from 'node:sqlite';
import { offsetMs } from '../../explore.ts';
import type { Place } from '../../trip.ts';
import { zoneAt } from '../itinerary.ts';
import { tripData } from '../trip-data.ts';

export interface LegacyPhoto {
	pointId: number;
	takenAt: number;
	timeZone: string;
	// Only where the point's location was kept as a fix, not set aside as too
	// coarse, stale or a spike.
	place: Place | null;
	note: string | null;
	// Who posted it. We shared phones, so it may not be who took it.
	photographer: string | null;
}

export function legacyPhotos(db: DatabaseSync): LegacyPhoto[] {
	const { fixes } = tripData(db);
	const kept = new Set(fixes.map((fix) => `${fix.time} ${fix.latitude} ${fix.longitude}`));

	const rows = db
		.prepare(
			`SELECT legacy_points.id, track_points.occurred_at, latitude, longitude, notes.body, people.name
			 FROM legacy_points
			 JOIN track_points ON track_points.id = legacy_points.track_point_id
			 LEFT JOIN track_point_people ON track_point_people.track_point_id = track_points.id
			 LEFT JOIN people ON people.id = track_point_people.person_id
			 LEFT JOIN notes ON notes.id = legacy_points.note_id
			 WHERE has_photo = 1
			 ORDER BY track_points.occurred_at`
		)
		.all() as {
		id: number;
		occurred_at: number;
		latitude: number;
		longitude: number;
		body: string | null;
		name: string | null;
	}[];

	return rows.map((row) => ({
		pointId: row.id,
		takenAt: row.occurred_at,
		timeZone: zoneAt(fixes, row.occurred_at),
		place: kept.has(`${row.occurred_at} ${row.latitude} ${row.longitude}`)
			? { latitude: row.latitude, longitude: row.longitude }
			: null,
		note: row.body,
		photographer: row.name
	}));
}

export function describe(photo: LegacyPhoto): string {
	const by = photo.photographer ? ` by ${photo.photographer}` : '';
	const source = `Posted${by} to wherewasi, the app we used to log the trip.`;
	return photo.note ? `${photo.note}\n\n${source}` : source;
}

// Since the photos lost their EXIF when they were uploaded to the old app,
// Immich can only read their time and location from a sidecar.
export function sidecar(photo: LegacyPhoto): string {
	const fields = [
		`<exif:DateTimeOriginal>${localTime(photo.takenAt, photo.timeZone)}</exif:DateTimeOriginal>`,
		...(photo.place
			? [
					`<exif:GPSLatitude>${coordinate(photo.place.latitude, 'N', 'S')}</exif:GPSLatitude>`,
					`<exif:GPSLongitude>${coordinate(photo.place.longitude, 'E', 'W')}</exif:GPSLongitude>`
				]
			: []),
		`<dc:description><rdf:Alt><rdf:li xml:lang="x-default">${escape(describe(photo))}</rdf:li></rdf:Alt></dc:description>`
	];
	return `<?xpacket begin="" id="W5M0MpCehiHzreSzNTczkc9d"?>
<x:xmpmeta xmlns:x="adobe:ns:meta/">
 <rdf:RDF xmlns:rdf="http://www.w3.org/1999/02/22-rdf-syntax-ns#">
  <rdf:Description rdf:about=""
    xmlns:exif="http://ns.adobe.com/exif/1.0/"
    xmlns:dc="http://purl.org/dc/elements/1.1/">
${fields.map((field) => `   ${field}`).join('\n')}
  </rdf:Description>
 </rdf:RDF>
</x:xmpmeta>
<?xpacket end="w"?>
`;
}

export function localTime(time: number, timeZone: string): string {
	const offset = offsetMs(timeZone, time);
	const local = new Date(time + offset).toISOString().slice(0, 19);
	const minutes = Math.abs(offset) / 60_000;
	const pad = (n: number) => String(Math.floor(n)).padStart(2, '0');
	return `${local}${offset < 0 ? '-' : '+'}${pad(minutes / 60)}:${pad(minutes % 60)}`;
}

// XMP writes coordinates as degrees and decimal minutes, e.g. 48,51.5N.
function coordinate(value: number, positive: string, negative: string): string {
	const degrees = Math.floor(Math.abs(value));
	const minutes = (Math.abs(value) - degrees) * 60;
	return `${degrees},${minutes.toFixed(6)}${value < 0 ? negative : positive}`;
}

function escape(text: string): string {
	return text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
}
