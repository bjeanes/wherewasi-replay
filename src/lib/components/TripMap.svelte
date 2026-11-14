<script lang="ts">
	import 'maplibre-gl/dist/maplibre-gl.css';
	import { onMount } from 'svelte';
	import type { FeatureCollection } from 'geojson';
	import type { GeoJSONSource, Map as MapLibreMap } from 'maplibre-gl';
	// MapLibre finds its worker relative to its own module, which Vite moves.
	import workerUrl from 'maplibre-gl/dist/maplibre-gl-worker.mjs?url';
	import { colourOf } from '#lib/explore.ts';
	import type { Moment } from '#lib/moment.svelte.ts';
	import type { Trail, TripData } from '#lib/trip.ts';

	let { data, moment }: { data: TripData; moment: Moment } = $props();

	const STYLE = 'https://tiles.openfreemap.org/styles/liberty';
	const PICK_RADIUS_PX = 24;

	let container: HTMLDivElement;
	let map = $state<MapLibreMap>();
	let ready = $state(false);

	const notes = $derived(data.notes.filter((note) => note.place));
	const photos = $derived(data.photos.filter((photo) => photo.place));

	onMount(() => {
		let destroyed = false;

		import('maplibre-gl').then((maplibregl) => {
			if (destroyed) return;
			maplibregl.setWorkerUrl(workerUrl);

			const bounds = new maplibregl.LngLatBounds();
			for (const trail of data.trails) {
				for (const [lng, lat] of trail.points) bounds.extend([lng, lat]);
			}
			for (const { place } of [...notes, ...photos]) {
				if (place) bounds.extend([place.longitude, place.latitude]);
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
							properties: { colour: colourOf(data.people, trail.personId) },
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
					paint: { 'line-color': ['get', 'colour'], 'line-width': 3, 'line-opacity': 0.7 }
				});

				created.addSource('photos', {
					type: 'geojson',
					data: {
						type: 'FeatureCollection',
						features: photos.map((photo) => ({
							type: 'Feature',
							properties: { time: photo.takenAt },
							geometry: {
								type: 'Point',
								coordinates: [photo.place!.longitude, photo.place!.latitude]
							}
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
						features: notes.map((note) => ({
							type: 'Feature',
							properties: {
								time: note.occurredAt,
								face: faceOf(note.personId),
								colour: colourOf(data.people, note.personId)
							},
							geometry: {
								type: 'Point',
								coordinates: [note.place!.longitude, note.place!.latitude]
							}
						}))
					}
				});
				created.addLayer({
					id: 'notes-without-faces',
					type: 'circle',
					source: 'notes',
					filter: ['==', ['get', 'face'], ''],
					paint: {
						'circle-radius': 5,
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
					layout: { 'icon-image': ['get', 'face'], 'icon-allow-overlap': true, 'icon-size': 0.7 }
				});

				created.addSource('now', { type: 'geojson', data: nowFeatures() });
				created.addLayer({
					id: 'now-without-faces',
					type: 'circle',
					source: 'now',
					filter: ['==', ['get', 'face'], ''],
					paint: {
						'circle-radius': 9,
						'circle-color': ['get', 'colour'],
						'circle-stroke-color': '#fff',
						'circle-stroke-width': 3
					}
				});
				created.addLayer({
					id: 'now',
					type: 'symbol',
					source: 'now',
					filter: ['!=', ['get', 'face'], ''],
					layout: { 'icon-image': ['get', 'face'], 'icon-allow-overlap': true, 'icon-size': 1.3 }
				});

				for (const layer of ['notes', 'notes-without-faces', 'photos']) {
					created.on('mouseenter', layer, () => (created.getCanvas().style.cursor = 'pointer'));
					created.on('mouseleave', layer, () => (created.getCanvas().style.cursor = ''));
				}

				created.on('click', (event) => {
					const [feature] = created.queryRenderedFeatures(event.point, {
						layers: ['now', 'now-without-faces', 'notes', 'notes-without-faces', 'photos']
					});
					if (feature?.layer.id.startsWith('now')) return;
					if (feature) {
						moment.set(feature.properties.time, 'map');
						return;
					}
					const time = nearestTrailTime(event.point.x, event.point.y);
					if (time !== undefined) moment.set(time, 'map');
				});

				ready = true;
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
					context.strokeStyle = colourOf(data.people, person.id);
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

			// Of the trail points near the click, the one closest in time to the moment,
			// since a trail can pass the same place weeks apart.
			function nearestTrailTime(x: number, y: number): number | undefined {
				let best: number | undefined;
				for (const trail of data.trails) {
					for (const [lng, lat, time] of trail.points) {
						const point = created.project([lng, lat]);
						if (Math.hypot(point.x - x, point.y - y) > PICK_RADIUS_PX) continue;
						if (best === undefined || Math.abs(time - moment.time) < Math.abs(best - moment.time)) {
							best = time;
						}
					}
				}
				return best;
			}
		});

		return () => {
			destroyed = true;
			map?.remove();
		};
	});

	function faceOf(personId: number | null): string {
		return map?.hasImage(`face-${personId}`) ? `face-${personId}` : '';
	}

	// Where someone was at a time, interpolated between the points either side.
	function positionAt(trail: Trail, time: number): [number, number] | undefined {
		const points = trail.points;
		if (points.length === 0) return undefined;
		if (time <= points[0][2]) return [points[0][0], points[0][1]];
		const last = points[points.length - 1];
		if (time >= last[2]) return [last[0], last[1]];

		let low = 0;
		let high = points.length - 1;
		while (high - low > 1) {
			const middle = (low + high) >> 1;
			if (points[middle][2] <= time) low = middle;
			else high = middle;
		}
		const [lng1, lat1, t1] = points[low];
		const [lng2, lat2, t2] = points[high];
		const share = t2 === t1 ? 0 : (time - t1) / (t2 - t1);
		return [lng1 + (lng2 - lng1) * share, lat1 + (lat2 - lat1) * share];
	}

	function nowFeatures(): FeatureCollection {
		return {
			type: 'FeatureCollection',
			features: data.trails.flatMap((trail) => {
				const position = positionAt(trail, moment.time);
				if (!position) return [];
				return [
					{
						type: 'Feature' as const,
						properties: {
							face: faceOf(trail.personId),
							colour: colourOf(data.people, trail.personId)
						},
						geometry: { type: 'Point' as const, coordinates: position }
					}
				];
			})
		};
	}

	// Since the moment can change on every scroll event, the map catches up once
	// per frame.
	let frame = 0;
	$effect(() => {
		if (!ready || !map) return;
		const time = moment.time;
		const follow = moment.source !== 'map';
		cancelAnimationFrame(frame);
		frame = requestAnimationFrame(() => showMoment(time, follow));
		return () => cancelAnimationFrame(frame);
	});

	function showMoment(time: number, follow: boolean) {
		if (!map) return;
		const features = nowFeatures();
		(map.getSource('now') as GeoJSONSource).setData(features);
		if (!follow || map.isMoving()) return;

		// Only people whose trail spans the moment, rather than those waiting at
		// their first point or resting at their last.
		const travelling = data.trails.filter(
			(trail) =>
				trail.points.length && trail.points[0][2] <= time && time <= trail.points.at(-1)![2]
		);
		const positions = (travelling.length ? travelling : data.trails)
			.map((trail) => positionAt(trail, time))
			.filter((position) => position !== undefined);
		if (positions.length === 0) return;
		const centre: [number, number] = [
			positions.reduce((sum, [lng]) => sum + lng, 0) / positions.length,
			positions.reduce((sum, [, lat]) => sum + lat, 0) / positions.length
		];

		const point = map.project(centre);
		const canvas = map.getCanvas();
		const margin = Math.min(canvas.clientWidth, canvas.clientHeight) * 0.15;
		const inView =
			point.x > margin &&
			point.y > margin &&
			point.x < canvas.clientWidth - margin &&
			point.y < canvas.clientHeight - margin;
		if (!inView) map.easeTo({ center: centre, duration: 500 });
	}
</script>

<div class="map" bind:this={container}></div>

<ul class="legend">
	{#each data.people.filter( (person) => data.trails.some((trail) => trail.personId === person.id) ) as person (person.id)}
		<li>
			<span class="swatch" style:background={colourOf(data.people, person.id)}></span>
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
</style>
