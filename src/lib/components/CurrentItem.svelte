<script lang="ts">
	import TweetLink from './TweetLink.svelte';
	import { colourOf, currentIndex, formatTime, type Item } from '#lib/explore.ts';
	import type { Moment } from '#lib/moment.svelte.ts';
	import type { Person } from '#lib/trip.ts';

	let {
		items,
		people,
		moment,
		immichUrl,
		onopen
	}: {
		items: Item[];
		people: Person[];
		moment: Moment;
		immichUrl: string;
		onopen: (index: number) => void;
	} = $props();

	const PREVIEW_AFTER_MS = 250;

	const index = $derived(currentIndex(items, moment));
	const item = $derived(index === -1 ? undefined : items[index]);
	const photoId = $derived(item?.kind === 'photo' ? item.photo.id : undefined);
	const caption = $derived(item?.kind === 'photo' ? item.photo.caption : null);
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

	let copied = $state<{ id: string; ok: boolean }>();
	let copiedTimer: ReturnType<typeof setTimeout> | undefined;
	async function copy(id: string) {
		let ok = true;
		try {
			await navigator.clipboard.writeText(id);
		} catch {
			// writeText rejects outside a secure context, or without permission.
			ok = false;
		}
		copied = { id, ok };
		clearTimeout(copiedTimer);
		copiedTimer = setTimeout(() => (copied = undefined), 1500);
	}

	const hide = (event: Event) =>
		((event.currentTarget as HTMLImageElement).style.visibility = 'hidden');
</script>

{#if item}
	<div class="current">
		{#if item.kind === 'photo' && item.photo.kind === 'video'}
			<!-- The video's own controls take the place of opening it full screen. -->
			{#key item.photo.id}
				<span class="frame">
					<img src="/media/photos/{item.photo.id}/thumbnail" alt="" onerror={hide} />
					{#if previewFor === item.photo.id}
						<!-- svelte-ignore a11y_media_has_caption (home videos don't have captions) -->
						<video
							controls
							preload="metadata"
							poster="/media/photos/{item.photo.id}/preview"
							src="/media/photos/{item.photo.id}/video"
						></video>
					{/if}
				</span>
			{/key}
		{:else}
			<button
				class="open"
				onclick={() => onopen(index)}
				aria-label="Open {item.kind === 'photo' ? 'photo' : 'note'} from {formatTime(
					item.time,
					item.timeZone
				)}"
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
			</button>
		{/if}
		{#if caption}
			<p class="said" style:border-color={colourOf(people, caption.personId)}>
				{caption.body}
				<span class="author">{nameOf(caption.personId)}</span>
			</p>
		{/if}
		<p class="caption">
			<span class="when">
				{formatTime(item.time, item.timeZone)}
				{#if pictured.length}· {pictured.join(', ')}{/if}
			</span>
			{#if item.kind === 'photo'}
				<button
					class="id"
					aria-label="Copy photo ID {item.photo.id.slice(0, 8)}"
					onclick={() => copy(item.photo.id)}
				>
					<span aria-live="polite">
						{#if copied?.id === item.photo.id}
							{copied.ok ? 'copied' : 'copy failed'}
						{:else}
							{item.photo.id.slice(0, 8)}
						{/if}
					</span>
				</button>
				<!-- eslint-disable-next-line svelte/no-navigation-without-resolve -- it's Immich's page -->
				<a href="{immichUrl}/photos/{item.photo.id}" target="_blank" rel="noreferrer">
					Open in Immich
				</a>
				{#if caption?.tweetId}<TweetLink id={caption.tweetId} />{/if}
			{:else if item.note.tweetId}
				<TweetLink id={item.note.tweetId} />
			{/if}
		</p>
	</div>
{/if}

<style>
	.current {
		display: flex;
		flex-direction: column;
		box-sizing: border-box;
		height: 100%;
		padding: 8px;
		overflow: hidden;
		background: #000;
		color: #ccc;
	}

	.open {
		display: flex;
		flex: 1;
		min-height: 0;
		padding: 0;
		border: 0;
		background: none;
		cursor: zoom-in;
	}

	.frame {
		position: relative;
		display: block;
		flex: 1;
	}

	.frame img,
	.frame video {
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

	.said {
		flex: none;
		max-height: 30%;
		margin: 6px 0 0;
		padding: 8px 12px;
		overflow: auto;
		border-left: 6px solid;
		background: #f4f1ea;
		color: #222;
		font:
			15px/1.4 system-ui,
			sans-serif;
	}

	.said .author {
		display: inline;
		margin: 0 0 0 8px;
	}

	.author {
		display: block;
		margin-top: 8px;
		color: #666;
		font-size: 13px;
	}

	.caption {
		display: flex;
		flex: none;
		gap: 10px;
		align-items: baseline;
		margin: 6px 0 0;
		font:
			12px system-ui,
			sans-serif;
	}

	.when {
		flex: 1;
	}

	.id {
		padding: 0;
		border: 0;
		background: none;
		color: #888;
		font:
			11px ui-monospace,
			monospace;
		white-space: nowrap;
		cursor: copy;
	}

	a {
		color: #8ab4f8;
		white-space: nowrap;
	}
</style>
