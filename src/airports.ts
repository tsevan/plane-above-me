import airportData from './airports.json' with { type: 'json' };

/** Latitude and longitude by IATA code. */
export const airports = new Map(Object.entries(airportData as unknown as Record<string, [number, number]>));
