import { describe, expect, it } from 'vitest';
import {
	colourOf,
	currentIndex,
	itemsOf,
	keyOf,
	localMidnight,
	nearestIndex,
	offsetMs,
	type Item
} from './explore.ts';
import type { Note, Photo } from './trip.ts';

describe('nearestIndex', () => {
	const items = [10, 20, 40].map((time) => ({ time }));

	it.each([
		[0, 0],
		[14, 0],
		[16, 1],
		[29, 1],
		[31, 2],
		[100, 2]
	])('finds the item nearest %d', (time, index) => {
		expect(nearestIndex(items, time)).toBe(index);
	});
});

describe('colourOf', () => {
	it('gives travellers the same colours whoever else is pictured', () => {
		const bo = { id: 1, name: 'Bo', hasFace: true, traveller: true };
		const remy = { id: 3, name: 'Remy', hasFace: true, traveller: true };
		const pat = { id: 2, name: 'Pat', hasFace: true, traveller: false };

		expect(colourOf([bo, pat, remy], remy.id)).toBe(colourOf([bo, remy], remy.id));
		expect(colourOf([bo, pat, remy], pat.id)).toBe('#666');
	});
});

describe('currentIndex', () => {
	const photo = (id: string, time: number): Item =>
		({ kind: 'photo', time, photo: { id } }) as Item;
	const items = [photo('a', 10), photo('b', 20), photo('c', 20), photo('d', 30)];

	it('takes the picked item among items sharing a time', () => {
		expect(currentIndex(items, { time: 20, item: 'photo:c' })).toBe(2);
	});

	it('falls back to the nearest when nothing was picked', () => {
		expect(currentIndex(items, { time: 20 })).toBe(1);
	});
});

describe('itemsOf', () => {
	it("leaves out a note shown as a photo's caption", () => {
		const note = (id: number, occurredAt: number) => ({ id, occurredAt }) as Note;
		const caption = note(1, 10);
		const photos = [{ id: 'a', takenAt: 10, caption } as Photo];

		expect(itemsOf(photos, [caption, note(2, 20)]).map(keyOf)).toEqual(['photo:a', 'note:2']);
	});
});

describe('offsetMs', () => {
	it('is how far ahead of UTC the clocks were, through daylight saving', () => {
		const HOUR_MS = 60 * 60 * 1000;
		expect(offsetMs('Europe/Paris', Date.parse('2010-03-27T12:00Z'))).toBe(HOUR_MS);
		expect(offsetMs('Europe/Paris', Date.parse('2010-03-29T12:00Z'))).toBe(2 * HOUR_MS);
		expect(offsetMs('Australia/Brisbane', Date.parse('2010-03-20T12:00Z'))).toBe(10 * HOUR_MS);
		expect(offsetMs('UTC', Date.parse('2010-03-20T12:34:56Z'))).toBe(0);
	});
});

describe('localMidnight', () => {
	it('is when the date began where we were, on the days the clocks changed too', () => {
		expect(localMidnight('2010-03-28', 'Europe/Paris')).toBe(Date.parse('2010-03-27T23:00Z'));
		expect(localMidnight('2010-03-29', 'Europe/Paris')).toBe(Date.parse('2010-03-28T22:00Z'));
		expect(localMidnight('2010-10-31', 'Europe/Paris')).toBe(Date.parse('2010-10-30T22:00Z'));
		expect(localMidnight('2010-03-20', 'Australia/Brisbane')).toBe(Date.parse('2010-03-19T14:00Z'));
	});
});
