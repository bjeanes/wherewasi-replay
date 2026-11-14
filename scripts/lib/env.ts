export function env(name: string): string {
	const value = process.env[name];
	if (!value) throw new Error(`${name} is not set`);
	return value;
}

export function timestamp(): string {
	return new Date().toISOString().replace(/[:.]/g, '-');
}
