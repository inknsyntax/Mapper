# Local Pulse Mapper

A map-based website to pick a starting point and find the nearest places by category (stores, gas stations, restaurants, shopping, fast food, and more), with travel time by mode.

## Features

- Pick origin by:
  - searching an address/landmark
  - clicking directly on the map
  - using live geolocation
- Category quick filters with unique symbols
- Nearby search results (Google Places)
- Distance + ETA for:
  - driving
  - walking
  - biking
  - transit
- Place cards with:
  - rating
  - address
  - a recent Google review snippet
  - quick link to Yelp search and Google Maps listing

## Run

This app now includes a Node backend to securely fetch Yelp data.

### 1) Install dependencies

```powershell
npm install
```

### 2) Configure env

Copy [.env.example](.env.example) to `.env` and set your Yelp key:

```env
PORT=8080
YELP_API_KEY=your_yelp_api_key_here
```

### 3) Start app

```powershell
npm start
```

Open `http://localhost:8080`.

## Google Maps API Setup

Edit [index.html](index.html) and replace:

- `YOUR_GOOGLE_MAPS_API_KEY`

Enable these APIs in Google Cloud:

- Maps JavaScript API
- Places API
- Distance Matrix API
- Geocoding API

## Yelp + Review Sources

Client-side browsers cannot safely use private Yelp API keys directly, so this project uses a backend proxy route:

- `POST /api/yelp/batch`

Current implementation:

- Shows recent Google reviews directly from Places details.
- Fetches Yelp rating/review count and one recent Yelp review per place (when key is configured).
- Falls back gracefully if Yelp is unavailable.
