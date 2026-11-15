<script lang="ts">
	import { formatTime, nearestIndex, offsetMs, type Item } from '#lib/explore.ts';
	import type { Moment } from '#lib/moment.svelte.ts';
	import type { Day } from '#lib/trip.ts';

	let {
		items,
		days,
		moment,
		around
	}: { items: Item[]; days: Day[]; moment: Moment; around: number } = $props();

	const DAY_MS = 24 * 60 * 60 * 1000;
	const HOUR_MS = 60 * 60 * 1000;
	const DAYS_EITHER_SIDE = 5;
	const LABELS = 72;
	const BARS = 48;
	const HEIGHT = LABELS + BARS + 30;

	let width = $state(0);
	let hovered = $state<number>();
	let dragging = false;

	const byDate = $derived(Object.fromEntries(days.map((day) => [day.date, day])));
	const itemsByDate = $derived(Object.groupBy(items, (item) => item.day));
	const lastDate = $derived(days.at(-1)?.date ?? '');
	const centre = $derived(items[nearestIndex(items, around)]?.day);
	// Bars are scaled to the busiest hour of the trip, so that they don't
	// change height as the window moves.
	const busiest = $derived.by(() => {
		const hours: Record<number, number> = {};
		for (const { time } of items) {
			const hour = Math.floor(time / HOUR_MS);
			hours[hour] = (hours[hour] ?? 0) + 1;
		}
		return Math.max(1, ...Object.values(hours));
	});

	// Each column is a local day, from midnight where we were until midnight
	// where we were the next day, so a column can be 23 or 25 hours.
	const columns = $derived.by(() => {
		if (!centre) return [];
		const middle = Date.parse(centre);
		const dates = Array.from({ length: DAYS_EITHER_SIDE * 2 + 2 }, (_, index) =>
			new Date(middle + (index - DAYS_EITHER_SIDE) * DAY_MS).toISOString().slice(0, 10)
		);
		const zones = dates.map((date) => itemsByDate[date]?.[0].timeZone);
		const known = zones.find((zone) => zone !== undefined) ?? 'UTC';
		let timeZone = known;
		const starts = dates.map((date, index) => {
			timeZone = zones[index] ?? (index === 0 ? known : timeZone);
			zones[index] = timeZone;
			return midnight(date, timeZone);
		});
		return dates.slice(0, -1).map((date, index) => {
			const start = starts[index];
			const end = starts[index + 1];
			const hours = new Array<number>(24).fill(0);
			for (const item of itemsByDate[date] ?? []) {
				hours[Math.min(23, Math.max(0, Math.floor((item.time - start) / HOUR_MS)))]++;
			}
			const day = byDate[date];
			const inTrip = date >= (days[0]?.date ?? '') && date <= lastDate;
			return {
				date,
				start,
				end,
				timeZone: zones[index]!,
				hours,
				day,
				number: inTrip ? (day?.number ?? numberOf(date)) : undefined
			};
		});
	});

	const numberOf = (date: string) =>
		Math.round((Date.parse(date) - Date.parse(days[0].date)) / DAY_MS) + 1;

	function midnight(date: string, timeZone: string): number {
		const utc = Date.parse(date);
		return utc - offsetMs(timeZone, utc - offsetMs(timeZone, utc + DAY_MS / 2));
	}

	// Room on the right for the last day's angled name.
	const RIGHT = 56;
	const columnWidth = $derived((width - RIGHT) / Math.max(1, columns.length));

	const columnAt = (time: number) =>
		columns.findIndex(({ start, end }) => time >= start && time < end);

	function x(time: number): number | undefined {
		const index = columnAt(time);
		if (index === -1) return undefined;
		const { start, end } = columns[index];
		return (index + (time - start) / (end - start)) * columnWidth;
	}

	function timeAt(offset: number): number {
		const index = Math.min(columns.length - 1, Math.max(0, Math.floor(offset / columnWidth)));
		const share = Math.min(1, Math.max(0, offset / columnWidth - index));
		const { start, end } = columns[index];
		return Math.min(end - 1, start + share * (end - start));
	}

	function pointAt(event: PointerEvent): number {
		const bounds = (event.currentTarget as SVGElement).getBoundingClientRect();
		return timeAt(event.clientX - bounds.left);
	}

	function seek(event: PointerEvent) {
		moment.set(pointAt(event), 'timeline');
	}

	const zoneOf = (time: number) => columns[columnAt(time)]?.timeZone;

	const weekday = (date: string) =>
		new Date(`${date}T00:00:00Z`).toLocaleDateString('en-AU', {
			timeZone: 'UTC',
			weekday: 'short',
			day: 'numeric',
			month: 'short'
		});

	const cursor = $derived(x(moment.time));
	const hoveredAt = $derived(hovered === undefined ? undefined : x(hovered));
</script>

<div class="zoom" bind:clientWidth={width} aria-hidden="true">
	<!-- svelte-ignore a11y_no_static_element_interactions (a magnifier for the pointer; the timeline itself is the accessible slider) -->
	<svg
		{width}
		height={HEIGHT}
		onpointerdown={(event) => {
			dragging = true;
			(event.currentTarget as SVGElement).setPointerCapture(event.pointerId);
			seek(event);
		}}
		onpointermove={(event) => {
			hovered = pointAt(event);
			if (dragging) seek(event);
		}}
		onpointerleave={() => (hovered = undefined)}
		onlostpointercapture={() => (dragging = false)}
	>
		{#each columns as column, index (column.date)}
			{@const left = index * columnWidth}
			{@const city = column.day?.city}
			{#if index > 0}
				<line class="midnight" x1={left} x2={left} y1={LABELS} y2={HEIGHT} />
			{/if}
			{#if city}
				<text
					class="city"
					class:again={city === columns[index - 1]?.day?.city}
					transform="translate({left + columnWidth / 2}, {LABELS - 4}) rotate(-35)"
				>
					{city}
				</text>
			{/if}
			{#each column.hours as count, hour (hour)}
				{#if count > 0}
					<rect
						class="hour"
						x={left + ((hour * HOUR_MS) / (column.end - column.start)) * columnWidth}
						y={LABELS + BARS - (count / busiest) * (BARS - 4)}
						width={Math.max(1, columnWidth / 24 - 1)}
						height={(count / busiest) * (BARS - 4)}
					/>
				{/if}
			{/each}
			{#if column.number !== undefined}
				<text class="number" x={left + columnWidth / 2} y={LABELS + BARS + 13}>
					Day {column.number}
				</text>
			{/if}
			<text class="date" x={left + columnWidth / 2} y={LABELS + BARS + 26}>
				{weekday(column.date)}
			</text>
		{/each}
		{#if hoveredAt !== undefined && hovered !== undefined}
			<line class="hover" x1={hoveredAt} x2={hoveredAt} y1={LABELS} y2={LABELS + BARS} />
			<text class="time" x={hoveredAt + 4} y={LABELS + 10}>
				{formatTime(hovered, zoneOf(hovered))}
			</text>
		{/if}
		{#if cursor !== undefined}
			<line class="cursor" x1={cursor} x2={cursor} y1={LABELS} y2={LABELS + BARS} />
		{/if}
	</svg>
</div>

<style>
	.zoom {
		background: #1b1b1b;
		border: 1px solid #333;
		border-radius: 6px 6px 0 0;
		box-shadow: 0 -4px 16px rgb(0 0 0 / 50%);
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

	.midnight {
		stroke: #333;
	}

	.city {
		fill: #eee;
		font-size: 12px;
	}

	.city.again {
		fill: #777;
	}

	.hour {
		fill: #5b8fb9;
	}

	.number,
	.date {
		fill: #aaa;
		text-anchor: middle;
	}

	.date {
		fill: #777;
	}

	.hover {
		stroke: #888;
	}

	.time {
		fill: #ddd;
	}

	.cursor {
		stroke: #fff;
		stroke-width: 2;
	}
</style>
