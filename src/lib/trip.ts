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
	tweetId: string | null; // if it was a tweet
	place: Place | null;
	timeZone: string; // where we were at the time
	day: string; // the local date, YYYY-MM-DD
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
	caption: Note | null; // the post it was shared with in the old app
	timeZone: string;
	day: string;
}

export interface Day {
	date: string; // local, YYYY-MM-DD
	number: number; // counting the first day of the trip as 1
	places: string[]; // cities, in the order we first took a photo there
	city: string | null; // where we took the most photos and notes
	countries: string[];
	country: string | null; // the city's
	travelledKm: number; // as the crow flies, from where the day before ended
	flights: number;
	photos: number;
	notes: number;
}

export interface TripData {
	people: Person[];
	fixes: Fix[];
	notes: Note[];
	photos: Photo[];
	days: Day[];
}
