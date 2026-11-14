export type MomentSource = 'gallery' | 'map' | 'timeline' | 'preview';

// The point in the trip that every view shows. Each view records itself as
// the source when it moves the moment, so that it doesn't react to its own
// change.
export class Moment {
	time = $state(0);
	source = $state<MomentSource | null>(null);
	// Which item was picked, when one was, since several can share a time.
	item = $state<string>();

	constructor(time: number, item?: string) {
		this.time = time;
		this.item = item;
	}

	set(time: number, source: MomentSource, item?: string) {
		this.time = time;
		this.source = source;
		this.item = item;
	}
}
