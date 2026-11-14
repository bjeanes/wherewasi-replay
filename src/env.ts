import { defineEnvVars } from '@sveltejs/kit/env';

function required(name: string) {
	return (value: string | undefined) => {
		if (!value) throw new Error(`${name} must be set`);
		return value;
	};
}

export const variables = defineEnvVars({
	DATABASE_PATH: { description: 'SQLite database file', schema: required('DATABASE_PATH') },
	IMMICH_URL: {
		description: 'The Immich server, e.g. https://photos.example.ts.net',
		schema: (value) => new URL(required('IMMICH_URL')(value)).href
	},
	IMMICH_API_KEY: {
		description: 'An Immich API key with asset.view and person.read',
		schema: required('IMMICH_API_KEY')
	},
	MEDIA_CACHE_DIR: {
		description: 'Where to cache thumbnails fetched from Immich. Unset to not cache.',
		schema: (value) => value || undefined
	}
});
