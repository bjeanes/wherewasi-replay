import { HttpError } from '@oazapfts/runtime';
import { describe, expect, it } from 'vitest';
import { withRetries } from './client.ts';

describe('withRetries', () => {
	it('retries a failing call until it succeeds', async () => {
		let calls = 0;
		const result = await withRetries(
			async () => {
				if (++calls < 3) throw new TypeError('terminated');
				return 'page';
			},
			{ delayMs: 0 }
		);

		expect(result).toBe('page');
		expect(calls).toBe(3);
	});

	it('gives up after the last attempt', async () => {
		let calls = 0;
		const failing = withRetries(
			async () => {
				calls++;
				throw new TypeError('terminated');
			},
			{ attempts: 2, delayMs: 0 }
		);

		await expect(failing).rejects.toThrow('terminated');
		expect(calls).toBe(2);
	});

	it('does not retry an error from Immich itself', async () => {
		let calls = 0;
		const failing = withRetries(
			async () => {
				calls++;
				throw new HttpError(404, 'Not found', new Headers());
			},
			{ delayMs: 0 }
		);

		await expect(failing).rejects.toBeInstanceOf(HttpError);
		expect(calls).toBe(1);
	});
});
