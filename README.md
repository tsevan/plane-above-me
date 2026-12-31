# plane-above-me

Service for a LaMetric indicator app (Poll mode). It shows the closest airborne airline flight within 50 km:

    14:32 KL696 YYZ - AMS  |  B77W  |  12.1km NW 7260m

It runs on Google Cloud Run.

Planes broadcast a callsign, not the ticket number. `KLM696` is shown as `KL696`, but callsigns like `LOT4CT` are
unrelated to the ticket number, so they are shown unchanged.

The time is when the data was fetched, in the timezone of the chosen airport or location.

## Settings (query parameters)

- `airport`: IATA code, e.g. `?airport=POZ`
- `lat` and `lon`: used when `airport` is empty

Results are cached in memory for three minutes per location. If refreshing fails, the last result is shown for up to
five minutes, then `No data`. The service runs as a single instance so that all users share the cache.

## Commands

Needs Node 24 or newer; there is no build step.

    npm run dev              # then open http://localhost:8080/?airport=POZ
    npm test
    npm run typecheck
    npm run deploy           # Google Cloud project and region are set in package.json
    npm run logs
    npm run update-airports  # refresh src/airports.json

## Data

- Aircraft: [adsb.lol](https://adsb.lol) (500 requests a day), then [adsb.fi](https://adsb.fi) (personal, non-commercial use)
- Routes: [adsb.lol](https://adsb.lol), then [adsbdb](https://www.adsbdb.com); they can be missing or outdated, so a route is hidden when the plane is nowhere near it
- Airports: [OurAirports](https://ourairports.com/data/)

## License

[MIT](LICENSE). It covers the code; the data sources above have their own terms.
