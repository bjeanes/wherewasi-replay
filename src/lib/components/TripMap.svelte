<script lang="ts">
	import 'maplibre-gl/dist/maplibre-gl.css';
	import { onMount } from 'svelte';
	import type { Feature, FeatureCollection, Point } from 'geojson';
	import type { GeoJSONSource, LngLatLike, Map as MapLibreMap } from 'maplibre-gl';
	// MapLibre finds its worker relative to its own module, which Vite moves.
	import workerUrl from 'maplibre-gl/dist/maplibre-gl-worker.mjs?url';
	import { colourOf, currentIndex, keyOf, noteOf, placeOf, type Item } from '#lib/explore.ts';
	import type { Moment } from '#lib/moment.svelte.ts';
	import { distanceKm } from '#lib/geo.ts';
	import {
		framingBox,
		groupPositionAt,
		ownPositionAt,
		segments,
		sightings,
		whereEveryoneWas,
		type Box,
		type Position
	} from '#lib/track.ts';
	import type { Note, TripData } from '#lib/trip.ts';

	let { data, items, moment }: { data: TripData; items: Item[]; moment: Moment } = $props();

	const STYLE = 'https://tiles.openfreemap.org/styles/liberty';
	const TRACK_COLOUR = '#3b6ea5';
	const PICK_RADIUS_PX = 12;
	const SNAP_RADIUS_PX = 40;
	const DOUBLE_CLICK_MS = 300;
	const FACE_SPACING_PX = 26;
	const SELECTED_WITHIN_MS = 2 * 60 * 60 * 1000;
	const NOTES_WITHIN_MS = 60 * 60 * 1000; // either side of the moment, for speech bubbles
	const BUBBLE_ABOVE_PX = 18; // clear of a face pin
	const BUBBLE_MAX_PX = 220;
	const GLIDE_MS = 500;
	// Closer together in time than this, pins glide through the moments in
	// between, following the track, rather than straight to where they end up.
	const GLIDE_THROUGH_MS = 6 * 60 * 60 * 1000;
	const FLY_BEYOND_KM = 500; // shorter moves ease, panning and zooming together
	const MIN_FRAME_DEGREES = 0.04; // about 4 km
	const LOOSEN = 0.25; // of the box's size, added on each side
	const MAX_ZOOM = 15;

	let container: HTMLDivElement;
	let map = $state<MapLibreMap>();
	let ready = $state(false);
	const captionedBy = $derived(
		new Map(data.photos.flatMap((photo) => (photo.caption ? [[photo.caption.id, photo.id]] : [])))
	);

	const travellers = $derived(
		data.people.filter((person) => data.fixes.some((fix) => fix.personId === person.id))
	);
	const sighted = $derived(sightings(data.fixes, data.photos));
	// The items being shown that can be pinned on the map.
	const located = $derived(items.filter((item) => placeOf(item)));

	onMount(() => {
		let destroyed = false;

		import('maplibre-gl').then((maplibregl) => {
			if (destroyed) return;
			maplibregl.setWorkerUrl(workerUrl);

			const bounds = new maplibregl.LngLatBounds();
			for (const fix of data.fixes) bounds.extend([fix.longitude, fix.latitude]);

			const created = new maplibregl.Map({
				container,
				style: STYLE,
				bounds: bounds.isEmpty() ? undefined : bounds,
				fitBoundsOptions: { padding: 40 },
				attributionControl: {
					customAttribution: 'Place names from <a href="https://www.geonames.org/">GeoNames</a>'
				}
			});
			map = created;
			created.addControl(new maplibregl.NavigationControl(), 'top-right');

			created.on('load', async () => {
				created.addSource('track', {
					type: 'geojson',
					data: {
						type: 'Feature',
						properties: {},
						geometry: { type: 'MultiLineString', coordinates: segments(data.fixes) }
					}
				});
				created.addLayer({
					id: 'track',
					type: 'line',
					source: 'track',
					layout: { 'line-join': 'round', 'line-cap': 'round' },
					paint: { 'line-color': TRACK_COLOUR, 'line-width': 2.5, 'line-opacity': 0.6 }
				});

				created.addSource('fixes', {
					type: 'geojson',
					data: points(
						data.fixes.map((fix) => ({
							position: [fix.longitude, fix.latitude],
							properties: {
								time: fix.time,
								colour: fix.personId === null ? '#888' : colourOf(data.people, fix.personId)
							}
						}))
					)
				});
				created.addLayer({
					id: 'fixes',
					type: 'circle',
					source: 'fixes',
					paint: {
						'circle-radius': 3,
						'circle-color': ['get', 'colour'],
						'circle-stroke-color': '#fff',
						'circle-stroke-width': 1
					}
				});

				created.addSource('notes', {
					type: 'geojson',
					data: points(
						data.notes
							.filter((note) => note.place)
							.map((note) => ({
								position: [note.place!.longitude, note.place!.latitude],
								properties: {
									time: note.occurredAt,
									key: captionedBy.has(note.id)
										? `photo:${captionedBy.get(note.id)}`
										: `note:${note.id}`,
									colour: colourOf(data.people, note.personId)
								}
							}))
					)
				});
				created.addLayer({
					id: 'notes',
					type: 'circle',
					source: 'notes',
					paint: {
						'circle-radius': 5,
						'circle-color': ['get', 'colour'],
						'circle-stroke-color': '#fff',
						'circle-stroke-width': 2
					}
				});

				await Promise.all(
					data.people
						.filter((person) => person.hasFace && (person.traveller || sighted.has(person.id)))
						.map(addFaceMarker)
				);
				if (destroyed) return;

				for (const id of ['selected', 'now']) {
					created.addSource(id, { type: 'geojson', data: points([]) });
					created.addLayer({
						id: `${id}-dots`,
						type: 'circle',
						source: id,
						filter: ['==', ['get', 'face'], ''],
						paint: {
							'circle-radius': ['get', 'radius'],
							'circle-color': ['get', 'colour'],
							'circle-stroke-color': '#fff',
							'circle-stroke-width': 3
						}
					});
					created.addLayer({
						id: `${id}-faces`,
						type: 'symbol',
						source: id,
						filter: ['!=', ['get', 'face'], ''],
						layout: {
							'icon-image': ['get', 'face'],
							'icon-offset': ['get', 'offset'],
							'icon-allow-overlap': true
						}
					});
				}

				for (const layer of ['notes', 'fixes']) {
					created.on('mouseenter', layer, () => (created.getCanvas().style.cursor = 'pointer'));
					created.on('mouseleave', layer, () => (created.getCanvas().style.cursor = ''));
				}

				created.on('dblclick', () => clearTimeout(snapTimer));
				created.on('click', (event) => {
					const { x, y } = event.point;
					const box: [[number, number], [number, number]] = [
						[x - PICK_RADIUS_PX, y - PICK_RADIUS_PX],
						[x + PICK_RADIUS_PX, y + PICK_RADIUS_PX]
					];
					const nearby = created.queryRenderedFeatures(box, { layers: ['notes', 'fixes'] });
					if (nearby.length === 0) {
						// Unless it turns out to be the start of a double-click to zoom in.
						clearTimeout(snapTimer);
						snapTimer = setTimeout(() => snapToItem(x, y), DOUBLE_CLICK_MS);
						return;
					}
					// A place can be passed weeks apart, so take the visit nearest the moment.
					const away = (feature: (typeof nearby)[number]) =>
						Math.abs((feature.properties.time as number) - moment.time);
					const chosen = nearby.reduce((best, feature) =>
						away(feature) < away(best) ? feature : best
					);
					moment.set(chosen.properties.time, 'map', chosen.properties.key);
				});

				// Catches up with a moment that changed while the map was moving. Moves
				// the reader makes have an `originalEvent`. Those are left alone.
				created.on('movestart', (event) => {
					if (event.originalEvent) readerMoving = true;
				});
				created.on('moveend', (event) => {
					if (event.originalEvent) {
						readerMoving = false;
						return;
					}
					heading = undefined;
					if (!readerMoving && followTime !== undefined && followTime !== headingFor) {
						showMoment(followTime, true);
					}
				});

				created.on('move', () => view++);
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
		});

		return () => {
			destroyed = true;
			cancelAnimationFrame(glideFrame);
			clearTimeout(snapTimer);
			map?.remove();
			map = undefined;
		};
	});

	// Where each item was: its own location, or else where the group was.
	const itemPositions = $derived(
		items.map((item) => {
			const place = placeOf(item);
			return place
				? ([place.longitude, place.latitude] as Position)
				: groupPositionAt(data.fixes, item.time);
		})
	);

	// Clicking away from the track goes to a photo or note taken near there:
	// whichever is closest in time to the moment, among those near the click,
	// or else the nearest one anywhere.
	let snapTimer: ReturnType<typeof setTimeout> | undefined;

	function snapToItem(x: number, y: number) {
		if (!map) return;
		let nearest: { index: number; px: number } | undefined;
		let chosen: number | undefined;
		itemPositions.forEach((position, index) => {
			if (!position) return;
			const point = map!.project(position as LngLatLike);
			const px = Math.hypot(point.x - x, point.y - y);
			if (!nearest || px < nearest.px) nearest = { index, px };
			if (px > SNAP_RADIUS_PX) return;
			const away = (other: number) => Math.abs(items[other].time - moment.time);
			if (chosen === undefined || away(index) < away(chosen)) chosen = index;
		});
		const index = chosen ?? nearest?.index;
		if (index === undefined) return;
		moment.set(items[index].time, 'map', keyOf(items[index]));
	}

	function points(
		entries: { position: [number, number]; properties: Record<string, unknown> }[]
	): FeatureCollection<Point> {
		return {
			type: 'FeatureCollection',
			features: entries.map(({ position, properties }): Feature<Point> => ({
				type: 'Feature',
				properties,
				geometry: { type: 'Point', coordinates: position }
			}))
		};
	}

	function faceOf(personId: number | null): string {
		return map?.hasImage(`face-${personId}`) ? `face-${personId}` : '';
	}

	// Travellers the map can't place at the moment, listed as somewhere.
	let unplaced = $state<number[]>([]);

	interface Bubble {
		key: string;
		time: number;
		body: string;
		author: string;
		colour: string;
		position: Position;
		current: boolean;
		fade: number; // 0 at the moment, 1 at the edge of the window
	}

	// Bumped whenever the map moves, so that bubbles follow their places.
	let view = $state(0);

	// Notes written around the moment, each where it was written: its own
	// location, or else where its author or the group was at the time. Only
	// each author's closest note to the moment is shown.
	const bubbles = $derived.by((): Bubble[] => {
		const time = moment.time;
		const closest: Record<string, { item: Item; note: Note }> = {};
		for (const item of items) {
			const note = noteOf(item);
			if (!note || Math.abs(item.time - time) > NOTES_WITHIN_MS) continue;
			const author = String(note.personId);
			const best = closest[author];
			if (!best || Math.abs(item.time - time) < Math.abs(best.item.time - time)) {
				closest[author] = { item, note };
			}
		}
		return Object.values(closest).flatMap(({ item, note }) => {
			const written = item.time;
			const position: Position | undefined = note.place
				? [note.place.longitude, note.place.latitude]
				: (note.personId !== null && ownPositionAt(sighted.get(note.personId) ?? [], written)) ||
					groupPositionAt(data.fixes, written);
			if (!position) return [];
			const key = keyOf(item);
			return [
				{
					key,
					time: written,
					body: note.body,
					author: data.people.find((person) => person.id === note.personId)?.name ?? 'Someone',
					colour: colourOf(data.people, note.personId),
					position,
					current: moment.item === key,
					fade: Math.abs(written - time) / NOTES_WITHIN_MS
				}
			];
		});
	});

	// Roughly how much room a bubble's text takes, to keep bubbles apart.
	function bubbleSize(body: string): { width: number; height: number } {
		const width = Math.min(BUBBLE_MAX_PX, body.length * 7 + 24);
		const lines = Math.min(4, Math.ceil((body.length * 7) / (BUBBLE_MAX_PX - 24)));
		return { width, height: 14 + lines * 18 };
	}

	// Where each bubble goes on screen, its bottom centre just above its place.
	// One that would cover an earlier one moves above it.
	const placedBubbles = $derived.by(() => {
		void view;
		if (!map || !ready) return [];
		const placed: (Bubble & { x: number; y: number; width: number; height: number })[] = [];
		for (const bubble of [...bubbles].sort((a, b) => a.time - b.time)) {
			const { x, y } = map.project(bubble.position as LngLatLike);
			const size = bubbleSize(bubble.body);
			let bottom = y - BUBBLE_ABOVE_PX;
			const covers = (other: (typeof placed)[number]) =>
				Math.abs(other.x - x) < (other.width + size.width) / 2 &&
				bottom > other.y - other.height - 4 &&
				bottom - size.height < other.y + 4;
			for (let moved = true; moved;) {
				const other = placed.find(covers);
				moved = other !== undefined;
				if (other) bottom = other.y - other.height - 6;
			}
			placed.push({ ...bubble, ...size, x, y: bottom });
		}
		return placed;
	});

	// Everyone where the map can place them, with anyone close together sharing
	// a pin of side-by-side faces.
	function nowPins(time: number) {
		const group = groupPositionAt(data.fixes, time);
		const { groups, somewhere } = whereEveryoneWas(
			sighted,
			travellers.map((person) => person.id),
			time,
			group
		);
		if (somewhere.join() !== unplaced.join()) unplaced = somewhere;
		// Someone outside the legend only gets a pin if their face says who it is.
		const pinned = (id: number) => travellers.some((person) => person.id === id) || faceOf(id);
		const pins = groups.flatMap(({ keys, position }) =>
			keys.filter(pinned).map((id, index, kept) => ({
				key: id,
				position,
				properties: {
					face: faceOf(id),
					offset: [(index - (kept.length - 1) / 2) * FACE_SPACING_PX, 0],
					colour: colourOf(data.people, id),
					radius: 8
				}
			}))
		);
		return { pins, group, groups };
	}

	// What to frame for the current item: the people it's about, where the map
	// can place them, or else wherever its photo was taken. Failing either,
	// everyone, which on a day we were apart takes in all of us.
	function framingFor(time: number, groups: ReturnType<typeof nowPins>['groups']) {
		const item = items[currentIndex(items, { time, item: moment.item })];
		const recent = item && Math.abs(item.time - time) <= SELECTED_WITHIN_MS;
		const people = !recent ? [] : item.kind === 'note' ? [item.note.personId] : item.photo.pictured;
		const place = !recent ? null : placeOf(item);
		const spot: Position | undefined = place ? [place.longitude, place.latitude] : undefined;

		let focus = groups.filter(({ keys }) => keys.some((key) => people.includes(key)));
		if (focus.length === 0 && spot) {
			focus = groups.filter(
				({ position: [longitude, latitude] }) => distanceKm({ longitude, latitude }, place!) <= 30
			);
		}
		if (focus.length === 0) focus = groups;

		const boxes: Box[] = focus.flatMap(({ keys, position }) => [
			[position, position] as Box,
			// Only for those whose own fixes place them now. Someone assumed to be
			// with the group may last have been seen in another city.
			...keys.flatMap((key): Box[] => {
				const fixes = sighted.get(key) ?? [];
				const own = ownPositionAt(fixes, time) && framingBox(fixes, time);
				return own ? [own] : [];
			})
		]);
		if (spot) boxes.push([spot, spot]);
		if (boxes.length === 0) return framingBox(data.fixes, time);
		return boxes.reduce((a, b) => [
			[Math.min(a[0][0], b[0][0]), Math.min(a[0][1], b[0][1])],
			[Math.max(a[1][0], b[1][0]), Math.max(a[1][1], b[1][1])]
		]);
	}

	function selectedPin(time: number) {
		if (located.length === 0) return [];
		const item = located[currentIndex(located, { time, item: moment.item })];
		if (Math.abs(item.time - time) > SELECTED_WITHIN_MS) return [];
		const place = placeOf(item)!;
		const personId = item.kind === 'note' ? item.note.personId : null;
		return [
			{
				position: [place.longitude, place.latitude] as [number, number],
				properties: {
					face: item.kind === 'note' ? faceOf(personId) : '',
					offset: [0, 0],
					colour: item.kind === 'note' ? colourOf(data.people, personId) : '#fff',
					radius: item.kind === 'note' ? 9 : 7
				}
			}
		];
	}

	// Since the moment can change on every scroll event, the map catches up once
	// per frame.
	let frame = 0;
	let framedTime: number | undefined;
	$effect(() => {
		if (!ready || !map) return;
		const time = moment.time;
		const follow = moment.source !== 'map';
		cancelAnimationFrame(frame);
		frame = requestAnimationFrame(() => showMoment(time, follow));
		return () => cancelAnimationFrame(frame);
	});

	let followTime: number | undefined;
	let readerMoving = false;
	let heading: { center: LngLatLike; zoom: number } | undefined;
	let headingFor: number | undefined;

	function showMoment(time: number, follow: boolean) {
		if (!map) return;
		const { group, groups } = nowPins(time);
		glideTo(time);
		(map.getSource('selected') as GeoJSONSource).setData(points(selectedPin(time)));
		if (!follow || !group || readerMoving) return;
		followTime = time;

		const box = framingFor(time, groups) ?? [group, group];
		const camera = map.cameraForBounds(loosen(box), { padding: 60, maxZoom: MAX_ZOOM });
		if (!camera?.center || camera.zoom === undefined) return;
		const target = { center: camera.center, zoom: camera.zoom };
		// Mid-move, only change course for somewhere clearly different.
		if (heading ? !differs(target, heading) : !differs(target, currentCamera())) return;

		const from = map.getCenter();
		const to = map.unproject(map.project(target.center));
		const kmMoved = distanceKm(
			{ longitude: from.lng, latitude: from.lat },
			{ longitude: to.lng, latitude: to.lat }
		);
		const hoursMoved = framedTime === undefined ? 0 : Math.abs(time - framedTime) / 3_600_000;
		framedTime = time;
		const duration = flightDuration(hoursMoved, kmMoved);
		// `essential` keeps the animation even when the system asks for reduced
		// motion. Flying zooms out and back in, which only suits long distances.
		if (kmMoved > FLY_BEYOND_KM) map.flyTo({ ...target, duration, essential: true });
		else map.easeTo({ ...target, duration: Math.min(duration, 2500), essential: true });
		// Only once the move has started, since starting it ends any move under way,
		// and that move's end clears the heading.
		heading = target;
		headingFor = time;
	}

	function currentCamera() {
		return { center: map!.getCenter(), zoom: map!.getZoom() };
	}

	// Small drifts while scrolling aren't worth moving the map for.
	function differs(
		a: { center: LngLatLike; zoom: number },
		b: { center: LngLatLike; zoom: number }
	): boolean {
		if (!map) return false;
		if (Math.abs(a.zoom - b.zoom) > 0.6) return true;
		const [pa, pb] = [map.project(a.center), map.project(b.center)];
		const canvas = map.getCanvas();
		return (
			Math.hypot(pa.x - pb.x, pa.y - pb.y) > Math.min(canvas.clientWidth, canvas.clientHeight) / 4
		);
	}

	// The longer of what the distance flown and the time moved call for, so a
	// nudge stays quick and a jump between countries is slow enough to follow.
	function flightDuration(hoursMoved: number, kmMoved: number): number {
		const forTime = 500 + 700 * Math.log2(1 + hoursMoved / 3);
		const forDistance = 600 + 900 * Math.log2(1 + kmMoved / 200);
		return Math.min(8000, Math.max(forTime, forDistance));
	}

	// Widens the box on each side, and to at least a few kilometres across, so
	// that the framing has room around the points.
	function loosen([[west, south], [east, north]]: [number, number][]): [
		[number, number],
		[number, number]
	] {
		const width = Math.max(east - west, MIN_FRAME_DEGREES) * (0.5 + LOOSEN);
		const height = Math.max(north - south, MIN_FRAME_DEGREES) * (0.5 + LOOSEN);
		const [lng, lat] = [(west + east) / 2, (south + north) / 2];
		return [
			[lng - width, lat - height],
			[lng + width, lat + height]
		];
	}

	// Pins glide to where they're going. Between moments close in time, they
	// pass through the moments in between, so that they follow the track instead
	// of cutting across it. A new target picks up from wherever the last glide
	// had got to.
	const shown: Record<number, [number, number]> = {};
	let glideFrame = 0;
	let glidedTime: number | undefined;
	function glideTo(time: number) {
		const from = glidedTime ?? time;
		if (Math.abs(time - from) > GLIDE_THROUGH_MS) {
			glidedTime = time;
			glide(nowPins(time).pins);
			return;
		}
		cancelAnimationFrame(glideFrame);
		const start = performance.now();
		// Blends in from where the pins were over the first part, in case an earlier
		// glide was cut short, and then follows the track.
		const startedAt = { ...shown };
		const step = (now: number) => {
			if (!map) return;
			const progress = Math.min(1, (now - start) / GLIDE_MS);
			const eased = 1 - (1 - progress) ** 3;
			glidedTime = from + (time - from) * eased;
			const blend = Math.min(1, progress * 4);
			const pins = nowPins(glidedTime).pins.map((pin) => {
				const [lng, lat] = startedAt[pin.key] ?? pin.position;
				const position: [number, number] = [
					lng + (pin.position[0] - lng) * blend,
					lat + (pin.position[1] - lat) * blend
				];
				shown[pin.key] = position;
				return { ...pin, position };
			});
			(map.getSource('now') as GeoJSONSource).setData(points(pins));
			if (progress < 1) glideFrame = requestAnimationFrame(step);
		};
		glideFrame = requestAnimationFrame(step);
	}

	function glide(pins: ReturnType<typeof nowPins>['pins']) {
		cancelAnimationFrame(glideFrame);
		const from = Object.fromEntries(pins.map((pin) => [pin.key, shown[pin.key] ?? pin.position]));
		const start = performance.now();

		const step = (now: number) => {
			if (!map) return;
			const progress = Math.min(1, (now - start) / GLIDE_MS);
			const eased = 1 - (1 - progress) ** 3;
			const moved = pins.map((pin) => {
				const [lng, lat] = from[pin.key];
				const position: [number, number] = [
					lng + (pin.position[0] - lng) * eased,
					lat + (pin.position[1] - lat) * eased
				];
				shown[pin.key] = position;
				return { ...pin, position };
			});
			(map.getSource('now') as GeoJSONSource).setData(points(moved));
			if (progress < 1) glideFrame = requestAnimationFrame(step);
		};
		glideFrame = requestAnimationFrame(step);
	}
</script>

<div class="map" bind:this={container}></div>

<ul class="legend">
	{#each travellers as person (person.id)}
		<li>
			<span class="swatch" style:background={colourOf(data.people, person.id)}></span>
			{person.name}
			{#if unplaced.includes(person.id)}<span class="somewhere">somewhere</span>{/if}
		</li>
	{/each}
	<li><span class="swatch" style:background="#888"></span> Photos</li>
</ul>

<div class="bubbles">
	{#each placedBubbles as bubble (bubble.key)}
		<button
			class="bubble"
			class:current={bubble.current}
			style:left="{bubble.x}px"
			style:top="{bubble.y}px"
			style:border-color={bubble.colour}
			style:opacity={1 - bubble.fade * 0.6}
			aria-label="{bubble.author}: {bubble.body}"
			onclick={() => moment.set(bubble.time, 'map', bubble.key)}
		>
			<span>{bubble.body}</span>
		</button>
	{/each}
</div>

<style>
	.map {
		position: absolute;
		inset: 0;
	}

	.bubbles {
		position: absolute;
		inset: 0;
		overflow: hidden;
		pointer-events: none;
	}

	.bubble {
		position: absolute;
		width: max-content;
		max-width: 220px;
		padding: 6px 10px;
		transform: translate(-50%, -100%);
		border: 0;
		border-left: 4px solid;
		border-radius: 8px;
		background: #f4f1ea;
		box-shadow: 0 2px 8px rgb(0 0 0 / 30%);
		color: #222;
		font:
			13px/1.35 system-ui,
			sans-serif;
		text-align: left;
		cursor: pointer;
		pointer-events: auto;
	}

	.bubble span {
		display: -webkit-box;
		overflow: hidden;
		overflow-wrap: anywhere;
		-webkit-box-orient: vertical;
		-webkit-line-clamp: 4;
		line-clamp: 4;
	}

	.bubble.current {
		z-index: 1;
		box-shadow:
			0 0 0 2px #fff,
			0 2px 10px rgb(0 0 0 / 40%);
	}

	/* A phone's map is too short to spare room for it. */
	@media (max-width: 700px) {
		.legend {
			display: none;
		}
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

	.somewhere {
		margin-left: 4px;
		color: #888;
		font-style: italic;
	}

	.swatch {
		display: inline-block;
		width: 10px;
		height: 10px;
		margin-right: 6px;
		border-radius: 50%;
	}
</style>
