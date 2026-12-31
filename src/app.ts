import { airports } from './airports.ts';
import { createAircraftFetcher, fetchFlightInfo } from './api.ts';
import { findNearestPlane, formatDistance, type Aircraft, type Point } from './planes.ts';
import { localTime } from './time.ts';

export interface AppResponse {
	status: number;
	body: { frames: Array<{ icon: number; text: string }> };
}

interface CacheEntry {
	texts: string[];
	fetchedAt: number;
}

const ICON = 615;
const RADIUS_KM = 50;
/** One location then needs at most 480 requests a day, within adsb.lol's limit of 500. */
const FRESH_MS = 3 * 60 * 1000;
/** How old a result may be when it is shown because refreshing failed. */
const MAX_STALE_MS = 5 * 60 * 1000;

function frames(texts: string[]): AppResponse {
	return { status: 200, body: { frames: texts.map((text) => ({ icon: ICON, text })) } };
}

function parseCoordinates(params: URLSearchParams): Point | null {
	const latText = params.get('lat')?.trim();
	const lonText = params.get('lon')?.trim();
	if (!latText || !lonText) return null;
	const lat = Number(latText);
	const lon = Number(lonText);
	if (!(Math.abs(lat) <= 90 && Math.abs(lon) <= 180)) return null;
	// About 100 m precision: plenty here, and lets nearby requests share the cache.
	return { lat: Number(lat.toFixed(3)), lon: Number(lon.toFixed(3)) };
}

async function describeNearestPlane(aircraft: Aircraft[], point: Point): Promise<string[]> {
	const time = localTime(point, Date.now());
	const plane = findNearestPlane(aircraft, point, RADIUS_KM);
	if (!plane) return [`${time} No planes`];

	const { flightNumber, origin, destination } = await fetchFlightInfo(plane.callsign, plane.position);
	return [
		origin && destination ? `${time} ${flightNumber} ${origin} - ${destination}` : `${time} ${flightNumber}`,
		...(plane.type ? [plane.type] : []),
		`${formatDistance(plane.distanceKm)} ${plane.direction} ${plane.altitudeM}m`,
	];
}

/** Results are cached in memory, so run a single instance to share them between all users. */
export function createApp() {
	const fetchAircraft = createAircraftFetcher();
	const cache = new Map<string, CacheEntry>();
	const pending = new Map<string, Promise<string[]>>();

	function refresh(key: string, point: Point): Promise<string[]> {
		const running = pending.get(key);
		if (running) return running;

		const request = fetchAircraft(point, RADIUS_KM)
			.then((aircraft) => describeNearestPlane(aircraft, point))
			.then((texts) => {
				const now = Date.now();
				for (const [oldKey, entry] of cache) {
					if (now - entry.fetchedAt > MAX_STALE_MS) cache.delete(oldKey);
				}
				cache.set(key, { texts, fetchedAt: now });
				return texts;
			})
			.finally(() => pending.delete(key));
		pending.set(key, request);
		return request;
	}

	return async function handle(params: URLSearchParams): Promise<AppResponse> {
		const airport = params.get('airport')?.trim().toUpperCase();

		let point: Point | null;
		if (airport) {
			const position = airports.get(airport);
			if (!position) return frames(['Unknown airport']);
			point = { lat: position[0], lon: position[1] };
		} else {
			point = parseCoordinates(params);
			if (!point) return frames(['Set airport']);
		}

		const key = `${point.lat},${point.lon}`;
		const cached = cache.get(key);
		if (cached && Date.now() - cached.fetchedAt < FRESH_MS) return frames(cached.texts);

		try {
			return frames(await refresh(key, point));
		} catch (error) {
			console.error(`Refresh failed: ${error}`);
			if (cached && Date.now() - cached.fetchedAt <= MAX_STALE_MS) return frames(cached.texts);
			// The watch keeps showing the previous plane when it gets an error, so answer normally.
			return frames(['No data']);
		}
	};
}
