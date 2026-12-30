import { airports } from './airports.ts';

export interface Point {
	lat: number;
	lon: number;
}

/** Subset of the readsb aircraft format shared by adsb.fi and adsb.lol. */
export interface Aircraft {
	flight?: string;
	t?: string;
	category?: string;
	dbFlags?: number;
	alt_baro?: number | 'ground';
	/** Ground speed in knots. */
	gs?: number;
	/** Vertical speed in feet per minute, from the barometer or from GPS. */
	baro_rate?: number;
	geom_rate?: number;
	lat?: number;
	lon?: number;
	seen_pos?: number;
}

export interface NearestPlane {
	callsign: string;
	position: Point;
	type?: string;
	altitudeM: number;
	distanceKm: number;
	direction: string;
}

const EARTH_RADIUS_KM = 6371;
const FEET_TO_METRES = 0.3048;
const MAX_POSITION_AGE_SECONDS = 60;
const MILITARY_FLAG = 1;

// ICAO airline code followed by a flight number, e.g. KLM696 or RYR29NN.
// Private planes use their registration instead, e.g. SPNWE.
const AIRLINE_CALLSIGN = /^[A-Z]{3}\d[A-Z0-9]*$/;
// Light aircraft, helicopters, gliders/balloons/drones and ground vehicles.
const NON_AIRLINER_CATEGORY = /^(A1|A7|B[1-7]|C[1-7])$/;

// Near an airport, a plane slower than this that is not climbing or descending is on the runway.
const AIRPORT_RADIUS_KM = 5;
const MIN_LEVEL_SPEED_KNOTS = 180;
const MIN_VERTICAL_RATE = 250;

const toRadians = (degrees: number) => (degrees * Math.PI) / 180;

export function distanceKm(from: Point, to: Point): number {
	const dLat = toRadians(to.lat - from.lat);
	const dLon = toRadians(to.lon - from.lon);
	const h = Math.sin(dLat / 2) ** 2 + Math.cos(toRadians(from.lat)) * Math.cos(toRadians(to.lat)) * Math.sin(dLon / 2) ** 2;
	return 2 * EARTH_RADIUS_KM * Math.asin(Math.min(1, Math.sqrt(h)));
}

/** Compass direction in which to look from `from` to see `to`. */
export function compassDirection(from: Point, to: Point): string {
	const dLon = toRadians(to.lon - from.lon);
	const lat1 = toRadians(from.lat);
	const lat2 = toRadians(to.lat);
	const y = Math.sin(dLon) * Math.cos(lat2);
	const x = Math.cos(lat1) * Math.sin(lat2) - Math.sin(lat1) * Math.cos(lat2) * Math.cos(dLon);
	const degrees = (Math.atan2(y, x) * 180) / Math.PI + 360;
	return ['N', 'NE', 'E', 'SE', 'S', 'SW', 'W', 'NW'][Math.round(degrees / 45) % 8];
}

const altitudeInMetres = (feet: number) => Math.round((feet * FEET_TO_METRES) / 10) * 10;

/**
 * During take-off and landing planes report being airborne while still rolling on the runway, so "ground" is not enough.
 * Altitude alone does not tell either: it is above sea level and not corrected for air pressure.
 */
function isInAir({ alt_baro, gs, baro_rate, geom_rate }: Aircraft, position: Point): boolean {
	if (typeof alt_baro !== 'number' || altitudeInMetres(alt_baro) <= 0) return false;
	const verticalRate = Math.abs(baro_rate ?? geom_rate ?? 0);
	if (gs === undefined || gs >= MIN_LEVEL_SPEED_KNOTS || verticalRate >= MIN_VERTICAL_RATE) return true;
	return !isAtAirport(position);
}

function isAtAirport(position: Point): boolean {
	for (const [lat, lon] of airports.values()) {
		if (distanceKm({ lat, lon }, position) <= AIRPORT_RADIUS_KM) return true;
	}
	return false;
}

export function findNearestPlane(aircraft: Aircraft[], point: Point, radiusKm: number): NearestPlane | null {
	let nearest: NearestPlane | null = null;

	for (const plane of aircraft) {
		const callsign = plane.flight?.trim() ?? '';
		if (
			!AIRLINE_CALLSIGN.test(callsign) ||
			NON_AIRLINER_CATEGORY.test(plane.category ?? '') ||
			(plane.dbFlags ?? 0) & MILITARY_FLAG ||
			typeof plane.alt_baro !== 'number' ||
			plane.lat === undefined ||
			plane.lon === undefined ||
			(plane.seen_pos ?? 0) > MAX_POSITION_AGE_SECONDS
		) {
			continue;
		}

		const position = { lat: plane.lat, lon: plane.lon };
		const distance = distanceKm(point, position);
		if (distance > radiusKm || (nearest && distance >= nearest.distanceKm) || !isInAir(plane, position)) continue;

		nearest = {
			callsign,
			position,
			type: plane.t,
			altitudeM: altitudeInMetres(plane.alt_baro),
			distanceKm: distance,
			direction: compassDirection(point, position),
		};
	}

	return nearest;
}

/** Route data can be outdated, so check that the plane is roughly between the two airports. */
export function isRoutePlausible(origin: Point, destination: Point, plane: Point): boolean {
	const viaPlane = distanceKm(origin, plane) + distanceKm(plane, destination);
	return viaPlane <= distanceKm(origin, destination) * 1.2 + 100;
}

/** Rounds up to one decimal: 10.03 -> "10.1km". */
export function formatDistance(km: number): string {
	return `${(Math.ceil(km * 10) / 10).toFixed(1)}km`;
}
