// Reads table data from the plain-SQL output of `pg_restore`, which holds each
// table's rows as a `COPY ... FROM stdin;` block in the "Text Format" described at
// https://www.postgresql.org/docs/current/sql-copy.html

export type CopyRow = Record<string, string | null>;

export function readCopyBlock(sql: string, table: string): CopyRow[] {
	const lines = sql.split('\n');
	const name = table.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
	const header = new RegExp(`^COPY (?:"?public"?\\.)?"?${name}"? \\((.+)\\) FROM stdin;$`);

	const start = lines.findIndex((line) => header.test(line));
	if (start === -1) throw new Error(`No COPY block for table ${table}`);

	const columns = header
		.exec(lines[start])![1]
		.split(', ')
		.map((column) => column.replace(/"/g, ''));

	const rows: CopyRow[] = [];
	for (const line of lines.slice(start + 1)) {
		if (line === '\\.') return rows;

		const fields = line.split('\t').map(decodeField);
		if (fields.length !== columns.length) {
			throw new Error(`Expected ${columns.length} fields but found ${fields.length}: ${line}`);
		}
		rows.push(Object.fromEntries(columns.map((column, i) => [column, fields[i]])));
	}

	throw new Error(`COPY block for table ${table} is not terminated`);
}

const ESCAPES: Record<string, string> = {
	b: '\b',
	f: '\f',
	n: '\n',
	r: '\r',
	t: '\t',
	v: '\v'
};

function decodeField(field: string): string | null {
	if (field === '\\N') return null;

	return field.replace(/\\(x[0-9a-fA-F]{1,2}|[0-7]{1,3}|.)/g, (_, escape: string) => {
		if (escape[0] === 'x') return String.fromCharCode(parseInt(escape.slice(1), 16));
		if (/^[0-7]/.test(escape)) return String.fromCharCode(parseInt(escape, 8));
		return ESCAPES[escape] ?? escape;
	});
}
