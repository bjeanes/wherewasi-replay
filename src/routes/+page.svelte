<script lang="ts">
	import CurrentItem from '#lib/components/CurrentItem.svelte';
	import Gallery from '#lib/components/Gallery.svelte';
	import Preview from '#lib/components/Preview.svelte';
	import Timeline from '#lib/components/Timeline.svelte';
	import TripMap from '#lib/components/TripMap.svelte';
	import { itemsOf, keyOf } from '#lib/explore.ts';
	import { Moment } from '#lib/moment.svelte.ts';
	import type { PageProps } from './$types';

	let { data }: PageProps = $props();

	const items = $derived(itemsOf(data.photos, data.notes));
	// svelte-ignore state_referenced_locally
	const moment = new Moment(items[0]?.time ?? 0);
	let open = $state<number | null>(null);

	function show(index: number) {
		open = Math.min(items.length - 1, Math.max(0, index));
		moment.set(items[open].time, 'preview', keyOf(items[open]));
	}
</script>

<svelte:head>
	<title>Where Was I</title>
</svelte:head>

<div class="explore">
	<section class="sidebar">
		<div class="current">
			<CurrentItem {items} people={data.people} {moment} immichUrl={data.immichUrl} onopen={show} />
		</div>
		<div class="gallery">
			<Gallery {items} people={data.people} days={data.days} {moment} onopen={show} />
		</div>
	</section>
	<section class="map">
		<TripMap {data} {moment} />
	</section>
	<footer class="timeline">
		<Timeline {items} {moment} />
	</footer>
</div>

{#if open !== null}
	<Preview
		item={items[open]}
		people={data.people}
		onclose={() => (open = null)}
		onstep={(by) => show(open! + by)}
	/>
{/if}

<style>
	:global(body) {
		margin: 0;
		font-family: system-ui, sans-serif;
	}

	.explore {
		display: grid;
		grid-template: 1fr 64px / minmax(320px, 45%) 1fr;
		height: 100dvh;
	}

	.sidebar {
		display: flex;
		flex-direction: column;
		min-height: 0;
	}

	.current {
		flex: 0 0 40%;
		min-height: 0;
	}

	.gallery {
		flex: 1;
		min-height: 0;
	}

	.map {
		position: relative;
	}

	.timeline {
		grid-column: 1 / -1;
	}
</style>
