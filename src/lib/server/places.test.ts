import { describe, expect, it } from 'vitest';
import { nameOf, parsePlaces, Towns } from './places.ts';

// Rows in GeoNames' format, trimmed to the columns that are read.
const row = (name: string, latitude: number, longitude: number, code: string, population: number) =>
	[1, name, name, '', latitude, longitude, 'P', code, 'GB', '', '', '', '', '', population].join(
		'\t'
	);

const towns = new Towns(
	parsePlaces(
		[
			row('London', 51.5085, -0.1257, 'PPLC', 8961989),
			row('Brockley', 51.4647, -0.0373, 'PPLX', 20000),
			row('Lewisham', 51.4545, -0.0158, 'PPL', 275885),
			row('Ambleside', 54.4329, -2.9614, 'PPL', 2529),
			row('Kendal', 54.3261, -2.7456, 'PPL', 29147)
		].join('\n')
	)
);

describe('nameOf', () => {
	it('names the city rather than its suburbs', () => {
		expect(nameOf(towns, { latitude: 51.466, longitude: -0.04 })?.name).toBe('London');
	});

	it('names a village in its own centre rather than the town nearby', () => {
		expect(nameOf(towns, { latitude: 54.43, longitude: -2.96 })?.name).toBe('Ambleside');
	});

	it('names nothing far from anywhere', () => {
		expect(nameOf(towns, { latitude: 0, longitude: 0 })).toBeUndefined();
	});
});
