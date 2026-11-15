import type { Day } from './trip.ts';

// A run of days spent mostly in one place.
export interface Stay {
	name: string;
	country: string | null;
	first: Day;
	last: Day;
}

// A day without a place of its own, such as one with only track points, is
// counted as part of the stay before it. So are days missing from the list,
// since nothing happened on them.
export function stays(days: Day[], by: 'city' | 'country'): Stay[] {
	const runs: Stay[] = [];
	for (const day of days) {
		const name = day[by];
		const current = runs.at(-1);
		if (current && (name === null || (name === current.name && day.country === current.country))) {
			current.last = day;
		} else if (name !== null) {
			runs.push({ name, country: day.country, first: day, last: day });
		}
	}
	return runs;
}
