<script lang="ts">
	import CurrentItem from '#lib/components/CurrentItem.svelte';
	import Gallery from '#lib/components/Gallery.svelte';
	import Preview from '#lib/components/Preview.svelte';
	import Timeline from '#lib/components/Timeline.svelte';
	import TripMap from '#lib/components/TripMap.svelte';
	import { goto } from '$app/navigation';
	import { resolve } from '$app/paths';
	import { page } from '$app/state';
	import { currentIndex, itemsOf, keyOf, type Item } from '#lib/explore.ts';
	import { Moment } from '#lib/moment.svelte.ts';
	import type { PageProps } from './$types';

	let { data }: PageProps = $props();

	const LINK_AFTER_MS = 150;

	const items = $derived(itemsOf(data.photos, data.notes));
	// A link to something that isn't in the trip opens at the start instead.
	// svelte-ignore state_referenced_locally
	const linked = items.find((item) => isLinked(item, page.url.searchParams)) ?? items[0];
	const moment = new Moment(linked?.time ?? 0, linked && keyOf(linked));

	function linkOf(item: Item): string {
		return item.kind === 'photo' ? `photo=${item.photo.id}` : `note=${item.note.id}`;
	}

	function isLinked(item: Item, params: Pick<URLSearchParams, 'get'>): boolean {
		return item.kind === 'photo'
			? params.get('photo') === item.photo.id
			: params.get('note') === String(item.note.id);
	}

	// The address follows whatever is current, so that it can be shared or
	// reloaded. It waits for the moment to settle, and replaces the history
	// entry so that Back still leaves the app. A shallow navigation leaves
	// page.url as it was, so the link last written is kept here instead.
	let shownLink = linked && isLinked(linked, page.url.searchParams) ? linkOf(linked) : undefined;
	$effect(() => {
		const item = items[currentIndex(items, moment)];
		if (!item) return;
		const link = linkOf(item);
		if (link === shownLink) return;
		const timer = setTimeout(() => {
			shownLink = link;
			goto(resolve(`/?${link}`), { shallow: true, replace: true });
		}, LINK_AFTER_MS);
		return () => clearTimeout(timer);
	});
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
