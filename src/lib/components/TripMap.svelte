<script lang="ts">
	import 'maplibre-gl/dist/maplibre-gl.css';
	import { onMount } from 'svelte';
	import type { Map as MapLibreMap } from 'maplibre-gl';
	// MapLibre finds its worker relative to its own module, which Vite moves.
	import workerUrl from 'maplibre-gl/dist/maplibre-gl-worker.mjs?url';
	import type { TripData } from '#lib/trip.ts';

	let { data }: { data: TripData } = $props();

	const STYLE = 'https://tiles.openfreemap.org/styles/liberty';
	const COLOURS = ['#e4572e', '#17a398', '#7d5ba6', '#f2a541', '#2e86ab', '#76b041'];

	let container: HTMLDivElement;
	const colourOf = (personId: number | null) => {
		const index = data.people.findIndex((person) => person.id === personId);
		return index === -1 ? '#666' : COLOURS[index % COLOURS.length];
	};

	onMount(() => {
		let map: MapLibreMap | undefined;
		let destroyed = false;

		import('maplibre-gl').then((maplibregl) => {
			if (destroyed) return;
			maplibregl.setWorkerUrl(workerUrl);

			const bounds = new maplibregl.LngLatBounds();
			for (const trail of data.trails) {
				for (const [lng, lat] of trail.points) bounds.extend([lng, lat]);
			}
			for (const { longitude, latitude } of [...data.notes, ...data.photos]) {
				bounds.extend([longitude, latitude]);
			}

			const created = new maplibregl.Map({
				container,
				style: STYLE,
				bounds: bounds.isEmpty() ? undefined : bounds,
				fitBoundsOptions: { padding: 40 }
			});
			map = created;
			created.addControl(new maplibregl.NavigationControl(), 'top-right');

			created.on('load', async () => {
				created.addSource('trails', {
					type: 'geojson',
					data: {
						type: 'FeatureCollection',
						features: data.trails.map((trail) => ({
							type: 'Feature',
							properties: { colour: colourOf(trail.personId) },
							geometry: {
								type: 'LineString',
								coordinates: trail.points.map(([lng, lat]) => [lng, lat])
							}
						}))
					}
				});
				created.addLayer({
					id: 'trails',
					type: 'line',
					source: 'trails',
					layout: { 'line-join': 'round', 'line-cap': 'round' },
					paint: { 'line-color': ['get', 'colour'], 'line-width': 3, 'line-opacity': 0.8 }
				});

				created.addSource('photos', {
					type: 'geojson',
					data: {
						type: 'FeatureCollection',
						features: data.photos.map((photo) => ({
							type: 'Feature',
							properties: { id: photo.id, takenAt: photo.takenAt },
							geometry: { type: 'Point', coordinates: [photo.longitude, photo.latitude] }
						}))
					}
				});
				created.addLayer({
					id: 'photos',
					type: 'circle',
					source: 'photos',
					paint: {
						'circle-radius': 4,
						'circle-color': '#fff',
						'circle-stroke-color': '#333',
						'circle-stroke-width': 1.5
					}
				});

				await Promise.all(data.people.filter((person) => person.hasFace).map(addFaceMarker));
				if (destroyed) return;

				created.addSource('notes', {
					type: 'geojson',
					data: {
						type: 'FeatureCollection',
						features: data.notes.map((note) => ({
							type: 'Feature',
							properties: {
								body: note.body,
								occurredAt: note.occurredAt,
								face: created.hasImage(`face-${note.personId}`) ? `face-${note.personId}` : '',
								colour: colourOf(note.personId)
							},
							geometry: { type: 'Point', coordinates: [note.longitude, note.latitude] }
						}))
					}
				});
				created.addLayer({
					id: 'notes-without-faces',
					type: 'circle',
					source: 'notes',
					filter: ['==', ['get', 'face'], ''],
					paint: {
						'circle-radius': 6,
						'circle-color': ['get', 'colour'],
						'circle-stroke-color': '#fff',
						'circle-stroke-width': 2
					}
				});
				created.addLayer({
					id: 'notes',
					type: 'symbol',
					source: 'notes',
					filter: ['!=', ['get', 'face'], ''],
					layout: { 'icon-image': ['get', 'face'], 'icon-allow-overlap': true }
				});

				for (const layer of ['notes', 'notes-without-faces', 'photos']) {
					created.on('mouseenter', layer, () => (created.getCanvas().style.cursor = 'pointer'));
					created.on('mouseleave', layer, () => (created.getCanvas().style.cursor = ''));
				}
				created.on('click', ['notes', 'notes-without-faces'], (event) => {
					const feature = event.features?.[0];
					if (!feature || feature.geometry.type !== 'Point') return;
					const content = document.createElement('div');
					content.className = 'popup';
					const body = document.createElement('p');
					body.textContent = feature.properties.body;
					const when = document.createElement('time');
					when.textContent = formatTime(feature.properties.occurredAt);
					content.append(body, when);
					new maplibregl.Popup({ maxWidth: '280px' })
						.setLngLat(feature.geometry.coordinates as [number, number])
						.setDOMContent(content)
						.addTo(created);
				});
				created.on('click', 'photos', (event) => {
					const feature = event.features?.[0];
					if (!feature || feature.geometry.type !== 'Point') return;
					const content = document.createElement('div');
					content.className = 'popup';
					const image = document.createElement('img');
					image.src = `/media/photos/${encodeURIComponent(feature.properties.id)}/thumbnail`;
					image.alt = '';
					const when = document.createElement('time');
					when.textContent = formatTime(feature.properties.takenAt);
					content.append(image, when);
					new maplibregl.Popup({ maxWidth: '280px' })
						.setLngLat(feature.geometry.coordinates as [number, number])
						.setDOMContent(content)
						.addTo(created);
				});
			});

			async function addFaceMarker(person: { id: number }) {
				try {
					const response = await fetch(`/media/people/${person.id}`);
					if (!response.ok) return;
					const bitmap = await createImageBitmap(await response.blob());
					const size = 64;
					const side = Math.min(bitmap.width, bitmap.height);
					const canvas = new OffscreenCanvas(size, size);
					const context = canvas.getContext('2d')!;
					context.beginPath();
					context.arc(size / 2, size / 2, size / 2 - 4, 0, Math.PI * 2);
					context.save();
					context.clip();
					context.drawImage(
						bitmap,
						(bitmap.width - side) / 2,
						(bitmap.height - side) / 2,
						side,
						side,
						0,
						0,
						size,
						size
					);
					context.restore();
					context.lineWidth = 4;
					context.strokeStyle = colourOf(person.id);
					context.stroke();
					bitmap.close();
					if (!destroyed) {
						created.addImage(`face-${person.id}`, context.getImageData(0, 0, size, size), {
							pixelRatio: 2
						});
					}
				} catch (error) {
					console.warn(`Couldn't load the face for person ${person.id}`, error);
				}
			}
		});

		return () => {
			destroyed = true;
			map?.remove();
		};
	});

	function formatTime(milliseconds: number): string {
		return new Date(milliseconds).toLocaleString('en-AU', {
			timeZone: 'UTC',
			dateStyle: 'medium',
			timeStyle: 'short'
		});
	}
</script>

<div class="map" bind:this={container}></div>

<ul class="legend">
	{#each data.people as person (person.id)}
		<li>
			<span class="swatch" style:background={colourOf(person.id)}></span>
			{person.name}
		</li>
	{/each}
</ul>

<style>
	.map {
		position: absolute;
		inset: 0;
	}

	.legend {
		position: absolute;
		left: 12px;
		bottom: 24px;
		margin: 0;
		padding: 8px 12px;
		list-style: none;
		background: rgb(255 255 255 / 0.9);
		border-radius: 6px;
		font:
			13px/1.6 system-ui,
			sans-serif;
	}

	.swatch {
		display: inline-block;
		width: 10px;
		height: 10px;
		margin-right: 6px;
		border-radius: 50%;
	}

	:global(.popup img) {
		display: block;
		max-width: 100%;
		border-radius: 4px;
	}

	:global(.popup p) {
		margin: 0 0 4px;
	}

	:global(.popup time) {
		color: #666;
		font-size: 12px;
	}
</style>
