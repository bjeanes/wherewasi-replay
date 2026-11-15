<script lang="ts">
	import { MediaQuery, SvelteSet } from 'svelte/reactivity';
	import CurrentItem from '#lib/components/CurrentItem.svelte';
	import FaceFilter from '#lib/components/FaceFilter.svelte';
	import Filmstrip from '#lib/components/Filmstrip.svelte';
	import Gallery from '#lib/components/Gallery.svelte';
	import Preview from '#lib/components/Preview.svelte';
	import Timeline from '#lib/components/Timeline.svelte';
	import TimelineZoom from '#lib/components/TimelineZoom.svelte';
	import TripMap from '#lib/components/TripMap.svelte';
	import { goto } from '$app/navigation';
	import { resolve } from '$app/paths';
	import { page } from '$app/state';
	import { currentIndex, itemsOf, keyOf, noteOf, type Item } from '#lib/explore.ts';
	import { Moment } from '#lib/moment.svelte.ts';
	import type { PageProps } from './$types';

	let { data }: PageProps = $props();

	const narrow = new MediaQuery('max-width: 700px');

	const LINK_AFTER_MS = 150;

	const everything = $derived(itemsOf(data.photos, data.notes));
	// With anyone picked, only photos of any of them (or all of them), and notes
	// any of them wrote, are shown.
	const picked = new SvelteSet<number>();
	let matchAll = $state(false);
	const items = $derived(
		picked.size === 0
			? everything
			: everything.filter((item) =>
					item.kind === 'photo'
						? matchAll && picked.size > 1
							? [...picked].every((id) => item.photo.pictured.includes(id))
							: item.photo.pictured.some((id) => picked.has(id))
						: item.note.personId !== null && picked.has(item.note.personId)
				)
	);
	// A link to something that isn't in the trip opens at the start instead.
	// svelte-ignore state_referenced_locally
	const linked = everything.find((item) => isLinked(item, page.url.searchParams)) ?? everything[0];
	const moment = new Moment(linked?.time ?? 0, linked && keyOf(linked));

	function linkOf(item: Item): string {
		return item.kind === 'photo' ? `photo=${item.photo.id}` : `note=${item.note.id}`;
	}

	function isLinked(item: Item, params: Pick<URLSearchParams, 'get'>): boolean {
		const note = noteOf(item);
		return (
			(item.kind === 'photo' && params.get('photo') === item.photo.id) ||
			(note !== null && params.get('note') === String(note.id))
		);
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

	const STEPS: Record<string, number> = { ArrowLeft: -1, ArrowRight: 1 };

	// Steps through the items one at a time, unless something focused, such as
	// the timeline or a video, uses the arrow keys itself.
	function onkeydown(event: KeyboardEvent) {
		const by = STEPS[event.key];
		if (!by || open !== null || event.defaultPrevented) return;
		if (event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return;
		if ((event.target as Element).closest('input, textarea, select, video, [contenteditable]')) {
			return;
		}
		const index = nextIndex(by);
		if (index < 0 || index >= items.length) return;
		event.preventDefault();
		// Otherwise Enter on a tile that kept focus would go back to it.
		if (document.activeElement instanceof HTMLElement) document.activeElement.blur();
		moment.set(items[index].time, 'preview', keyOf(items[index]));
	}

	// Between two items, such as after scrubbing the timeline, the next one in
	// either direction is the one just past the moment.
	function nextIndex(by: number): number {
		const index = currentIndex(items, moment);
		const current = items[index];
		if (!current || current.time === moment.time) return index + by;
		return current.time > moment.time === by > 0 ? index : index + by;
	}
</script>

<svelte:window {onkeydown} />

<svelte:head>
	<title>Where Was I</title>
</svelte:head>

{#if narrow.current}
	<div class="phone">
		<section class="map">
			<TripMap {data} {items} {moment} />
		</section>
		<div class="current">
			<CurrentItem {items} people={data.people} {moment} immichUrl={data.immichUrl} onopen={show} />
		</div>
		<div class="faces">
			<FaceFilter people={data.people} photos={data.photos} selected={picked} bind:matchAll />
		</div>
		<div class="strip">
			<Filmstrip {items} people={data.people} days={data.days} {moment} onopen={show} />
		</div>
		<div class="zoom">
			<TimelineZoom {items} days={data.days} {moment} around={moment.time} />
		</div>
		<footer class="timeline">
			<Timeline {items} days={data.days} {moment} />
		</footer>
	</div>
{:else}
	<div class="explore">
		<section class="sidebar">
			<div class="current">
				<CurrentItem
					{items}
					people={data.people}
					{moment}
					immichUrl={data.immichUrl}
					onopen={show}
				/>
			</div>
			<div class="faces">
				<FaceFilter people={data.people} photos={data.photos} selected={picked} bind:matchAll />
			</div>
			<div class="gallery">
				<Gallery
					{items}
					people={data.people}
					days={data.days}
					fixes={data.fixes}
					{moment}
					onopen={show}
				/>
			</div>
		</section>
		<section class="map">
			<TripMap {data} {items} {moment} />
		</section>
		<footer class="timeline">
			<Timeline {items} days={data.days} {moment} />
		</footer>
	</div>
{/if}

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
		grid-template: 1fr 96px / minmax(320px, 45%) 1fr;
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

	.faces {
		flex: 0 0 46px;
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

	/* From the top: a wide, short map, the current photo, the faces, a strip of
	   thumbnails, the zoomed-in timeline and the whole timeline. */
	.phone {
		display: grid;
		grid-template-rows: minmax(80px, 1fr) minmax(110px, 1.6fr) 46px 84px auto 96px;
		height: 100dvh;
		overflow: hidden;
		background: #111;
	}

	.phone > * {
		position: relative;
		min-height: 0;
	}

	/* Always open here, so it doesn't need to look like a popup. */
	.phone .zoom > :global(div) {
		border: 0;
		border-radius: 0;
		box-shadow: none;
	}

	.phone .timeline {
		grid-column: auto;
	}
</style>
