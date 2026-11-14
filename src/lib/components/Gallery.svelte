<script lang="ts">
	import { thumbHashToDataURL } from 'thumbhash';
	import { colourOf, dayOf, formatTime, nearestIndex, type Item } from '#lib/explore.ts';
	import type { Moment } from '#lib/moment.svelte.ts';
	import type { Person } from '#lib/trip.ts';

	let {
		items,
		people,
		moment,
		onopen
	}: { items: Item[]; people: Person[]; moment: Moment; onopen: (index: number) => void } =
		$props();

	const TILE = 150;
	const GAP = 4;
	const HEADER = 44;
	const OVERSCAN = 600;

	type Row =
		| { kind: 'header'; top: number; height: number; first: number }
		| { kind: 'items'; top: number; height: number; first: number; indices: number[] };

	let scroller: HTMLDivElement;
	let width = $state(0);
	let height = $state(0);
	let scrollTop = $state(0);
	// Set while we scroll to follow the moment, so that the scroll isn't taken
	// as the reader moving it.
	let following = false;

	const columns = $derived(Math.max(1, Math.floor((width - GAP) / (TILE + GAP))));

	const layout = $derived.by(() => {
		const rows: Row[] = [];
		const rowOfItem: number[] = [];
		let top = 0;
		let day = '';
		let current: Extract<Row, { kind: 'items' }> | undefined;

		items.forEach((item, index) => {
			if (dayOf(item.time) !== day) {
				day = dayOf(item.time);
				rows.push({ kind: 'header', top, height: HEADER, first: index });
				top += HEADER;
				current = undefined;
			}
			if (!current || current.indices.length === columns) {
				current = { kind: 'items', top, height: TILE + GAP, first: index, indices: [] };
				rows.push(current);
				top += TILE + GAP;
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

	const current = $derived(items.length ? nearestIndex(items, moment.time) : -1);
	let followedLayout: typeof layout | undefined;

	function onscroll() {
		scrollTop = scroller.scrollTop;
		if (following) {
			following = false;
			return;
		}
		// The row under the day header, which is where following puts the moment.
		const row = layout.rows.find((row) => row.top + row.height > scrollTop + HEADER);
		if (row) moment.set(items[row.first].time, 'gallery');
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
			Math.max(0, row.top - HEADER),
			scroller.scrollHeight - scroller.clientHeight
		);
		const before = scroller.scrollTop;
		scroller.scrollTop = target;
		following = scroller.scrollTop !== before;
	});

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
	<div class="canvas" style:height="{layout.total}px">
		{#each visible as row (`${row.kind}-${row.first}`)}
			{#if row.kind === 'header'}
				<h2 class="day" style:top="{row.top}px">{formatTime(items[row.first].time, 'day')}</h2>
			{:else}
				<div class="row" style:top="{row.top}px">
					{#each row.indices as index (index)}
						{@const item = items[index]}
						{#if item.kind === 'photo'}
							<button
								class="tile photo"
								aria-label="{item.photo.kind === 'video' ? 'Video' : 'Photo'}, {formatTime(
									item.time
								)}"
								class:current={index === current}
								style:background-image={placeholder(item.photo.thumbhash) &&
									`url(${placeholder(item.photo.thumbhash)})`}
								onclick={() => onopen(index)}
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
								class:current={index === current}
								style:border-color={colourOf(people, item.note.personId)}
								onclick={() => onopen(index)}
							>
								{#if people.find((person) => person.id === item.note.personId)?.hasFace}
									<img class="face" src="/media/people/{item.note.personId}" alt="" />
								{/if}
								<span class="body">{item.note.body}</span>
							</button>
						{/if}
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
		margin: 0;
		padding: 14px 8px 6px;
		color: #ddd;
		font:
			600 14px/1 system-ui,
			sans-serif;
	}

	.row {
		position: absolute;
		left: 4px;
		display: flex;
		gap: 4px;
	}

	.tile {
		position: relative;
		width: 150px;
		height: 150px;
		padding: 0;
		overflow: hidden;
		border: 0;
		border-radius: 3px;
		background: #222 center / cover;
		cursor: pointer;
	}

	.tile.current {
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
