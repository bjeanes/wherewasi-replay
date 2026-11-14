export interface LatLng {
	latitude: number;
	longitude: number;
}

export function distanceKm(a: LatLng, b: LatLng): number {
	const radians = (degrees: number) => (degrees * Math.PI) / 180;
	const dLat = radians(b.latitude - a.latitude);
	const dLng = radians(b.longitude - a.longitude);
	const h =
		Math.sin(dLat / 2) ** 2 +
		Math.cos(radians(a.latitude)) * Math.cos(radians(b.latitude)) * Math.sin(dLng / 2) ** 2;
	return 2 * 6371 * Math.asin(Math.sqrt(h));
}
