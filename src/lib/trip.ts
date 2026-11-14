export interface Person {
	id: number;
	name: string;
	hasFace: boolean;
}

export interface Trail {
	personId: number;
	// [longitude, latitude, Unix milliseconds]
	points: [number, number, number][];
}

export interface LocatedNote {
	id: number;
	personId: number | null;
	occurredAt: number;
	body: string;
	longitude: number;
	latitude: number;
	accuracy: number | null;
}

export interface LocatedPhoto {
	id: string;
	takenAt: number;
	longitude: number;
	latitude: number;
}

export interface TripData {
	people: Person[];
	trails: Trail[];
	notes: LocatedNote[];
	photos: LocatedPhoto[];
}
