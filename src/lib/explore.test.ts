import { describe, expect, it } from 'vitest';
import { nearestIndex } from './explore.ts';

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
