<script lang="ts">
	import Bird from './Bird.svelte';
	import { thumbHashToDataURL } from 'thumbhash';
	import { colourOf, currentIndex, formatDay, formatTime, keyOf, type Item } from '#lib/explore.ts';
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

	const TARGET_TILE = 150;
	const GAP = 4;
	const HEADER = 96;
	const GAP_ROW = 30;
	const GAP_MS = 60 * 60 * 1000; // a pause this long within a day gets its own row
	const OVERSCAN = 600;

	type Row =
		| { kind: 'header'; top: number; height: number; first: number }
		| { kind: 'gap'; top: number; height: number; first: number; hours: number }
		| { kind: 'items'; top: number; height: number; first: number; indices: number[] };

	let scroller: HTMLDivElement;
	let width = $state(0);
	let height = $state(0);
	let scrollTop = $state(0);
	// Set while we scroll to follow the moment, so that the scroll isn't taken
	// as the reader moving it.
	let following = false;

	const columns = $derived(Math.max(1, Math.round((width - GAP) / (TARGET_TILE + GAP))));
	const tile = $derived(Math.max(1, (width - GAP * (columns + 1)) / columns));
	// The moment is whatever the reader is looking at here, a third of the way
	// down, rather than at the very top where it may be half scrolled away.
	const readingLine = $derived(height / 3);

	const layout = $derived.by(() => {
		const rows: Row[] = [];
		const rowOfItem: number[] = [];
		let top = 0;
		let day = '';
		let current: Extract<Row, { kind: 'items' }> | undefined;

		items.forEach((item, index) => {
			if (item.day !== day) {
				day = item.day;
				rows.push({ kind: 'header', top, height: HEADER, first: index });
				top += HEADER;
				current = undefined;
			} else if (item.time - items[index - 1].time >= GAP_MS) {
				const hours = Math.round((item.time - items[index - 1].time) / GAP_MS);
				rows.push({ kind: 'gap', top, height: GAP_ROW, first: index, hours });
				top += GAP_ROW;
				current = undefined;
			}
			if (!current || current.indices.length === columns) {
				current = { kind: 'items', top, height: tile + GAP, first: index, indices: [] };
				rows.push(current);
				top += tile + GAP;
			}
			current.indices.push(index);
			rowOfItem[index] = rows.length - 1;
		});

		return { rows, rowOfItem, total: top };
	});

	const visible = $derived(
		layout.rows.filter(
			(row) =>
				row.top + row.height >= scrollTop - OVERSCAN && row.top <= scrollTop + height + OVERSCAN
		)
	);

	const current = $derived(currentIndex(items, moment));
	let followedLayout: typeof layout | undefined;

	// The line starts at the very top when scrolled to the top, so that the first
	// items can be the moment too. The canvas is padded below for the last ones.
	function lineOffset(scrollTop: number): number {
		return Math.min(readingLine, scrollTop);
	}

	// Clicking the current tile again opens it, which also gives keyboard users a
	// way to open it without leaving the gallery.
	function select(index: number) {
		if (index === current) onopen(index);
		else moment.set(items[index].time, 'gallery', keyOf(items[index]));
	}

	// The scroll position that puts a point on the reading line.
	function scrollFor(y: number): number {
		return y < 2 * readingLine ? y / 2 : y - readingLine;
	}

	function onscroll() {
		scrollTop = scroller.scrollTop;
		if (following) {
			following = false;
			return;
		}
		const line = scrollTop + lineOffset(scrollTop);
		const at = layout.rows.findIndex((row) => row.top + row.height > line);
		const row = layout.rows[at]?.kind === 'items' ? layout.rows[at] : layout.rows[at + 1];
		if (row?.kind !== 'items') return;
		// Moves through the row's tiles as the row passes the line.
		const share = Math.min(0.999, Math.max(0, (line - row.top) / row.height));
		const item = items[row.indices[Math.floor(share * row.indices.length)]];
		moment.set(item.time, 'gallery', keyOf(item));
	}

	// Follows the moment when another view moves it, and keeps it in view when a
	// resize reflows the rows.
	$effect(() => {
		if (current === -1 || !scroller) return;
		const reflowed = followedLayout !== layout;
		followedLayout = layout;
		if (moment.source === 'gallery' && !reflowed) return;

		const row = layout.rows[layout.rowOfItem[current]];
		const target = Math.min(
			scrollFor(row.top + row.height / 2),
			scroller.scrollHeight - scroller.clientHeight
		);
		const before = scroller.scrollTop;
		scroller.scrollTop = target;
		following ||= scroller.scrollTop !== before;
	});

	const dayByDate = $derived(new Map(days.map((day) => [day.date, day])));
	const lastDay = $derived(days.at(-1)?.number ?? 0);

	function plural(count: number, noun: string): string {
		return `${count} ${noun}${count === 1 ? '' : 's'}`;
	}

	function summaryOf(day: Day): string {
		return [
			day.places.join(' → '),
			day.travelledKm >= 10 && `${Math.round(day.travelledKm)} km`,
			day.flights > 0 && plural(day.flights, 'flight'),
			day.photos > 0 && plural(day.photos, 'photo'),
			day.notes > 0 && plural(day.notes, 'note')
		]
			.filter(Boolean)
			.join(' · ');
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
	class="scroller"
	bind:this={scroller}
	bind:clientWidth={width}
	bind:clientHeight={height}
	{onscroll}
>
	<div class="canvas" style:height="{layout.total + height - readingLine}px">
		{#each visible as row (`${row.kind}-${row.first}`)}
			{#if row.kind === 'header'}
				{@const date = items[row.first].day}
				{@const day = dayByDate.get(date)}
				<hgroup class="day" style:top="{row.top}px">
					{#if day}<p class="number">Day {day.number} of {lastDay}</p>{/if}
					<h2>{formatDay(date)}</h2>
					{#if day}
						<p class="summary" title={day.countries.join(', ')}>{summaryOf(day)}</p>
					{/if}
				</hgroup>
			{:else if row.kind === 'gap'}
				<p class="gap" style:top="{row.top}px">
					{row.hours}
					{row.hours === 1 ? 'hour' : 'hours'} later
				</p>
			{:else}
				<div class="row" style:top="{row.top}px" style:--tile="{tile}px">
					{#each row.indices as index (index)}
						{@const item = items[index]}
						<div class="cell" class:current={index === current}>
							{#if item.kind === 'photo'}
								<button
									class="tile photo"
									aria-label="{item.photo.kind === 'video' ? 'Video' : 'Photo'}, {formatTime(
										item.time,
										item.timeZone
									)}"
									style:background-image={placeholder(item.photo.thumbhash) &&
										`url(${placeholder(item.photo.thumbhash)})`}
									onclick={() => select(index)}
								>
									<img
										src="/media/photos/{item.photo.id}/thumbnail"
										alt=""
										loading="lazy"
										onerror={(event) =>
											((event.currentTarget as HTMLImageElement).style.visibility = 'hidden')}
									/>
									{#if item.photo.kind === 'video'}<span class="badge">▶</span>{/if}
								</button>
							{:else}
								<button
									class="tile note"
									class:tweet={item.note.tweetId}
									style:border-color={colourOf(people, item.note.personId)}
									onclick={() => select(index)}
								>
									{#if people.find((person) => person.id === item.note.personId)?.hasFace}
										<img class="face" src="/media/people/{item.note.personId}" alt="" />
									{/if}
									<span class="body">{item.note.body}</span>
									{#if item.note.tweetId}
										<span class="badge tweet"><Bird /><span class="hidden">(tweet)</span></span>
									{/if}
								</button>
							{/if}
						</div>
					{/each}
				</div>
			{/if}
		{/each}
	</div>
</div>

<style>
	.scroller {
		height: 100%;
		overflow-y: auto;
		background: #111;
	}

	.canvas {
		position: relative;
	}

	.day {
		position: absolute;
		left: 0;
		right: 0;
		box-sizing: border-box;
		height: 88px;
		margin: 8px 0 0;
		padding: 12px 10px 0;
		border-top: 1px solid #333;
		background: #1a1a1a;
	}

	.day h2 {
		margin: 2px 0 0;
		color: #fff;
		font:
			700 20px/1.2 system-ui,
			sans-serif;
	}

	.day .number {
		margin: 0;
		color: #f2a541;
		font:
			600 12px/1.2 system-ui,
			sans-serif;
		letter-spacing: 0.06em;
		text-transform: uppercase;
	}

	.day .summary {
		margin: 6px 0 0;
		overflow: hidden;
		color: #bbb;
		font:
			14px/1.3 system-ui,
			sans-serif;
		white-space: nowrap;
		text-overflow: ellipsis;
	}

	.gap {
		position: absolute;
		left: 0;
		right: 0;
		margin: 0;
		padding: 8px;
		color: #888;
		font:
			italic 12px/1 system-ui,
			sans-serif;
		text-align: center;
	}

	.row {
		position: absolute;
		left: 4px;
		height: var(--tile);
		display: flex;
		gap: 4px;
	}

	.cell {
		position: relative;
		width: var(--tile);
		height: var(--tile);
	}

	.tile {
		position: relative;
		width: 100%;
		height: 100%;
		padding: 0;
		overflow: hidden;
		border: 0;
		border-radius: 3px;
		background: #222 center / cover;
		cursor: pointer;
	}

	.cell.current .tile {
		outline: 3px solid #fff;
		outline-offset: -3px;
	}

	.photo img {
		width: 100%;
		height: 100%;
		object-fit: cover;
	}

	.badge {
		position: absolute;
		right: 6px;
		bottom: 4px;
		color: #fff;
		text-shadow: 0 0 4px #000;
	}

	.badge.tweet {
		color: #1d9bf0;
		text-shadow: none;
	}

	.note.tweet {
		padding-bottom: 24px;
	}

	.hidden {
		position: absolute;
		width: 1px;
		height: 1px;
		overflow: hidden;
		clip-path: inset(50%);
		white-space: nowrap;
	}

	.note {
		display: flex;
		flex-direction: column;
		gap: 6px;
		padding: 8px;
		border-left: 4px solid;
		background: #f4f1ea;
		text-align: left;
	}

	.note .face {
		width: 28px;
		height: 28px;
		border-radius: 50%;
		object-fit: cover;
	}

	.note .body {
		display: -webkit-box;
		overflow: hidden;
		-webkit-box-orient: vertical;
		-webkit-line-clamp: 5;
		line-clamp: 5;
		font:
			12px/1.35 system-ui,
			sans-serif;
		color: #222;
	}
</style>
