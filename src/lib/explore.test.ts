import { describe, expect, it } from 'vitest';
import { colourOf, currentIndex, nearestIndex, type Item } from './explore.ts';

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
