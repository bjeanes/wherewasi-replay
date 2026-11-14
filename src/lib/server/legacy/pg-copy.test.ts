import { describe, expect, it } from 'vitest';
import { readCopyBlock } from './pg-copy.ts';

const dump = [
	'SET client_encoding = UTF8;',
	'COPY "public"."points" ("id", "message", "picture") FROM stdin;',
	'1\tSo long Brisbane\t\\N',
	'2\tTab\\there, newline\\nthere, backslash \\\\ and \\x41\\101\tpicture.jpeg',
	'\\.',
	'COPY "public"."users" ("id") FROM stdin;',
	'7',
	'\\.'
].join('\n');

describe('readCopyBlock', () => {
	it('reads the named table into rows keyed by column', () => {
		expect(readCopyBlock(dump, 'points')).toEqual([
			{ id: '1', message: 'So long Brisbane', picture: null },
			{
				id: '2',
				message: 'Tab\there, newline\nthere, backslash \\ and AA',
				picture: 'picture.jpeg'
			}
		]);
		expect(readCopyBlock(dump, 'users')).toEqual([{ id: '7' }]);
	});

	it('rejects a missing table', () => {
		expect(() => readCopyBlock(dump, 'tweets')).toThrow('No COPY block for table tweets');
	});

	it('rejects a row with the wrong number of fields', () => {
		const broken = dump.replace('1\tSo long Brisbane\t\\N', '1\tSo long Brisbane');
		expect(() => readCopyBlock(broken, 'points')).toThrow('Expected 3 fields but found 2');
	});
});
