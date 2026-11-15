<script lang="ts">
	import { onMount } from 'svelte';
	import { colourOf, formatTime, type Item } from '#lib/explore.ts';
	import type { Person } from '#lib/trip.ts';
	import TweetLink from './TweetLink.svelte';

	let {
		item,
		people,
		onclose,
		onstep
	}: { item: Item; people: Person[]; onclose: () => void; onstep: (by: number) => void } = $props();

	let dialog: HTMLDialogElement;
	onMount(() => dialog.showModal());

	function onkeydown(event: KeyboardEvent) {
		if (event.key === 'ArrowRight') onstep(1);
		if (event.key === 'ArrowLeft') onstep(-1);
	}
</script>

<dialog
	bind:this={dialog}
	aria-label="Preview"
	oncancel={(event) => (event.preventDefault(), onclose())}
	onclick={(event) => event.target === dialog && onclose()}
	{onkeydown}
>
	<figure>
		{#if item.kind === 'photo' && item.photo.kind === 'video'}
			{#key item.photo.id}
				<!-- svelte-ignore a11y_media_has_caption (home videos don't have captions) -->
				<video
					controls
					autoplay
					poster="/media/photos/{item.photo.id}/preview"
					src="/media/photos/{item.photo.id}/video"
				></video>
			{/key}
		{:else if item.kind === 'photo'}
			<img
				class:captioned={item.photo.caption}
				src="/media/photos/{item.photo.id}/preview"
				alt=""
			/>
			{#if item.photo.caption}
				<blockquote class="said" style:border-color={colourOf(people, item.photo.caption.personId)}>
					{item.photo.caption.body}
					<footer>
						{people.find((person) => person.id === item.photo.caption?.personId)?.name}
					</footer>
				</blockquote>
			{/if}
		{:else}
			<blockquote style:border-color={colourOf(people, item.note.personId)}>
				{item.note.body}
				<footer>{people.find((person) => person.id === item.note.personId)?.name}</footer>
			</blockquote>
		{/if}
		<figcaption>
			{formatTime(item.time, item.timeZone)}
			{#if item.kind === 'note' && item.note.tweetId}
				· <TweetLink id={item.note.tweetId} />
			{/if}
		</figcaption>
	</figure>
	<button class="step previous" aria-label="Previous" onclick={() => onstep(-1)}>‹</button>
	<button class="step next" aria-label="Next" onclick={() => onstep(1)}>›</button>
	<button class="close" aria-label="Close" onclick={onclose}>×</button>
</dialog>

<style>
	dialog {
		width: 100vw;
		max-width: none;
		height: 100dvh;
		max-height: none;
		margin: 0;
		padding: 0;
		border: 0;
		background: rgb(0 0 0 / 0.85);
	}

	dialog[open] {
		display: grid;
		place-items: center;
	}

	figure {
		margin: 0;
		max-width: 90vw;
		color: #ddd;
		font:
			13px system-ui,
			sans-serif;
		text-align: center;
	}

	img,
	video {
		max-width: 90vw;
		max-height: 82dvh;
		border-radius: 4px;
	}

	blockquote {
		max-width: 40em;
		margin: 0;
		padding: 24px;
		border-left: 6px solid;
		background: #f4f1ea;
		color: #222;
		font-size: 18px;
		text-align: left;
	}

	img.captioned {
		max-height: 60dvh;
	}

	blockquote.said {
		margin: 8px auto 0;
		padding: 10px 16px;
		font-size: 15px;
	}

	blockquote footer {
		margin-top: 12px;
		color: #666;
		font-size: 13px;
	}

	button {
		position: fixed;
		padding: 12px 16px;
		border: 0;
		background: none;
		color: #fff;
		font-size: 40px;
		cursor: pointer;
	}

	.step {
		top: 50%;
	}

	.previous {
		left: 8px;
	}

	.next {
		right: 8px;
	}

	.close {
		top: 8px;
		right: 8px;
	}
</style>
