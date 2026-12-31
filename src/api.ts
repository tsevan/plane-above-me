import { isRoutePlausible, type Aircraft, type Point } from './planes.ts';

export interface FlightInfo {
	/** IATA flight number, e.g. KL696, or the callsign when it does not contain the flight number, e.g. LOT4CT. */
	flightNumber: string;
	origin?: string;
	destination?: string;
}

interface RouteAirport {
	iata_code?: string;
	latitude: number;
	longitude: number;
}

interface FlightRouteResponse {
	response?: {
		flightroute?: {
			callsign_iata?: string | null;
			origin?: RouteAirport;
			destination?: RouteAirport;
		};
	};
}

interface AdsbLolRouteResponse {
	/** All stops in order: two airports, or more for flights with stopovers. */
	_airports?: Array<{ iata?: string } & Point>;
}

interface AirlineResponse {
	response?: Array<{ iata?: string | null }>;
}

const KM_PER_NAUTICAL_MILE = 1.852;
const HEADERS = { Accept: 'application/json', 'User-Agent': 'flight-display' };

// Both are free, need no key and return the same format. The second is used when the first fails.
const AIRCRAFT_SOURCES = [
	// Allows 500 requests a day per IP address (see its x-ratelimit headers).
	(p: Point, nm: number) => `https://api.adsb.lol/v2/point/${p.lat}/${p.lon}/${nm}`,
	// Allows 1 request per second, for personal, non-commercial use.
	(p: Point, nm: number) => `https://opendata.adsb.fi/api/v3/lat/${p.lat}/lon/${p.lon}/dist/${nm}`,
];
/** How long to leave a source alone after it refused a request. */
const PAUSE_MS = 10 * 60 * 1000;

const ADSB_LOL_ROUTES = 'https://vrs-standing-data.adsb.lol/routes';
const ADSBDB = 'https://api.adsbdb.com/v0';

// Callsigns ending in letters, e.g. LOT4CT, are made up for air traffic control and unrelated to the ticket number.
const NUMERIC_CALLSIGN = /^[A-Z]{3}\d+$/;

export function createAircraftFetcher() {
	const pausedUntil = AIRCRAFT_SOURCES.map(() => 0);

	return async function fetchAircraft(point: Point, radiusKm: number): Promise<Aircraft[]> {
		const radiusNm = Math.ceil(radiusKm / KM_PER_NAUTICAL_MILE);

		for (const [index, buildUrl] of AIRCRAFT_SOURCES.entries()) {
			if (Date.now() < pausedUntil[index]) continue;
			const url = buildUrl(point, radiusNm);
			try {
				const response = await fetch(url, { headers: HEADERS, signal: AbortSignal.timeout(5000) });
				if (response.status === 403 || response.status === 429) pausedUntil[index] = Date.now() + PAUSE_MS;
				if (!response.ok) throw new Error(`HTTP ${response.status}`);
				const data = (await response.json()) as { ac?: Aircraft[] };
				if (!Array.isArray(data.ac)) throw new Error('unexpected response format');
				return data.ac;
			} catch (error) {
				console.warn(`Aircraft source ${new URL(url).hostname} failed: ${error}`);
			}
		}

		throw new Error('No aircraft source available');
	};
}

/** Returns null when the entry is unknown or the API is unavailable. */
async function lookUp<T>(url: string): Promise<T | null> {
	try {
		const response = await fetch(url, { headers: HEADERS, signal: AbortSignal.timeout(3000) });
		if (response.status === 404) return null;
		if (!response.ok) throw new Error(`HTTP ${response.status}`);
		return (await response.json()) as T;
	} catch (error) {
		console.warn(`Route lookup ${url} failed:`, error);
		return null;
	}
}

interface Stop extends Point {
	iata?: string;
}

/** Finds the leg the plane is on. Route data can be outdated, so there may be none. */
function findLeg(stops: Stop[], position: Point): Pick<FlightInfo, 'origin' | 'destination'> | null {
	for (let i = 0; i + 1 < stops.length; i++) {
		const [from, to] = [stops[i], stops[i + 1]];
		if (from.iata && to.iata && isRoutePlausible(from, to, position)) return { origin: from.iata, destination: to.iata };
	}
	return null;
}

export async function fetchFlightInfo(callsign: string, position: Point): Promise<FlightInfo> {
	const [adsbLol, adsbdb] = await Promise.all([
		lookUp<AdsbLolRouteResponse>(`${ADSB_LOL_ROUTES}/${callsign.slice(0, 2)}/${callsign}.json`),
		lookUp<FlightRouteResponse>(`${ADSBDB}/callsign/${callsign}`),
	]);
	const route = adsbdb?.response?.flightroute;

	let flightNumber = NUMERIC_CALLSIGN.test(callsign) ? route?.callsign_iata : callsign;
	if (!flightNumber) {
		// Flight unknown: still convert the airline code, e.g. KLM696 -> KL696.
		const airline = await lookUp<AirlineResponse>(`${ADSBDB}/airline/${callsign.slice(0, 3)}`);
		const iata = airline?.response?.[0]?.iata;
		flightNumber = iata ? iata + callsign.slice(3) : callsign;
	}

	const adsbdbStops = [route?.origin, route?.destination]
		.filter((airport) => airport !== undefined)
		.map((airport) => ({ iata: airport.iata_code, lat: airport.latitude, lon: airport.longitude }));
	const leg = findLeg(adsbLol?._airports ?? [], position) ?? findLeg(adsbdbStops, position);
	return { flightNumber, ...leg };
}
