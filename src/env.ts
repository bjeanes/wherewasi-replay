import { building } from '$app/env';
import { defineEnvVars } from '@sveltejs/kit/env';

// Enforced only when the app starts, since the build reads these without the
// environment it will run in.
function required(name: string) {
	return (value: string | undefined) => {
		if (!value && !building) throw new Error(`${name} must be set`);
		return value ?? '';
	};
}

export const variables = defineEnvVars({
	DATABASE_PATH: { description: 'SQLite database file', schema: required('DATABASE_PATH') },
	IMMICH_URL: {
		description: 'The Immich server, e.g. https://photos.example.ts.net',
		schema: (value) => (building ? '' : new URL(required('IMMICH_URL')(value)).href)
	},
	IMMICH_API_KEY: {
		description: 'An Immich API key with asset.view and person.read',
		schema: required('IMMICH_API_KEY')
	},
	TRIP_CONFIG: {
		description: 'The trip file, for syncing from Immich. Unset to only sync by hand.',
		schema: (value) => value || undefined
	},
	MEDIA_CACHE_DIR: {
		description:
			'Where to cache thumbnails from Immich and place names from GeoNames. Unset to not cache.',
		schema: (value) => value || undefined
	}
});
