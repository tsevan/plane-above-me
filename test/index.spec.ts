import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createApp } from '../src/app.ts';
import { compassDirection, findNearestPlane, formatDistance, type Aircraft } from '../src/planes.ts';

const POZ = { lat: 52.4216, lon: 16.8234 };
const klm: Aircraft = { flight: 'KLM696  ', t: 'B77W', category: 'A5', alt_baro: 23825, lat: 52.5, lon: 16.7, seen_pos: 1 };

const airport = (iata_code: string, latitude: number, longitude: number) => ({ iata_code, latitude, longitude });
const route = (origin: object, destination: object) => ({
	response: { flightroute: { callsign_iata: 'KL696', origin, destination } },
});
const WAW = airport('WAW', 52.1657, 20.9671);
const AMS = airport('AMS', 52.3086, 4.7639);
const ROUTE = route(WAW, AMS);

describe('findNearestPlane', () => {
	it('picks the closest airline flight', () => {
		const further = { ...klm, flight: 'RYR29NN', lat: 52.7 };
		expect(findNearestPlane([further, klm], POZ, 50)).toMatchObject({ callsign: 'KLM696', direction: 'NW', altitudeM: 7260 });
	});

	it.each<[string, Partial<Aircraft>]>([
		['on the ground', { alt_baro: 'ground' }],
		['at zero altitude', { alt_baro: 0, gs: 150, baro_rate: 1500 }],
		['rolling on the runway', { ...POZ, alt_baro: 300, gs: 140, baro_rate: 0 }],
		['private', { flight: 'SPNWE' }],
		['without a callsign', { flight: undefined }],
		['light', { category: 'A1' }],
		['military', { dbFlags: 1 }],
		['with a stale position', { seen_pos: 300 }],
		['without a position', { lat: undefined }],
		['out of range', { lat: 53 }],
	])('ignores planes %s', (_name, override) => {
		expect(findNearestPlane([{ ...klm, ...override }], POZ, 50)).toBeNull();
	});

	it.each<[string, Partial<Aircraft>]>([
		['taking off', { ...POZ, alt_baro: 400, gs: 150, baro_rate: 1500 }],
		['landing', { ...POZ, alt_baro: 400, gs: 130, baro_rate: undefined, geom_rate: -700 }],
		['passing over the airport', { ...POZ, gs: 450, baro_rate: 0 }],
		['slow and level away from airports', { alt_baro: 3000, gs: 160, baro_rate: 0 }],
	])('shows planes %s', (_name, override) => {
		expect(findNearestPlane([{ ...klm, ...override }], POZ, 50)).not.toBeNull();
	});
});

it('rounds distance up to one decimal', () => {
	expect(formatDistance(10.03)).toBe('10.1km');
	expect(formatDistance(10)).toBe('10.0km');
});

it.each([
	[1, 0, 'N'],
	[0, 1, 'E'],
	[-1, 0, 'S'],
	[0, -1, 'W'],
	[1, -1, 'NW'],
])('direction to %d,%d is %s', (lat, lon, expected) => {
	expect(compassDirection({ lat: 0, lon: 0 }, { lat, lon })).toBe(expected);
});

describe('app', () => {
	let handle: ReturnType<typeof createApp>;
	let routes: Record<string, () => Response>;
	let requested: string[];

	beforeEach(() => {
		handle = createApp();
		vi.spyOn(Date, 'now').mockReturnValue(0); // 01:00 in Poznan
		requested = [];
		routes = {
			'api.adsb.lol': () => Response.json({ ac: [klm] }),
			'api.adsbdb.com/v0/callsign': () => Response.json(ROUTE),
		};
		vi.spyOn(console, 'warn').mockImplementation(() => {});
		vi.spyOn(console, 'error').mockImplementation(() => {});
		vi.stubGlobal('fetch', async (url: string) => {
			requested.push(url);
			const match = Object.keys(routes).find((prefix) => url.includes(prefix));
			return match ? routes[match]() : new Response(null, { status: 404 });
		});
	});

	afterEach(() => {
		vi.unstubAllGlobals();
		vi.restoreAllMocks();
	});

	const call = (query: string) => handle(new URLSearchParams(query));
	const texts = async (query: string) => (await call(query)).body.frames.map((frame) => frame.text);

	it('shows flight, route, type, distance, direction and altitude', async () => {
		expect(await texts('?airport=poz')).toEqual(['01:00 KL696 WAW - AMS', 'B77W', '12.1km NW 7260m']);
	});

	it('accepts coordinates', async () => {
		expect((await texts('?lat=52.4216&lon=16.8234'))[0]).toBe('01:00 KL696 WAW - AMS');
	});

	it('converts the airline code when the route is unknown', async () => {
		delete routes['api.adsbdb.com/v0/callsign'];
		routes['api.adsbdb.com/v0/airline/KLM'] = () => Response.json({ response: [{ iata: 'KL' }] });
		expect((await texts('?airport=POZ'))[0]).toBe('01:00 KL696');
	});

	it('shows the callsign when it does not contain the flight number', async () => {
		routes['api.adsb.lol'] = () => Response.json({ ac: [{ ...klm, flight: 'KLM37H' }] });
		expect((await texts('?airport=POZ'))[0]).toBe('01:00 KLM37H WAW - AMS');
	});

	it('hides a route that does not pass near the plane', async () => {
		routes['api.adsbdb.com/v0/callsign'] = () => Response.json(route(airport('BEG', 44.8184, 20.3091), airport('BUD', 47.4369, 19.2556)));
		expect((await texts('?airport=POZ'))[0]).toBe('01:00 KL696');
	});

	const stop = (iata: string, lat: number, lon: number) => ({ iata, lat, lon });
	const useAdsbLolRoute = (...stops: object[]) => {
		routes['vrs-standing-data.adsb.lol/routes/KL/KLM696.json'] = () => Response.json({ _airports: stops });
	};
	const BEG = stop('BEG', 44.8184, 20.3091);
	const BUD = stop('BUD', 47.4369, 19.2556);

	it('prefers the adsb.lol route', async () => {
		useAdsbLolRoute(stop('GDN', 54.3776, 18.4662), stop('PRG', 50.1008, 14.26));
		expect((await texts('?airport=POZ'))[0]).toBe('01:00 KL696 GDN - PRG');
	});

	it('uses the adsbdb route when the adsb.lol one does not fit', async () => {
		useAdsbLolRoute(BEG, BUD);
		expect((await texts('?airport=POZ'))[0]).toBe('01:00 KL696 WAW - AMS');
	});

	it('shows the current leg of a flight with a stopover', async () => {
		useAdsbLolRoute(BEG, BUD, stop('WAW', 52.1657, 20.9671), stop('AMS', 52.3086, 4.7639));
		expect((await texts('?airport=POZ'))[0]).toBe('01:00 KL696 WAW - AMS');
	});

	it('uses adsb.fi and leaves adsb.lol alone for ten minutes after it refuses', async () => {
		const now = vi.spyOn(Date, 'now').mockReturnValue(0);
		const lolRequests = () => requested.filter((url) => url.includes('api.adsb.lol')).length;
		routes['api.adsb.lol'] = () => new Response(null, { status: 429 });
		routes['opendata.adsb.fi'] = () => Response.json({ ac: [klm] });
		expect((await texts('?airport=POZ'))[0]).toBe('01:00 KL696 WAW - AMS');
		now.mockReturnValue(599_000);
		expect((await texts('?airport=POZ'))[0]).toBe('01:09 KL696 WAW - AMS');
		expect(lolRequests()).toBe(1);
		now.mockReturnValue(600_000);
		await texts('?airport=AMS');
		expect(lolRequests()).toBe(2);
	});

	it('uses the local time of the chosen place', async () => {
		routes['api.adsb.lol'] = () => Response.json({ ac: [] });
		expect(await texts('?airport=JFK')).toEqual(['19:00 No planes']);
		expect(await texts('?lat=35.68&lon=139.69')).toEqual(['09:00 No planes']);
	});

	it('caches the result', async () => {
		await texts('?airport=POZ');
		const count = requested.length;
		await texts('?airport=POZ');
		expect(requested.length).toBe(count);
	});

	it('shares one lookup between simultaneous requests', async () => {
		await Promise.all([texts('?airport=POZ'), texts('?airport=POZ')]);
		expect(requested.filter((url) => url.includes('api.adsb.lol'))).toHaveLength(1);
	});

	it('refreshes after three minutes', async () => {
		const now = vi.spyOn(Date, 'now').mockReturnValue(0);
		await texts('?airport=POZ');
		routes['api.adsb.lol'] = () => Response.json({ ac: [] });
		now.mockReturnValue(179_000);
		expect((await texts('?airport=POZ'))[0]).toBe('01:00 KL696 WAW - AMS');
		now.mockReturnValue(180_000);
		expect(await texts('?airport=POZ')).toEqual(['01:03 No planes']);
	});

	it('shows the last result for up to five minutes when refreshing fails', async () => {
		const now = vi.spyOn(Date, 'now').mockReturnValue(0);
		await texts('?airport=POZ');
		routes = {};
		now.mockReturnValue(299_000);
		expect((await texts('?airport=POZ'))[0]).toBe('01:00 KL696 WAW - AMS');
		now.mockReturnValue(301_000);
		expect(await texts('?airport=POZ')).toEqual(['No data']);
	});

	it('says so when no source works, and tries again next time', async () => {
		routes = {};
		expect(await call('?airport=POZ')).toMatchObject({ status: 200, body: { frames: [{ text: 'No data' }] } });
		routes['api.adsb.lol'] = () => Response.json({ ac: [klm] });
		expect((await texts('?airport=POZ'))[0]).toBe('01:00 KLM696');
	});

	it('explains empty results and missing settings', async () => {
		routes['api.adsb.lol'] = () => Response.json({ ac: [] });
		expect(await texts('?airport=POZ')).toEqual(['01:00 No planes']);
		expect(await texts('?airport=QQQ')).toEqual(['Unknown airport']);
		expect(await texts('')).toEqual(['Set airport']);
		expect(await texts('?lat=abc&lon=16')).toEqual(['Set airport']);
	});
});
