<script lang="ts">
	import { tweetUrl } from '#lib/explore.ts';
	import Bird from './Bird.svelte';

	let { id }: { id: string } = $props();
</script>

<!-- eslint-disable-next-line svelte/no-navigation-without-resolve -- it's Twitter's page -->
<a href={tweetUrl(id)} target="_blank" rel="noreferrer">
	<Bird />
	Tweet
</a>

<style>
	a {
		display: inline-flex;
		gap: 4px;
		align-items: center;
		color: #1d9bf0;
		white-space: nowrap;
	}
</style>
