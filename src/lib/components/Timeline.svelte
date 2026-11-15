<script lang="ts">
	import { currentIndex, formatDay, formatTime, keyOf, type Item } from '#lib/explore.ts';
	import type { Moment } from '#lib/moment.svelte.ts';
	import { stays, type Stay } from '#lib/stays.ts';
	import type { Day } from '#lib/trip.ts';
	import TimelineZoom from './TimelineZoom.svelte';

	let { items, days: tripDays, moment }: { items: Item[]; days: Day[]; moment: Moment } = $props();

	const DAY_MS = 24 * 60 * 60 * 1000;
	const HEIGHT = 64;

	let width = $state(0);
	let dragging = false;
	// Where a mouse is hovering the timeline, zoomed in on above it.
	let zoom = $state<{ around: number; x: number }>();

	// Each day is drawn from midnight UTC on its local date, which is close enough
	// at this scale.
	const start = $derived(Date.parse(items[0]?.day ?? '1970-01-01'));
	const end = $derived(Date.parse(items.at(-1)?.day ?? '1970-01-01') + DAY_MS);
	const timeZone = $derived(items[currentIndex(items, moment)]?.timeZone);

	const days = $derived.by(() => {
		const counts: Record<number, number> = {};
		for (const item of items) {
			const day = Date.parse(item.day);
			counts[day] = (counts[day] ?? 0) + 1;
		}
		const busiest = Math.max(1, ...Object.values(counts));
		return Object.entries(counts).map(([day, count]) => ({
			day: Number(day),
			count,
			share: count / busiest
		}));
	});

	const x = (time: number) => ((time - start) / (end - start)) * width;
	const dayWidth = $derived(Math.max(1, x(start + DAY_MS) - 1));

	const shown = $derived(
		tripDays.filter(({ date }) => Date.parse(date) >= start && Date.parse(date) < end)
	);
	const countries = $derived(stays(shown, 'country'));
	// Every day's number when there's room, otherwise every 2nd, 5th or 10th.
	const NUMBER_PX = 22;
	const numberEvery = $derived(
		[1, 2, 5, 10, 20].find((step) => step * dayWidth >= NUMBER_PX) ?? 20
	);

	const firstItemIn = (stay: Stay) =>
		items.find(({ day }) => day >= stay.first.date && day <= stay.last.date);
	const current = $derived(items[currentIndex(items, moment)]?.day);

	const spanOf = (stay: Stay) => ({
		left: x(Date.parse(stay.first.date)),
		width: x(Date.parse(stay.last.date) + DAY_MS) - x(Date.parse(stay.first.date))
	});

	const describe = (stay: Stay) =>
		stay.first === stay.last
			? `${stay.name}, day ${stay.first.number}`
			: `${stay.name}, days ${stay.first.number} to ${stay.last.number}`;

	const HOUR_MS = 60 * 60 * 1000;
	const STEPS: Record<string, (time: number) => number> = {
		ArrowLeft: (time) => time - HOUR_MS,
		ArrowRight: (time) => time + HOUR_MS,
		PageUp: (time) => time - DAY_MS,
		PageDown: (time) => time + DAY_MS,
		Home: () => start,
		End: () => end
	};

	function onkeydown(event: KeyboardEvent) {
		const step = STEPS[event.key];
		if (!step) return;
		event.preventDefault();
		moment.set(Math.min(end, Math.max(start, step(moment.time))), 'timeline');
	}

	function timeAt(event: PointerEvent): number {
		const bounds = (event.currentTarget as SVGElement).getBoundingClientRect();
		const share = Math.min(1, Math.max(0, (event.clientX - bounds.left) / bounds.width));
		return start + share * (end - start);
	}

	function seek(event: PointerEvent) {
		moment.set(timeAt(event), 'timeline');
	}
</script>

<!-- svelte-ignore a11y_no_static_element_interactions (only closes the zoomed view, which is for the mouse) -->
<div class="timeline" bind:clientWidth={width} onpointerleave={() => (zoom = undefined)}>
	{#if zoom}
		<div class="zoomed" style:--x="{zoom.x}px">
			<TimelineZoom {items} days={tripDays} {moment} around={zoom.around} />
		</div>
	{/if}
	<svg
		{width}
		height={HEIGHT}
		role="slider"
		aria-label="Time in the trip"
		aria-valuemin={start}
		aria-valuemax={end}
		aria-valuenow={moment.time}
		aria-valuetext={formatTime(moment.time, timeZone)}
		tabindex="0"
		onpointerdown={(event) => {
			dragging = true;
			(event.currentTarget as SVGElement).setPointerCapture(event.pointerId);
			seek(event);
		}}
		onpointermove={(event) => {
			if (event.pointerType === 'mouse') zoom = { around: timeAt(event), x: event.offsetX };
			if (dragging) seek(event);
		}}
		onlostpointercapture={() => (dragging = false)}
		{onkeydown}
	>
		{#each days as { day, share } (day)}
			<rect
				class="day"
				x={x(day)}
				y={HEIGHT - 8 - share * (HEIGHT - 24)}
				width={dayWidth}
				height={share * (HEIGHT - 24)}
			/>
			{#if new Date(day).getUTCDate() === 1}
				<text x={x(day) + 2} y="12">
					{new Date(day).toLocaleString('en-AU', { timeZone: 'UTC', month: 'long' })}
				</text>
			{/if}
		{/each}
		<line class="cursor" x1={x(moment.time)} x2={x(moment.time)} y1="0" y2={HEIGHT} />
	</svg>
	<output>{formatTime(moment.time, timeZone)}</output>
	<div class="stays" role="group" aria-label="Countries" onpointerenter={() => (zoom = undefined)}>
		{#each width ? countries : [] as stay (stay.first.date)}
			{@const span = spanOf(stay)}
			{@const first = firstItemIn(stay)}
			<button
				style:left="{span.left}px"
				style:width="{span.width}px"
				title="{describe(stay)} ({formatDay(stay.first.date)})"
				aria-label={describe(stay)}
				aria-current={current !== undefined &&
					current >= stay.first.date &&
					current <= stay.last.date}
				disabled={!first}
				onclick={() => first && moment.set(first.time, 'timeline', keyOf(first))}
			>
				{stay.name}
			</button>
		{/each}
	</div>
	<div class="numbers" aria-hidden="true" onpointerenter={() => (zoom = undefined)}>
		{#each width ? shown : [] as day (day.date)}
			{#if (day.number - 1) % numberEvery === 0}
				<span style:left="{x(Date.parse(day.date)) + dayWidth / 2}px">{day.number}</span>
			{/if}
		{/each}
	</div>
</div>

<style>
	.timeline {
		position: relative;
		height: 100%;
		background: #1b1b1b;
		color: #ccc;
		font:
			11px system-ui,
			sans-serif;
	}

	svg {
		display: block;
		cursor: ew-resize;
		touch-action: none;
	}

	.day {
		fill: #5b8fb9;
	}

	text {
		fill: #aaa;
	}

	.cursor {
		stroke: #fff;
		stroke-width: 2;
	}

	.zoomed {
		--width: min(880px, calc(100% - 16px));
		position: absolute;
		bottom: 100%;
		left: clamp(8px, calc(var(--x) - var(--width) / 2), calc(100% - 8px - var(--width)));
		z-index: 10;
		width: var(--width);
	}

	output {
		position: absolute;
		right: 8px;
		top: 2px;
	}

	.stays,
	.numbers {
		position: relative;
		height: 18px;
	}

	.stays button {
		position: absolute;
		top: 0;
		box-sizing: border-box;
		height: 100%;
		padding: 0 4px;
		overflow: hidden;
		border: 0;
		border-left: 1px solid #1b1b1b;
		background: #2a2a2a;
		color: #ddd;
		font: inherit;
		text-align: left;
		text-overflow: ellipsis;
		white-space: nowrap;
		cursor: pointer;
	}

	.stays button:nth-child(even) {
		background: #333;
	}

	.stays button[aria-current='true'] {
		color: #fff;
		box-shadow: inset 0 2px #f2a541;
	}

	.stays button:hover:enabled,
	.stays button:focus-visible {
		background: #444;
		color: #fff;
	}

	.stays button:disabled {
		color: #666;
		cursor: default;
	}

	.numbers {
		height: 14px;
		color: #888;
		font-size: 10px;
	}

	.numbers span {
		position: absolute;
		transform: translateX(-50%);
	}
</style>
