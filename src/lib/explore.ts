import type { Note, Person, Photo, Place } from './trip.ts';

export type Item = { time: number; timeZone: string; day: string } & (
	{ kind: 'photo'; photo: Photo } | { kind: 'note'; note: Note }
);

// A note shown as a photo's caption isn't an item of its own.
export function itemsOf(photos: Photo[], notes: Note[]): Item[] {
	const captions = new Set(photos.map((photo) => photo.caption?.id));
	return [
		...photos.map((photo): Item => ({
			kind: 'photo',
			time: photo.takenAt,
			timeZone: photo.timeZone,
			day: photo.day,
			photo
		})),
		...notes
			.filter((note) => !captions.has(note.id))
			.map((note): Item => ({
				kind: 'note',
				time: note.occurredAt,
				timeZone: note.timeZone,
				day: note.day,
				note
			}))
	].sort((a, b) => a.time - b.time);
}

export function noteOf(item: Item): Note | null {
	return item.kind === 'note' ? item.note : item.photo.caption;
}

export function placeOf(item: Item): Place | null {
	return item.kind === 'note'
		? item.note.place
		: (item.photo.place ?? item.photo.caption?.place ?? null);
}

export function keyOf(item: Item): string {
	return item.kind === 'photo' ? `photo:${item.photo.id}` : `note:${item.note.id}`;
}

// The item at the moment: the one picked if there was one, otherwise the
// closest in time.
export function currentIndex(items: Item[], moment: { time: number; item?: string }): number {
	if (items.length === 0) return -1;
	const nearest = nearestIndex(items, moment.time);
	if (moment.item === undefined) return nearest;
	for (let index = nearest; index < items.length && items[index].time === moment.time; index++) {
		if (keyOf(items[index]) === moment.item) return index;
	}
	return nearest;
}

// The index of the item closest in time, given items sorted by time.
export function nearestIndex(items: { time: number }[], time: number): number {
	let low = 0;
	let high = items.length - 1;
	while (low < high) {
		const middle = (low + high) >> 1;
		if (items[middle].time < time) low = middle + 1;
		else high = middle;
	}
	if (low > 0 && time - items[low - 1].time < items[low].time - time) return low - 1;
	return low;
}

const COLOURS = ['#e4572e', '#17a398', '#7d5ba6', '#f2a541', '#2e86ab', '#76b041'];

export function colourOf(people: Person[], personId: number | null): string {
	const index = people
		.filter((person) => person.traveller)
		.findIndex((person) => person.id === personId);
	return index === -1 ? '#666' : COLOURS[index % COLOURS.length];
}

// Twitter finds the tweet from its ID alone, whoever posted it.
export function tweetUrl(id: string): string {
	return `https://twitter.com/i/web/status/${id}`;
}

export function formatTime(time: number, timeZone = 'UTC'): string {
	return new Date(time).toLocaleString('en-AU', {
		timeZone,
		dateStyle: 'medium',
		timeStyle: 'short'
	});
}

// A local date, YYYY-MM-DD, written out in full.
export function formatDay(day: string): string {
	return new Date(`${day}T00:00:00Z`).toLocaleDateString('en-AU', {
		timeZone: 'UTC',
		dateStyle: 'full'
	});
}

const offsetFormats = new Map<string, Intl.DateTimeFormat>();
// How far ahead of UTC the clocks were.
export function offsetMs(timeZone: string, time: number): number {
	let format = offsetFormats.get(timeZone);
	if (!format) {
		format = new Intl.DateTimeFormat('en-US', {
			timeZone,
			hourCycle: 'h23',
			year: 'numeric',
			month: 'numeric',
			day: 'numeric',
			hour: 'numeric',
			minute: 'numeric'
		});
		offsetFormats.set(timeZone, format);
	}
	const part = (type: string) =>
		Number(format.formatToParts(time).find((each) => each.type === type)?.value);
	const local = Date.UTC(
		part('year'),
		part('month') - 1,
		part('day'),
		part('hour'),
		part('minute')
	);
	return local - Math.floor(time / 60_000) * 60_000;
}

// When a local date began. The offset is taken again near midnight itself, in
// case the clocks changed later that day.
export function localMidnight(date: string, timeZone: string): number {
	const utc = Date.parse(date);
	const noon = utc + 12 * 60 * 60 * 1000;
	return utc - offsetMs(timeZone, utc - offsetMs(timeZone, noon));
}
