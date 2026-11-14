import { distanceKm } from '../geo.ts';

export interface Fix {
	id: number;
	occurredAt: number;
	latitude: number;
	longitude: number;
}

const WINDOW_MS = 12 * 60 * 60 * 1000; // how far either side to look for neighbours
const NEIGHBOURS = 3; // the closest this many on each side
const STALE_KM = 300; // further than this from where everyone else was
const AGREEMENT_KM = 100; // while they were mostly within this of each other

// Phones sometimes tagged a post with wherever they last had a fix, which
// could be hours and countries behind. A point is stale when the closest points
// either side of it in time, from anyone, agree with each other on somewhere
// far away. On a travel day the points before and after disagree, so a burst of
// photos at the morning's place doesn't outvote the evening's.
export function findStale(fixes: Fix[]): Set<number> {
	const sorted = [...fixes].sort((a, b) => a.occurredAt - b.occurredAt);
	const stale = new Set<number>();

	sorted.forEach((fix, index) => {
		const before = sorted
			.slice(Math.max(0, index - NEIGHBOURS), index)
			.filter((other) => fix.occurredAt - other.occurredAt <= WINDOW_MS);
		const after = sorted
			.slice(index + 1, index + 1 + NEIGHBOURS)
			.filter((other) => other.occurredAt - fix.occurredAt <= WINDOW_MS);
		if (before.length === 0 || after.length === 0) return;

		const [earlier, later] = [agreedPlace(before), agreedPlace(after)];
		if (!earlier || !later || distanceKm(earlier, later) > AGREEMENT_KM) return;
		if (distanceKm(fix, earlier) > STALE_KM && distanceKm(fix, later) > STALE_KM) {
			stale.add(fix.id);
		}
	});

	return stale;
}

// Where a set of points mostly were, if they agree.
function agreedPlace(points: Fix[]): { latitude: number; longitude: number } | undefined {
	const centre = {
		latitude: median(points.map((point) => point.latitude)),
		longitude: median(points.map((point) => point.longitude))
	};
	const spread = median(points.map((point) => distanceKm(point, centre)));
	return spread <= AGREEMENT_KM ? centre : undefined;
}

function median(values: number[]): number {
	const sorted = [...values].sort((a, b) => a - b);
	const middle = Math.floor(sorted.length / 2);
	return sorted.length % 2 === 1 ? sorted[middle] : (sorted[middle - 1] + sorted[middle]) / 2;
}
