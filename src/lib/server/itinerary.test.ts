import { describe, expect, it } from 'vitest';
import type { Fix } from '../trip.ts';
import { itinerary } from './itinerary.ts';

const LONDON = { latitude: 51.5, longitude: -0.12 };
const PARIS = { latitude: 48.85, longitude: 2.35 };
const ROME = { latitude: 41.9, longitude: 12.5 };
const BRISBANE = { latitude: -27.47, longitude: 153.02 };

const at = (iso: string) => Date.parse(iso);
const fix = (iso: string, place: typeof LONDON, personId: number | null = null): Fix => ({
	time: at(iso),
	...place,
	personId
});

describe('itinerary', () => {
	it('dates each event in the time zone where we were', () => {
		const fixes = [fix('2010-04-06T12:00Z', LONDON), fix('2010-04-21T12:00Z', ROME)];

		const { local } = itinerary(fixes, [
			{ time: at('2010-04-06T23:30Z'), kind: 'photo' }, // 00:30 the next day in London
			{ time: at('2010-04-21T21:30Z'), kind: 'note' } // 23:30 in Rome
		]);

		expect(local).toEqual([
			{ timeZone: 'Europe/London', date: '2010-04-07' },
			{ timeZone: 'Europe/Rome', date: '2010-04-21' }
		]);
	});

	it("doesn't go back a day when moving into an earlier time zone after midnight", () => {
		const fixes = [fix('2010-04-06T22:00Z', PARIS), fix('2010-04-06T22:40Z', LONDON)];

		const { local, days } = itinerary(fixes, [
			{ time: at('2010-04-06T22:10Z'), kind: 'photo' }, // 00:10 on the 7th in Paris
			{ time: at('2010-04-06T22:50Z'), kind: 'photo' } // 23:50 on the 6th in London
		]);

		expect(local.map(({ date }) => date)).toEqual(['2010-04-07', '2010-04-07']);
		expect(days.map(({ date }) => date)).toEqual(['2010-04-07']);
	});

	it('summarises each day, numbered from the first', () => {
		const fixes = [
			fix('2010-03-20T06:00Z', BRISBANE),
			fix('2010-03-21T08:00Z', LONDON),
			fix('2010-03-21T10:00Z', LONDON, 1),
			fix('2010-03-23T09:00Z', LONDON),
			fix('2010-03-23T15:00Z', PARIS)
		];

		const { days } = itinerary(fixes, [
			{ time: at('2010-03-20T06:00Z'), kind: 'note' },
			{ time: at('2010-03-23T09:00Z'), kind: 'photo', city: 'London', country: 'United Kingdom' },
			{ time: at('2010-03-23T15:00Z'), kind: 'photo', city: 'Paris', country: 'France' },
			{ time: at('2010-03-23T16:00Z'), kind: 'photo', city: 'Paris', country: 'France' },
			{ time: at('2010-03-23T17:00Z'), kind: 'photo', city: null, country: null }
		]);

		expect(days).toEqual([
			{
				date: '2010-03-20',
				number: 1,
				places: [],
				countries: [],
				travelledKm: 0,
				flights: 0,
				photos: 0,
				notes: 1
			},
			{
				date: '2010-03-21',
				number: 2,
				places: [],
				countries: [],
				travelledKm: expect.closeTo(16_500, -3),
				flights: 1,
				photos: 0,
				notes: 0
			},
			{
				date: '2010-03-23',
				number: 4,
				places: ['London', 'Paris'],
				countries: ['United Kingdom', 'France'],
				travelledKm: expect.closeTo(343, 0),
				flights: 0,
				photos: 4,
				notes: 0
			}
		]);
	});

	it('keeps places we stopped at, and where the day began and ended', () => {
		const photo = (minutes: number, city: string) => ({
			time: at('2010-03-23T10:00Z') + minutes * 60_000,
			kind: 'photo' as const,
			city
		});
		const { days } = itinerary(
			[fix('2010-03-23T10:00Z', LONDON)],
			[
				photo(0, 'London'),
				photo(60, 'Peterborough'),
				...[120, 121, 122].map((minutes) => photo(minutes, 'Leeds')),
				photo(180, 'Preston'),
				photo(240, 'London')
			]
		);
		expect(days[0].places).toEqual(['London', 'Leeds', 'London']);
	});

	it('falls back to UTC without any fixes', () => {
		const { local, days } = itinerary([], [{ time: at('2010-04-06T23:30Z'), kind: 'photo' }]);

		expect(local).toEqual([{ timeZone: 'UTC', date: '2010-04-06' }]);
		expect(days.map(({ number }) => number)).toEqual([1]);
	});

	it('only counts days from the first photo or note to the last', () => {
		const fixes = [
			fix('2010-03-18T12:00Z', LONDON),
			fix('2010-03-20T12:00Z', LONDON),
			fix('2010-03-21T12:00Z', LONDON),
			fix('2010-03-25T12:00Z', LONDON)
		];

		const { days } = itinerary(fixes, [
			{ time: at('2010-03-20T12:00Z'), kind: 'note' },
			{ time: at('2010-03-22T12:00Z'), kind: 'note' }
		]);

		expect(days.map(({ date, number }) => [date, number])).toEqual([
			['2010-03-20', 1],
			['2010-03-21', 2],
			['2010-03-22', 3]
		]);
	});

	it('leaves out a fix that is a detour there and back', () => {
		const fixes = [
			fix('2010-04-07T09:00Z', PARIS),
			fix('2010-04-07T10:00Z', ROME, 2),
			fix('2010-04-07T11:00Z', PARIS),
			fix('2010-04-08T11:00Z', PARIS)
		];

		const { days } = itinerary(fixes, [
			{ time: at('2010-04-07T09:00Z'), kind: 'note' },
			{ time: at('2010-04-08T11:00Z'), kind: 'note' }
		]);

		expect(days.map(({ travelledKm, flights }) => ({ travelledKm, flights }))).toEqual([
			{ travelledKm: 0, flights: 0 },
			{ travelledKm: 0, flights: 0 }
		]);
	});
});
