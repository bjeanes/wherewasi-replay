<script lang="ts">
	import TripMap from '#lib/components/TripMap.svelte';
	import type { PageProps } from './$types';

	let { data }: PageProps = $props();
</script>

<svelte:head>
	<title>Where Was I</title>
</svelte:head>

<TripMap {data} />
