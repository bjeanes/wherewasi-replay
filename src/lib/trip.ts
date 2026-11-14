export interface Person {
	id: number;
	name: string;
	hasFace: boolean;
	traveller: boolean; // has points or notes of their own, rather than only being pictured
}

// A precise location at a time, from a track point or a geotagged photo.
export interface Fix {
	time: number;
	longitude: number;
	latitude: number;
	personId: number | null; // whose phone recorded it, if known
}

// A location precise enough to put on the map.
export interface Place {
	longitude: number;
	latitude: number;
}

export interface Note {
	id: number;
	personId: number | null;
	occurredAt: number;
	body: string;
	place: Place | null;
}

export interface Photo {
	id: string;
	takenAt: number;
	kind: 'image' | 'video';
	width: number | null;
	height: number | null;
	thumbhash: string | null;
	place: Place | null;
	pictured: number[]; // people IDs
}

export interface TripData {
	people: Person[];
	fixes: Fix[];
	notes: Note[];
	photos: Photo[];
}
