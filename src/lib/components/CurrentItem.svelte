<script lang="ts">
	import { colourOf, formatTime, nearestIndex, type Item } from '#lib/explore.ts';
	import type { Moment } from '#lib/moment.svelte.ts';
	import type { Person } from '#lib/trip.ts';

	let {
		items,
		people,
		moment,
		onopen
	}: { items: Item[]; people: Person[]; moment: Moment; onopen: (index: number) => void } =
		$props();

	const PREVIEW_AFTER_MS = 250;

	const index = $derived(items.length ? nearestIndex(items, moment.time) : -1);
	const item = $derived(index === -1 ? undefined : items[index]);
	const photoId = $derived(item?.kind === 'photo' ? item.photo.id : undefined);
	const nameOf = (id: number | null) => people.find((person) => person.id === id)?.name;
	const pictured = $derived(
		item?.kind === 'photo'
			? item.photo.pictured
					.map(nameOf)
					.filter((name) => name !== undefined)
					.sort()
			: []
	);

	// The thumbnail is usually cached already, so it shows straight away. The
	// preview is only fetched once the item has stayed current for a moment, so
	// that scrolling past tiles doesn't request a preview for each of them.
	let previewFor = $state<string>();
	$effect(() => {
		const id = photoId;
		previewFor = undefined;
		if (!id) return;
		const timer = setTimeout(() => (previewFor = id), PREVIEW_AFTER_MS);
		return () => clearTimeout(timer);
	});

	const hide = (event: Event) =>
		((event.currentTarget as HTMLImageElement).style.visibility = 'hidden');
</script>

{#if item}
	<button
		class="current"
		onclick={() => onopen(index)}
		aria-label="Open {item.kind === 'photo' ? 'photo' : 'note'} from {formatTime(item.time)}"
	>
		{#if item.kind === 'photo'}
			{#key item.photo.id}
				<span class="frame">
					<img src="/media/photos/{item.photo.id}/thumbnail" alt="" onerror={hide} />
					{#if previewFor === item.photo.id}
						<img
							class="preview"
							src="/media/photos/{item.photo.id}/preview"
							alt=""
							onerror={hide}
						/>
					{/if}
				</span>
			{/key}
		{:else}
			<span class="note" style:border-color={colourOf(people, item.note.personId)}>
				{item.note.body}
				<span class="author">{nameOf(item.note.personId)}</span>
			</span>
		{/if}
		<span class="caption">
			{formatTime(item.time)}
			{#if pictured.length}· {pictured.join(', ')}{/if}
		</span>
	</button>
{/if}

<style>
	.current {
		display: flex;
		flex-direction: column;
		width: 100%;
		height: 100%;
		padding: 8px;
		overflow: hidden;
		border: 0;
		background: #000;
		color: #ccc;
		cursor: zoom-in;
	}

	.frame {
		position: relative;
		display: block;
		flex: 1;
		min-height: 0;
	}

	.frame img {
		position: absolute;
		inset: 0;
		width: 100%;
		height: 100%;
		object-fit: contain;
	}

	.note {
		display: block;
		flex: 1;
		min-height: 0;
		padding: 16px;
		overflow: auto;
		border-left: 6px solid;
		background: #f4f1ea;
		color: #222;
		font:
			16px/1.4 system-ui,
			sans-serif;
		text-align: left;
	}

	.author {
		display: block;
		margin-top: 8px;
		color: #666;
		font-size: 13px;
	}

	.caption {
		display: block;
		margin-top: 6px;
		font:
			12px system-ui,
			sans-serif;
		text-align: left;
	}
</style>
