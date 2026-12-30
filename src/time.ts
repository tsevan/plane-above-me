import tzLookup from '@photostructure/tz-lookup';
import type { Point } from './planes.ts';

/** Local time at the given point, e.g. "14:32". */
export function localTime(point: Point, timestamp: number): string {
	return new Intl.DateTimeFormat('en-GB', {
		timeZone: tzLookup(point.lat, point.lon),
		hour: '2-digit',
		minute: '2-digit',
		hourCycle: 'h23',
	}).format(timestamp);
}
