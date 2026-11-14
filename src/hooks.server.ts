import type { ServerInit } from '@sveltejs/kit/hooks';
import { building } from '$app/env';
import { startSyncing } from '#lib/server/auto-sync.ts';

export const init: ServerInit = () => {
	if (!building) startSyncing();
};
