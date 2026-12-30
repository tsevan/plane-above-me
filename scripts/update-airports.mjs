// Regenerates src/airports.json ({ IATA: [lat, lon] }) from the public-domain OurAirports dataset.
import { writeFileSync } from 'node:fs';

const URL_CSV = 'https://davidmegginson.github.io/ourairports-data/airports.csv';
const RANK = { large_airport: 3, medium_airport: 2, small_airport: 1 };

function parseLine(line) {
	return [...line.matchAll(/(?:^|,)(?:"((?:[^"]|"")*)"|([^,]*))/g)].map((m) => (m[1] ?? m[2]).replaceAll('""', '"'));
}

const response = await fetch(URL_CSV);
if (!response.ok) throw new Error(`Airport download failed: HTTP ${response.status}`);
const [header, ...lines] = (await response.text()).trim().split(/\r?\n/);
const columns = parseLine(header);

const best = new Map();
for (const line of lines) {
	const values = parseLine(line);
	const row = Object.fromEntries(columns.map((name, i) => [name, values[i]]));
	if (!/^[A-Z]{3}$/.test(row.iata_code) || !RANK[row.type]) continue;
	// A few codes are listed twice: prefer airports with scheduled service, then larger ones.
	const rank = RANK[row.type] + (row.scheduled_service === 'yes' ? 10 : 0);
	if (rank > (best.get(row.iata_code)?.rank ?? 0)) {
		best.set(row.iata_code, { rank, position: [Number(row.latitude_deg).toFixed(4), Number(row.longitude_deg).toFixed(4)].map(Number) });
	}
}

const entries = [...best].sort(([a], [b]) => (a < b ? -1 : 1)).map(([code, { position }]) => [code, position]);
writeFileSync(new URL('../src/airports.json', import.meta.url), JSON.stringify(Object.fromEntries(entries)) + '\n');
console.log(`Wrote ${entries.length} airports`);
