import { readFileSync } from 'node:fs';

export interface Trip {
	name: string;
	start: Date;
	end: Date;
	legacy: {
		// The old app's user IDs, mapped to each person's full name.
		users: Map<number, string>;
		excludePointIds: number[];
	};
}

export function loadTrip(path: string): Trip {
	const json = JSON.parse(readFileSync(path, 'utf8'));
	const trip: Trip = {
		name: json.name,
		start: new Date(json.start),
		end: new Date(json.end),
		legacy: {
			users: new Map(
				Object.entries(json.legacy?.users ?? {}).map(([id, name]) => [Number(id), name as string])
			),
			excludePointIds: json.legacy?.excludePointIds ?? []
		}
	};

	if (typeof trip.name !== 'string') throw new Error(`${path}: name is required`);
	if (isNaN(trip.start.valueOf()) || isNaN(trip.end.valueOf())) {
		throw new Error(`${path}: start and end must be ISO 8601 timestamps`);
	}
	if (!trip.legacy.excludePointIds.every(Number.isInteger)) {
		throw new Error(`${path}: legacy.excludePointIds must be a list of point IDs`);
	}
	for (const [id, name] of trip.legacy.users) {
		if (!Number.isInteger(id) || typeof name !== 'string') {
			throw new Error(`${path}: legacy.users must map user IDs to names`);
		}
	}

	return trip;
}
