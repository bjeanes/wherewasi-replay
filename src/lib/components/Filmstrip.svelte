<script lang="ts">
	import { thumbHashToDataURL } from 'thumbhash';
	import { colourOf, currentIndex, keyOf, noteOf, type Item } from '#lib/explore.ts';
	import type { Moment } from '#lib/moment.svelte.ts';
	import type { Day, Person } from '#lib/trip.ts';

	let {
		items,
		people,
		days,
		moment,
		onopen
	}: {
		items: Item[];
		people: Person[];
		days: Day[];
		moment: Moment;
		onopen: (index: number) => void;
	} = $props();

	const GAP = 4;
	const OVERSCAN = 6;

	let scroller: HTMLDivElement;
	let width = $state(0);
	let height = $state(0);
	let scrollLeft = $state(0);
	// Set while we scroll to follow the moment, so that the scroll isn't taken
	// as the reader moving it.
	let following = false;

	const tile = $derived(Math.max(1, height - GAP * 2));
	const step = $derived(tile + GAP);
	// The moment is whichever tile is under the middle of the strip. The strip is
	// padded by half its width at each end, so that the first and last can be.
	const padding = $derived(Math.max(0, width / 2 - step / 2));

	const first = $derived(Math.max(0, Math.floor((scrollLeft - padding) / step) - OVERSCAN));
	const last = $derived(
		Math.min(items.length, Math.ceil((scrollLeft + width - padding) / step) + OVERSCAN)
	);
	const current = $derived(currentIndex(items, moment));
	const numberOf = $derived(Object.fromEntries(days.map((day) => [day.date, day.number])));

	function onscroll() {
		scrollLeft = scroller.scrollLeft;
		if (following) {
			following = false;
			return;
		}
		const index = Math.min(items.length - 1, Math.max(0, Math.round(scrollLeft / step)));
		if (index !== current) moment.set(items[index].time, 'gallery', keyOf(items[index]));
	}

	function scrollTo(index: number) {
		const before = scroller.scrollLeft;
		scroller.scrollLeft = index * step;
		following ||= scroller.scrollLeft !== before;
	}

	// Follows the moment when another view moves it, and keeps it centred when
	// the face filter changes which items there are.
	let followedItems: Item[] | undefined;
	$effect(() => {
		if (current === -1 || !scroller) return;
		const filtered = followedItems !== items;
		followedItems = items;
		if (moment.source === 'gallery' && !filtered) return;
		scrollTo(current);
	});

	function select(index: number) {
		if (index === current) return onopen(index);
		moment.set(items[index].time, 'gallery', keyOf(items[index]));
		scrollTo(index);
	}

	const placeholders: Record<string, string> = {};
	function placeholder(thumbhash: string | null): string | undefined {
		if (!thumbhash) return undefined;
		placeholders[thumbhash] ??= thumbHashToDataURL(
			Uint8Array.from(atob(thumbhash), (c) => c.charCodeAt(0))
		);
		return placeholders[thumbhash];
	}
</script>

<div
	class="strip"
	bind:this={scroller}
	bind:clientWidth={width}
	bind:clientHeight={height}
	{onscroll}
>
	<div class="canvas" style:width="{items.length * step + padding * 2}px">
		{#each items.slice(first, last) as item, offset (keyOf(item))}
			{@const index = first + offset}
			{@const newDay = item.day !== items[index - 1]?.day}
			<button
				class="tile {item.kind}"
				class:current={index === current}
				class:day={newDay}
				style:left="{padding + index * step}px"
				style:width="{tile}px"
				style:height="{tile}px"
				class:said={item.kind === 'photo' && item.photo.caption}
				style:border-color={noteOf(item) ? colourOf(people, noteOf(item)!.personId) : undefined}
				style:background-image={item.kind === 'photo' && placeholder(item.photo.thumbhash)
					? `url(${placeholder(item.photo.thumbhash)})`
					: undefined}
				aria-label={item.kind === 'note'
					? `Note: ${item.note.body}`
					: item.photo.caption
						? `Photo: ${item.photo.caption.body}`
						: 'Photo'}
				onclick={() => select(index)}
			>
				{#if item.kind === 'photo'}
					<img src="/media/photos/{item.photo.id}/thumbnail" alt="" loading="lazy" />
				{:else}
					<span>{item.note.body}</span>
				{/if}
				{#if newDay && numberOf[item.day]}<span class="number">Day {numberOf[item.day]}</span>{/if}
			</button>
		{/each}
	</div>
</div>

<style>
	.strip {
		position: relative;
		height: 100%;
		overflow-x: auto;
		overflow-y: hidden;
		background: #111;
		scroll-snap-type: x proximity;
		scrollbar-width: none;
	}

	.canvas {
		position: relative;
		height: 100%;
	}

	.tile {
		position: absolute;
		top: 4px;
		box-sizing: border-box;
		padding: 0;
		overflow: hidden;
		border: 0;
		background: #222 center / cover;
		opacity: 0.75;
		scroll-snap-align: center;
	}

	.tile.current {
		outline: 3px solid #fff;
		outline-offset: -3px;
		opacity: 1;
	}

	.tile.day {
		box-shadow: -3px 0 0 #f2a541;
	}

	.tile img {
		width: 100%;
		height: 100%;
		object-fit: cover;
	}

	.tile.said {
		border-left: 3px solid;
	}

	.tile.note {
		padding: 4px;
		border-left: 3px solid;
		background: #f4f1ea;
		color: #222;
		font:
			10px/1.2 system-ui,
			sans-serif;
		text-align: left;
	}

	.tile.note span:first-child {
		display: -webkit-box;
		overflow: hidden;
		-webkit-box-orient: vertical;
		-webkit-line-clamp: 5;
		line-clamp: 5;
	}

	.number {
		position: absolute;
		left: 4px;
		bottom: 2px;
		color: #fff;
		font:
			600 10px system-ui,
			sans-serif;
		text-shadow: 0 0 3px #000;
	}
</style>
