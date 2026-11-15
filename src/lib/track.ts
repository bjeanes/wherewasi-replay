import { distanceKm, type LatLng } from './geo.ts';
import type { Fix } from './trip.ts';

const HOUR_MS = 60 * 60 * 1000;
const MAX_GROUND_KMH = 200; // faster than this between fixes means a flight or noise
const MAX_LINE_KMH = 20; // faster than this, a line wouldn't follow the way we went
const DETOUR_KM = 1; // a point this much out of the way, there and back, isn't joined
const MIN_HOURS = 5 / 60; // fixes minutes apart are judged as if five minutes apart
const JOIN_GAP_MS = 1 * HOUR_MS; // further apart than this, don't draw a line
const LEG_GAP_MS = 6 * HOUR_MS; // further apart than this, a new leg of the trip starts
const OWN_FIX_MS = 6 * HOUR_MS; // how close in time someone's own fix must be to place them
const APART_KM = 30; // people closer together than this share a pin
const NEAR_MS = 2 * HOUR_MS; // either side of the moment, for framing the map
const DAY_MS = 12 * HOUR_MS; // and the wider window whose box pulls the frame out
const DAY_PULL = 1 / 3; // by this share of the way
const MAX_SPIKE_RUN = 3; // fixes in a row that can be dropped as one detour
const SPIKE_KM = 50; // how much further each makes the journey, there and back

export type Position = [longitude: number, latitude: number];
export type Box = [Position, Position];

// Whether we could have got from one fix to the next on the ground in time.
export function plausible(a: Fix, b: Fix, maxGapMs: number, maxKmh = MAX_GROUND_KMH): boolean {
	const ms = Math.abs(b.time - a.time);
	if (ms > maxGapMs) return false;
	return distanceKm(a, b) / Math.max(ms / HOUR_MS, MIN_HOURS) <= maxKmh;
}

// Drops short runs of fixes that are an impossible detour from the fixes either
// side when those make sense together, such as my Latitude fixes jumping about
// on a moving train, which were probably from cell towers. The same stale fix
// was sometimes reported a few times before the phone caught up.
//
// Each person's fixes, and the photos, are checked as their own stream, so
// that someone who split from the group isn't mistaken for noise. A photo is
// then checked against the fixes either side of it too, since its own stream
// can be too sparse to show it up, but only where both are the same person's.
export function withoutSpikes<T extends Fix>(fixes: T[]): T[] {
	const streams = new Map<number | null, T[]>();
	for (const fix of fixes) streams.set(fix.personId, [...(streams.get(fix.personId) ?? []), fix]);

	const dropped = new Set<T>();
	for (const stream of streams.values()) dropSpikes(stream, dropped);
	dropSpikes(
		fixes.filter((fix) => !dropped.has(fix)),
		dropped,
		(fix) => fix.personId === null,
		(before, after) => before.personId !== null && before.personId === after.personId
	);
	return fixes.filter((fix) => !dropped.has(fix));
}

function dropSpikes<T extends Fix>(
	stream: T[],
	dropped: Set<T>,
	eligible: (fix: T) => boolean = () => true,
	comparable: (before: T, after: T) => boolean = () => true
) {
	let before = stream[0];
	for (let start = 1; start < stream.length - 1; start++) {
		let spike = false;
		for (let length = 1; length <= MAX_SPIKE_RUN && start + length < stream.length; length++) {
			const run = stream.slice(start, start + length);
			if (!run.every(eligible)) break;
			const after = stream[start + length];
			const first = run[0];
			const last = run[run.length - 1];
			const direct = distanceKm(before, after);
			// Out of the way and back again, with at least one leg too fast to
			// have happened. One leg on its own can look possible, such as from
			// a photo wrongly in London to the Lake District hours later.
			if (
				comparable(before, after) &&
				plausible(before, after, LEG_GAP_MS) &&
				(!plausible(before, first, LEG_GAP_MS) || !plausible(last, after, LEG_GAP_MS)) &&
				run.every((fix) => distanceKm(before, fix) + distanceKm(fix, after) - direct > SPIKE_KM)
			) {
				for (const fix of run) dropped.add(fix);
				start += length - 1;
				spike = true;
				break;
			}
		}
		if (!spike) before = stream[start];
	}
}

// The run of fixes around an index that could have been travelled between on
// the ground. Flights and long gaps separate legs.
function legAround(fixes: Fix[], index: number): Fix[] {
	let start = index;
	while (start > 0 && plausible(fixes[start - 1], fixes[start], LEG_GAP_MS)) start--;
	let end = index;
	while (end < fixes.length - 1 && plausible(fixes[end], fixes[end + 1], LEG_GAP_MS)) end++;
	return fixes.slice(start, end + 1);
}

function nearestFixIndex(fixes: Fix[], time: number): number {
	let best = 0;
	for (let index = 1; index < fixes.length; index++) {
		if (Math.abs(fixes[index].time - time) < Math.abs(fixes[best].time - time)) best = index;
	}
	return best;
}

// Where the group was at a time, from the fixes either side. Between fixes that
// can't be joined on the ground, such as either side of a flight, it snaps to
// the nearer one.
export function groupPositionAt(fixes: Fix[], time: number): Position | undefined {
	if (fixes.length === 0) return undefined;
	const after = firstAtOrAfter(fixes, time);
	if (after === fixes.length) return positionOf(fixes[fixes.length - 1]);
	if (after === 0) return positionOf(fixes[0]);

	const a = fixes[after - 1];
	const b = fixes[after];
	if (!plausible(a, b, LEG_GAP_MS)) return positionOf(time - a.time < b.time - time ? a : b);
	const share = b.time === a.time ? 0 : (time - a.time) / (b.time - a.time);
	return [
		a.longitude + (b.longitude - a.longitude) * share,
		a.latitude + (b.latitude - a.latitude) * share
	];
}

function firstAtOrAfter(fixes: Fix[], time: number): number {
	let low = 0;
	let high = fixes.length;
	while (low < high) {
		const middle = (low + high) >> 1;
		if (fixes[middle].time < time) low = middle + 1;
		else high = middle;
	}
	return low;
}

// Where someone was, from their own fixes alone, when one is close enough in
// time to tell. Mixing in other people's fixes would drag them towards
// whoever had split off from them.
export function ownPositionAt(own: Fix[], time: number): Position | undefined {
	return Math.min(...gapsAround(own, time)) <= OWN_FIX_MS ? groupPositionAt(own, time) : undefined;
}

// How long before and after the moment someone's fixes either side were, with
// no fix on one side counting as never.
function gapsAround(own: Fix[], time: number): [number, number] {
	const after = firstAtOrAfter(own, time);
	return [
		after > 0 ? time - own[after - 1].time : Infinity,
		after < own.length ? own[after].time - time : Infinity
	];
}

// How closely someone's fixes pin down where they were at the moment.
function looseness(own: Fix[], time: number): number {
	const gaps = gapsAround(own, time);
	return Math.min(...gaps) === 0 ? 0 : Math.max(...gaps);
}

// Each person's fixes, together with the photos they're in where we know
// where those were taken. A photo is placed by its own GPS or, failing that,
// by whoever in it has a fix of their own closest in time. That puts people
// without a phone of their own, or with one that went quiet, where the
// photos show them. Someone's own fixes take precedence, so that a face
// recognised wrongly can't drag them across the map.
export function sightings(
	fixes: Fix[],
	photos: { takenAt: number; place: LatLng | null; pictured: number[] }[]
): Map<number, Fix[]> {
	const own = new Map<number, Fix[]>();
	for (const fix of fixes) {
		if (fix.personId === null) continue;
		if (!own.has(fix.personId)) own.set(fix.personId, []);
		own.get(fix.personId)!.push(fix);
	}

	const byPerson = new Map([...own].map(([id, list]) => [id, [...list]]));
	for (const photo of photos) {
		let place: LatLng | undefined = photo.place ?? undefined;
		if (!place) {
			const closest = photo.pictured
				.map((id) => ({ id, gap: nearestGap(own.get(id) ?? [], photo.takenAt) }))
				.sort((a, b) => a.gap - b.gap)[0];
			const position = closest && ownPositionAt(own.get(closest.id) ?? [], photo.takenAt);
			if (position) place = toLatLng(position);
		}
		if (!place) continue;
		for (const id of photo.pictured) {
			if (ownPositionAt(own.get(id) ?? [], photo.takenAt)) continue;
			if (!byPerson.has(id)) byPerson.set(id, []);
			byPerson.get(id)!.push({ time: photo.takenAt, ...place, personId: id });
		}
	}
	for (const list of byPerson.values()) list.sort((a, b) => a.time - b.time);
	return byPerson;
}

function nearestGap(fixes: Fix[], time: number): number {
	const after = firstAtOrAfter(fixes, time);
	return Math.min(
		Infinity,
		...[fixes[after - 1], fixes[after]]
			.filter((fix) => fix !== undefined)
			.map((fix) => Math.abs(fix.time - time))
	);
}

// Where everyone was at a time, in groups close enough to share a pin. A
// traveller nothing places is assumed to be with the other travellers, or
// where the whole party's track puts them when none can be placed. If the
// other travellers are apart, there's no telling which of them they were
// with, so they're left somewhere. Others, such as a friend in a photo,
// don't count, since they may only have been with us for lunch.
export function whereEveryoneWas(
	sighted: Map<number, Fix[]>,
	travellers: number[],
	time: number,
	party: Position | undefined
): { groups: { keys: number[]; position: Position }[]; somewhere: number[] } {
	const placed = [...sighted].flatMap(([key, fixes]) => {
		const position = ownPositionAt(fixes, time);
		return position ? [{ key, position, gap: looseness(fixes, time) }] : [];
	});
	const missing = travellers.filter((id) => !placed.some(({ key }) => key === id));
	const travelling = together(placed).filter(({ keys }) =>
		keys.some((key) => travellers.includes(key))
	);
	const assumed =
		travelling.length === 1 ? travelling[0].position : travelling.length === 0 ? party : undefined;
	if (!assumed) return { groups: together(placed), somewhere: missing };
	return {
		groups: together([
			...placed,
			...missing.map((key) => ({ key, position: assumed, gap: Infinity }))
		]),
		somewhere: []
	};
}

// Groups people whose positions are close enough to share a pin. Someone only
// joins a group if they're close to everyone in it, so that a chain of people
// doesn't stretch one pin across a region. The pin sits with whoever's fixes
// most closely surround the moment. The others' positions are often guessed
// between fixes far apart, cutting corners the group went around.
export function together<K>(
	people: { key: K; position: Position; gap?: number }[]
): { keys: K[]; position: Position }[] {
	const groups: { keys: K[]; positions: Position[]; position: Position; gap: number }[] = [];
	for (const { key, position, gap = 0 } of people) {
		const near = groups.find((group) =>
			group.positions.every(
				(member) => distanceKm(toLatLng(member), toLatLng(position)) <= APART_KM
			)
		);
		if (!near) {
			groups.push({ keys: [key], positions: [position], position, gap });
			continue;
		}
		near.keys.push(key);
		near.positions.push(position);
		if (gap < near.gap) Object.assign(near, { position, gap });
	}
	return groups.map(({ keys, position }) => ({ keys, position }));
}

// Runs of fixes close in time and at around walking pace, to draw as lines.
// Between fixes this sparse, a line for a faster journey would cut straight
// across the map instead of following the route. A fix that's a detour from
// its neighbours, there and back, is left as a dot, since that's how jittery
// fixes look in a city.
export function segments(fixes: Fix[]): Position[][] {
	const runs: Position[][] = [];
	let run: Position[] = [];
	const finish = () => {
		if (run.length > 1) runs.push(run);
		run = [];
	};
	fixes.forEach((fix, index) => {
		if (detour(fixes[index - 1], fix, fixes[index + 1])) {
			finish();
			return;
		}
		const previous = run.length ? fixes[index - 1] : undefined;
		if (previous && !plausible(previous, fix, JOIN_GAP_MS, MAX_LINE_KMH)) finish();
		run.push(positionOf(fix));
	});
	finish();
	return runs;
}

export function detour(before: Fix | undefined, fix: Fix, after: Fix | undefined): boolean {
	if (!before || !after) return false;
	const direct = distanceKm(before, after);
	return distanceKm(before, fix) + distanceKm(fix, after) > 2 * direct + DETOUR_KM;
}

// The box around every fix within a window either side of the moment.
export function boundsAround(fixes: Fix[], time: number, windowMs: number): Box | undefined {
	const near = fixes.filter((fix) => Math.abs(fix.time - time) <= windowMs);
	if (near.length === 0) return undefined;
	const longitudes = near.map((fix) => fix.longitude);
	const latitudes = near.map((fix) => fix.latitude);
	return [
		[Math.min(...longitudes), Math.min(...latitudes)],
		[Math.max(...longitudes), Math.max(...latitudes)]
	];
}

// What to frame on the map: the fixes close to the moment, pulled part of the
// way out towards the box around the rest of the day. A day spent in one place stays
// zoomed in, and a travel day zooms out to show the route. Both stop at the
// ends of the current leg, so a flight doesn't pull in the other end of it.
export function framingBox(fixes: Fix[], time: number): Box | undefined {
	if (fixes.length === 0) return undefined;
	const nearest = nearestFixIndex(fixes, time);
	const leg = legAround(fixes, nearest);
	// Overnight there may be nothing close in time, so the nearest fix stands in.
	const near = boundsAround(leg, time, NEAR_MS) ?? [
		positionOf(fixes[nearest]),
		positionOf(fixes[nearest])
	];
	const day = boundsAround(leg, time, DAY_MS);
	if (!day) return near;

	const [lng, lat] = [(near[0][0] + near[1][0]) / 2, (near[0][1] + near[1][1]) / 2];
	const pulled = ([x, y]: Position): Position => [
		lng + (x - lng) * DAY_PULL,
		lat + (y - lat) * DAY_PULL
	];
	const [dayMin, dayMax] = [pulled(day[0]), pulled(day[1])];
	return [
		[Math.min(near[0][0], dayMin[0]), Math.min(near[0][1], dayMin[1])],
		[Math.max(near[1][0], dayMax[0]), Math.max(near[1][1], dayMax[1])]
	];
}

function positionOf(fix: Fix): Position {
	return [fix.longitude, fix.latitude];
}

function toLatLng([longitude, latitude]: Position) {
	return { longitude, latitude };
}
