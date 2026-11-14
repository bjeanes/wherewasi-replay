import { describe, expect, it } from 'vitest';
import { distanceKm } from '../geo.ts';
import { findStale, type Fix } from './stale.ts';

const hour = 60 * 60 * 1000;
const incheon = { latitude: 37.39, longitude: 126.64 };
const brisbaneAirport = { latitude: -27.39, longitude: 153.11 };
const london = { latitude: 51.53, longitude: -0.12 };
const leeds = { latitude: 53.8, longitude: -1.55 };

const fix = (id: number, hours: number, place: { latitude: number; longitude: number }): Fix => ({
	id,
	occurredAt: hours * hour,
	...place
});

describe('distanceKm', () => {
	it('measures great-circle distance', () => {
		expect(distanceKm(london, leeds)).toBeCloseTo(272, -1);
	});
});

describe('findStale', () => {
	it('flags a post tagged with a place we had left', () => {
		const stale = findStale([
			fix(1, 0, incheon),
			fix(2, 1, incheon),
			fix(3, 2, brisbaneAirport),
			fix(4, 3, incheon)
		]);

		expect([...stale]).toEqual([3]);
	});

	it('leaves a travel day alone', () => {
		const stale = findStale([
			fix(1, 0, london),
			fix(2, 1, london),
			fix(3, 3, leeds),
			fix(4, 4, leeds)
		]);

		expect(stale.size).toBe(0);
	});

	it('leaves a flight alone', () => {
		const stale = findStale([
			fix(1, 0, brisbaneAirport),
			fix(2, 1, brisbaneAirport),
			fix(3, 11, incheon),
			fix(4, 12, incheon)
		]);

		expect(stale.size).toBe(0);
	});

	it('needs neighbours on both sides to judge by', () => {
		expect(findStale([fix(1, 0, incheon), fix(2, 1, brisbaneAirport)]).size).toBe(0);
	});

	it('leaves a lopsided travel day alone', () => {
		const edinburgh = { latitude: 55.95, longitude: -3.19 };
		const stale = findStale([
			...[0, 0.5, 1, 1.5, 2].map((hours, i) => fix(i + 1, hours, london)),
			fix(6, 6, edinburgh),
			fix(7, 7, edinburgh)
		]);

		expect(stale.size).toBe(0);
	});

	it('judges a point whose neighbours are hours away on either side', () => {
		const stale = findStale([
			fix(1, 0, incheon),
			fix(2, 9, brisbaneAirport),
			fix(3, 10.5, incheon),
			fix(4, 10.6, incheon)
		]);

		expect([...stale]).toEqual([2]);
	});
});
