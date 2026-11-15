import { describe, expect, it } from 'vitest';
import { stays } from './stays.ts';
import type { Day } from './trip.ts';

const day = (number: number, city: string | null, country: string | null = null): Day => ({
	date: `2010-04-${String(number).padStart(2, '0')}`,
	number,
	places: city ? [city] : [],
	city,
	countries: country ? [country] : [],
	country,
	travelledKm: 0,
	flights: 0,
	photos: 1,
	notes: 0
});

const summary = (runs: ReturnType<typeof stays>) =>
	runs.map(({ name, first, last }) => [name, first.number, last.number]);

describe('stays', () => {
	it('merges consecutive days in the same place, and keeps each return visit', () => {
		const days = [
			day(1, 'London', 'United Kingdom'),
			day(2, 'London', 'United Kingdom'),
			day(3, 'Paris', 'France'),
			day(4, 'Nice', 'France'),
			day(5, 'London', 'United Kingdom')
		];

		expect(summary(stays(days, 'city'))).toEqual([
			['London', 1, 2],
			['Paris', 3, 3],
			['Nice', 4, 4],
			['London', 5, 5]
		]);
		expect(summary(stays(days, 'country'))).toEqual([
			['United Kingdom', 1, 2],
			['France', 3, 4],
			['United Kingdom', 5, 5]
		]);
	});

	it('counts a day without a place as part of the stay before it', () => {
		const days = [day(1, null), day(2, 'Paris'), day(3, null), day(4, 'Paris'), day(5, 'Nice')];

		expect(summary(stays(days, 'city'))).toEqual([
			['Paris', 2, 4],
			['Nice', 5, 5]
		]);
	});

	it('keeps apart towns of the same name in different countries', () => {
		const days = [day(1, 'Newport', 'United Kingdom'), day(2, 'Newport', 'United States')];

		expect(stays(days, 'city').map(({ name, country }) => [name, country])).toEqual([
			['Newport', 'United Kingdom'],
			['Newport', 'United States']
		]);
	});

	it('has no stays without any days', () => {
		expect(stays([], 'city')).toEqual([]);
	});
});
