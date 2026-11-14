import type { Note, Person, Photo } from './trip.ts';

export type Item =
	{ kind: 'photo'; time: number; photo: Photo } | { kind: 'note'; time: number; note: Note };

export function itemsOf(photos: Photo[], notes: Note[]): Item[] {
	return [
		...photos.map((photo): Item => ({ kind: 'photo', time: photo.takenAt, photo })),
		...notes.map((note): Item => ({ kind: 'note', time: note.occurredAt, note }))
	].sort((a, b) => a.time - b.time);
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

export function dayOf(time: number): string {
	return new Date(time).toISOString().slice(0, 10);
}

export function formatTime(time: number, style: 'day' | 'full' = 'full'): string {
	return new Date(time).toLocaleString('en-AU', {
		timeZone: 'UTC',
		dateStyle: style === 'day' ? 'full' : 'medium',
		timeStyle: style === 'day' ? undefined : 'short'
	});
}
