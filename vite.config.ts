import { defineConfig } from 'vitest/config';
import adapter from '@sveltejs/adapter-node';
import { sveltekit } from '@sveltejs/kit/vite';

export default defineConfig({
	plugins: [
		sveltekit({
			compilerOptions: {
				// Force runes mode for the project, except for libraries. Can be removed in svelte 6.
				runes: ({ filename }) =>
					filename.split(/[/\\]/).includes('node_modules') ? undefined : true
			},
			adapter: adapter()
		})
	],
	server: {
		// Since Chokidar only reads CHOKIDAR_USEPOLLING after it has chosen
		// FSEvents on macOS, polling is set here instead. That's needed where
		// FSEvents is unavailable, such as in a sandbox.
		watch: {
			usePolling: process.env.CHOKIDAR_USEPOLLING === '1',
			// Copies of the flake's inputs (nixpkgs included) and Nix's build outputs.
			ignored: ['**/.direnv/**', '**/result*/**']
		}
	},
	test: {
		expect: { requireAssertions: true },
		projects: [
			{
				extends: './vite.config.ts',
				test: {
					name: 'server',
					environment: 'node',
					include: ['src/**/*.{test,spec}.{js,ts}'],
					exclude: ['src/**/*.svelte.{test,spec}.{js,ts}']
				}
			}
		]
	}
});
