import { describe, expect, it } from 'vitest';
import { colourOf, nearestIndex } from './explore.ts';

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
