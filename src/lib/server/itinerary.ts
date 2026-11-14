import tzLookup from 'tz-lookup';
import { distanceKm } from '../geo.ts';
import { detour, groupPositionAt, plausible } from '../track.ts';
import type { Day, Fix } from '../trip.ts';

const HOUR_MS = 60 * 60 * 1000;
// Since a fast train looks as quick as a short flight between fixes this
// sparse, only a long hop counts as one.
const FLIGHT_KM = 1000;
const FLIGHT_GAP_MS = 36 * HOUR_MS; // allowing for layovers
// Passing through a town, such as on a train, yields a photo or two there.
// Somewhere we stopped yields more, both outright and as a share of the day.
const MIN_ITEMS_AT_A_PLACE = 3;
const MIN_SHARE_AT_A_PLACE = 0.1;

export interface Event {
	time: number;
	kind: 'photo' | 'note';
	city?: string | null;
	country?: string | null;
}

export interface Local {
	timeZone: string;
	date: string; // YYYY-MM-DD
}

// The local date only ever moves forward, so that a day isn't split in two when
// we cross into an earlier time zone just after midnight.
export function itinerary(fixes: Fix[], events: Event[]): { days: Day[]; local: Local[] } {
	const moments = [
		...events.map((event, index) => ({ kind: 'event' as const, time: event.time, index })),
		...fixes.map((fix, index) => ({ kind: 'fix' as const, time: fix.time, index }))
	].sort((a, b) => a.time - b.time);

	const local: Local[] = new Array(events.length);
	const dateOfFix: string[] = new Array(fixes.length);
	let latest = '';
	for (const moment of moments) {
		const timeZone = zoneAt(fixes, moment.time);
		const date = localDate(moment.time, timeZone);
		if (date > latest) latest = date;
		if (moment.kind === 'event') local[moment.index] = { timeZone, date: latest };
		else dateOfFix[moment.index] = latest;
	}

	const days = new Map<string, Day>();
	const dayOf = (date: string) => {
		let day = days.get(date);
		if (!day) {
			day = {
				date,
				number: 0,
				places: [],
				countries: [],
				travelledKm: 0,
				flights: 0,
				photos: 0,
				notes: 0
			};
			days.set(date, day);
		}
		return day;
	};

	const visits = new Map<string, { counts: Map<string, number>; last: string }>();
	for (const moment of moments) {
		if (moment.kind !== 'event') continue;
		const event = events[moment.index];
		const day = dayOf(local[moment.index].date);
		if (event.kind === 'photo') day.photos++;
		else day.notes++;
		if (event.city) {
			const visit = visits.get(day.date) ?? { counts: new Map(), last: event.city };
			visit.counts.set(event.city, (visit.counts.get(event.city) ?? 0) + 1);
			visit.last = event.city;
			visits.set(day.date, visit);
		}
		if (event.country && !day.countries.includes(event.country)) day.countries.push(event.country);
	}
	// Each day's places, in the order we got to them, keeping where the day began
	// and ended even if we didn't stop long.
	for (const [date, { counts, last }] of visits) {
		const places = [...counts.keys()];
		const total = [...counts.values()].reduce((sum, count) => sum + count, 0);
		const enough = Math.max(MIN_ITEMS_AT_A_PLACE, total * MIN_SHARE_AT_A_PLACE);
		const kept = places.filter((place, index) => index === 0 || counts.get(place)! >= enough);
		dayOf(date).places = kept.at(-1) === last ? kept : [...kept, last];
	}

	// Fixes that are a detour from both neighbours are dropped first. That
	// includes jitter in a city, and someone off on their own between two of
	// the group's fixes.
	const track = fixes
		.map((fix, index) => ({ fix, date: dateOfFix[index] }))
		.filter(({ fix }, index) => !detour(fixes[index - 1], fix, fixes[index + 1]));
	const endOfDay = new Map<string, Fix>();
	track.forEach(({ fix, date }, index) => {
		endOfDay.set(date, fix);
		const before = track[index - 1]?.fix;
		if (
			before &&
			!plausible(before, fix, Infinity) &&
			fix.time - before.time <= FLIGHT_GAP_MS &&
			distanceKm(before, fix) >= FLIGHT_KM
		) {
			dayOf(date).flights++;
		}
	});
	// Summing every hop undercounts badly when fixes are hours apart.
	let previousEnd: Fix | undefined;
	for (const [date, end] of [...endOfDay].sort(([a], [b]) => a.localeCompare(b))) {
		dayOf(date).travelledKm = previousEnd ? distanceKm(previousEnd, end) : 0;
		previousEnd = end;
	}

	// Fixes from before the first photo or note, or after the last, are outside
	// the trip as far as the days go.
	const eventDates = local.map(({ date }) => date).sort();
	const sorted = [...days.values()]
		.filter(({ date }) => date >= eventDates[0] && date <= eventDates.at(-1)!)
		.sort((a, b) => a.date.localeCompare(b.date));
	if (sorted.length === 0) return { days: sorted, local };
	const first = Date.parse(sorted[0].date);
	for (const day of sorted) {
		day.number = Math.round((Date.parse(day.date) - first) / 86_400_000) + 1;
	}
	return { days: sorted, local };
}

export function zoneAt(fixes: Fix[], time: number): string {
	const position = groupPositionAt(fixes, time);
	return position ? tzLookup(position[1], position[0]) : 'UTC';
}

const dateFormats = new Map<string, Intl.DateTimeFormat>();
function localDate(time: number, timeZone: string): string {
	let format = dateFormats.get(timeZone);
	if (!format) {
		// Canadian English writes dates as YYYY-MM-DD.
		format = new Intl.DateTimeFormat('en-CA', {
			timeZone,
			year: 'numeric',
			month: '2-digit',
			day: '2-digit'
		});
		dateFormats.set(timeZone, format);
	}
	return format.format(time);
}
