<script lang="ts">
	import { currentIndex, formatTime, type Item } from '#lib/explore.ts';
	import type { Moment } from '#lib/moment.svelte.ts';

	let { items, moment }: { items: Item[]; moment: Moment } = $props();

	const DAY_MS = 24 * 60 * 60 * 1000;
	const HEIGHT = 64;

	let width = $state(0);
	let dragging = false;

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

	function seek(event: PointerEvent) {
		const bounds = (event.currentTarget as SVGElement).getBoundingClientRect();
		const share = Math.min(1, Math.max(0, (event.clientX - bounds.left) / bounds.width));
		moment.set(start + share * (end - start), 'timeline');
	}
</script>

<div class="timeline" bind:clientWidth={width}>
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
		onpointermove={(event) => dragging && seek(event)}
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

	output {
		position: absolute;
		right: 8px;
		top: 2px;
	}
</style>
