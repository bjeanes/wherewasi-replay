<script lang="ts">
	import type { SvelteSet } from 'svelte/reactivity';
	import { colourOf } from '#lib/explore.ts';
	import type { Person, Photo } from '#lib/trip.ts';

	let {
		people,
		photos,
		selected,
		matchAll = $bindable(false)
	}: {
		people: Person[];
		photos: Photo[];
		selected: SvelteSet<number>;
		matchAll?: boolean; // only photos with all of those picked, not any of them
	} = $props();

	// Picking a second person again starts from photos of any of them.
	$effect(() => {
		if (selected.size < 2) matchAll = false;
	});

	const ranked = $derived.by(() => {
		const counts: Record<number, number> = {};
		for (const photo of photos) {
			for (const id of photo.pictured) counts[id] = (counts[id] ?? 0) + 1;
		}
		return people
			.filter((person) => counts[person.id])
			.map((person) => ({ person, count: counts[person.id] }))
			.sort((a, b) => b.count - a.count || a.person.name.localeCompare(b.person.name));
	});

	function toggle(id: number) {
		if (selected.has(id)) selected.delete(id);
		else selected.add(id);
	}

	const initials = (name: string) =>
		name
			.split(/\s+/)
			.map((word) => word[0])
			.join('')
			.slice(0, 2);
</script>

<div class="faces" role="group" aria-label="Show photos of">
	{#if selected.size}
		<button class="clear" onclick={() => selected.clear()}>Show everyone</button>
	{/if}
	{#if selected.size > 1}
		<span class="match" role="group" aria-label="Photos with">
			<button aria-pressed={!matchAll} onclick={() => (matchAll = false)}>Any</button>
			<button aria-pressed={matchAll} onclick={() => (matchAll = true)}>All</button>
		</span>
	{/if}
	{#each ranked as { person, count } (person.id)}
		<button
			class="face"
			class:selected={selected.has(person.id)}
			style:--ring={person.traveller ? colourOf(people, person.id) : '#aaa'}
			aria-pressed={selected.has(person.id)}
			aria-label="{person.name}, in {count} {count === 1 ? 'photo' : 'photos'}"
			title="{person.name}, in {count} {count === 1 ? 'photo' : 'photos'}"
			onclick={() => toggle(person.id)}
		>
			{#if person.hasFace}
				<img src="/media/people/{person.id}" alt="" />
			{:else}
				<span>{initials(person.name)}</span>
			{/if}
		</button>
	{/each}
</div>

<style>
	.faces {
		display: flex;
		gap: 6px;
		align-items: center;
		box-sizing: border-box;
		height: 100%;
		padding: 0 8px;
		overflow-x: auto;
		background: #111;
		border-top: 1px solid #222;
	}

	.face {
		flex: none;
		width: 34px;
		height: 34px;
		padding: 0;
		overflow: hidden;
		border: 2px solid transparent;
		border-radius: 50%;
		background: #333;
		color: #ddd;
		font:
			600 12px system-ui,
			sans-serif;
		opacity: 0.55;
		cursor: pointer;
	}

	.face:hover,
	.face:focus-visible,
	.face.selected {
		opacity: 1;
	}

	.face.selected {
		border-color: var(--ring);
	}

	.face img {
		width: 100%;
		height: 100%;
		object-fit: cover;
	}

	.match {
		display: flex;
		flex: none;
		overflow: hidden;
		border-radius: 4px;
	}

	.match button {
		padding: 4px 8px;
		border: 0;
		background: #222;
		color: #999;
		font:
			12px system-ui,
			sans-serif;
		cursor: pointer;
	}

	.match button[aria-pressed='true'] {
		background: #555;
		color: #fff;
	}

	.clear {
		flex: none;
		padding: 4px 8px;
		border: 0;
		border-radius: 4px;
		background: #333;
		color: #ddd;
		font:
			12px system-ui,
			sans-serif;
		cursor: pointer;
	}
</style>
