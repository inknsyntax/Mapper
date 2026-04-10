const CATEGORY_CONFIG = [
  { key: "store", label: "Stores", icon: "🏬", color: "red" },
  { key: "gas_station", label: "Gas", icon: "⛽", color: "blue" },
  { key: "restaurant", label: "Restaurants", icon: "🍽️", color: "green" },
  { key: "shopping_mall", label: "Shopping", icon: "🛍️", color: "orange" },
  { key: "meal_takeaway", label: "Fast Food", icon: "🍔", color: "yellow" },
  { key: "cafe", label: "Coffee", icon: "☕", color: "purple" },
  { key: "pharmacy", label: "Pharmacy", icon: "💊", color: "pink" },
  { key: "park", label: "Parks", icon: "🌳", color: "ltblue" }
];

const TRAVEL_MODES = [
  { key: "DRIVING", label: "Drive" },
  { key: "WALKING", label: "Walk" },
  { key: "BICYCLING", label: "Bike" },
  { key: "TRANSIT", label: "Transit" }
];

let map;
let placesService;
let distanceService;
let geocoder;
let originMarker;
let originLocation = null;
let activeCategory = null;
let placeMarkers = [];
let activeInfoWindow;

function initMap() {
  const defaultCenter = { lat: 40.7128, lng: -74.006 };

  map = new google.maps.Map(document.getElementById("map"), {
    center: defaultCenter,
    zoom: 13,
    mapId: "LOCAL_PULSE_MAP",
    streetViewControl: false,
    mapTypeControl: false,
    fullscreenControl: true
  });

  placesService = new google.maps.places.PlacesService(map);
  distanceService = new google.maps.DistanceMatrixService();
  geocoder = new google.maps.Geocoder();
  activeInfoWindow = new google.maps.InfoWindow();

  setupAutocomplete();
  setupControls();
  buildCategoryButtons();

  map.addListener("click", (event) => {
    setOrigin(event.latLng, "Pinned on map");
  });

  setEmptyState("Select a category to see nearby places.");
}

function setupAutocomplete() {
  const input = document.getElementById("origin-search");
  const autocomplete = new google.maps.places.Autocomplete(input, {
    fields: ["geometry", "name", "formatted_address"]
  });

  autocomplete.addListener("place_changed", () => {
    const place = autocomplete.getPlace();
    if (!place.geometry || !place.geometry.location) {
      setStatus("Could not find that location. Try another search.");
      return;
    }

    setOrigin(place.geometry.location, place.formatted_address || place.name || "Selected place");
    map.panTo(place.geometry.location);
    map.setZoom(14);
  });
}

function setupControls() {
  const radius = document.getElementById("radius");
  const radiusValue = document.getElementById("radius-value");
  const clearBtn = document.getElementById("clear-results");
  const locateBtn = document.getElementById("use-my-location");

  radius.addEventListener("input", () => {
    radiusValue.textContent = `${(Number(radius.value) / 1000).toFixed(1)} km`;
  });

  clearBtn.addEventListener("click", () => {
    clearPlaceMarkers();
    setEmptyState("Results cleared. Pick another category.");
  });

  locateBtn.addEventListener("click", () => {
    if (!navigator.geolocation) {
      setStatus("Geolocation is not supported in this browser.");
      return;
    }

    navigator.geolocation.getCurrentPosition(
      (position) => {
        const loc = new google.maps.LatLng(position.coords.latitude, position.coords.longitude);
        setOrigin(loc, "Using your live location");
        map.panTo(loc);
        map.setZoom(14);
      },
      () => setStatus("Could not get your location. Permission blocked or unavailable."),
      { enableHighAccuracy: true, timeout: 12000 }
    );
  });
}

function buildCategoryButtons() {
  const container = document.getElementById("category-buttons");
  CATEGORY_CONFIG.forEach((category) => {
    const btn = document.createElement("button");
    btn.type = "button";
    btn.className = "category-chip";
    btn.dataset.category = category.key;
    btn.textContent = `${category.icon} ${category.label}`;

    btn.addEventListener("click", async () => {
      Array.from(container.children).forEach((child) => child.classList.remove("active"));
      btn.classList.add("active");
      activeCategory = category;
      await runNearbySearch();
    });

    container.appendChild(btn);
  });
}

async function runNearbySearch() {
  if (!originLocation) {
    setStatus("Set your starting point first.");
    setEmptyState("Click on the map or search for your location first.");
    return;
  }

  const radius = Number(document.getElementById("radius").value);
  const maxResults = Number(document.getElementById("max-results").value);

  setStatus(`Searching for ${activeCategory.label.toLowerCase()}...`);
  clearPlaceMarkers();

  const request = {
    location: originLocation,
    radius,
    type: activeCategory.key,
    rankBy: google.maps.places.RankBy.PROMINENCE
  };

  placesService.nearbySearch(request, async (results, status) => {
    if (status !== google.maps.places.PlacesServiceStatus.OK || !results?.length) {
      setEmptyState(`No ${activeCategory.label.toLowerCase()} found in this radius.`);
      setStatus("Try increasing radius or changing category.");
      return;
    }

    const sliced = results.slice(0, maxResults);
    const enriched = await enrichPlacesWithDistanceAndReviews(sliced);
    renderPlaces(enriched);
    setStatus(`Found ${enriched.length} ${activeCategory.label.toLowerCase()} nearby.`);
    document.getElementById("results-title").textContent = `${activeCategory.icon} ${activeCategory.label}`;
  });
}

async function enrichPlacesWithDistanceAndReviews(places) {
  const reviewLimit = 4;

  const detailsPromises = places.map((place, idx) => {
    if (idx >= reviewLimit) {
      return Promise.resolve({ ...place, topReview: null });
    }

    return new Promise((resolve) => {
      placesService.getDetails(
        {
          placeId: place.place_id,
          fields: ["reviews", "url", "website", "opening_hours"]
        },
        (details, status) => {
          if (status !== google.maps.places.PlacesServiceStatus.OK || !details) {
            resolve({ ...place, topReview: null });
            return;
          }

          const topReview = details.reviews?.[0] || null;
          resolve({ ...place, topReview, detailsUrl: details.url, website: details.website });
        }
      );
    });
  });

  const withDetails = await Promise.all(detailsPromises);
  const yelpByPlaceId = await fetchYelpBatch(withDetails);

  const destinations = withDetails.map((place) => place.geometry.location);

  const matrixByMode = await Promise.all(
    TRAVEL_MODES.map((mode) => {
      return getDistanceMatrix({
        origins: [originLocation],
        destinations,
        travelMode: mode.key
      }).then((res) => ({ mode: mode.label, data: res }))
        .catch(() => ({ mode: mode.label, data: null }));
    })
  );

  return withDetails.map((place, idx) => {
    const distanceByMode = {};

    matrixByMode.forEach((modeEntry) => {
      const element = modeEntry.data?.rows?.[0]?.elements?.[idx];
      if (!element || element.status !== "OK") {
        distanceByMode[modeEntry.mode] = "N/A";
      } else {
        distanceByMode[modeEntry.mode] = `${element.distance.text} • ${element.duration.text}`;
      }
    });

    return {
      ...place,
      distanceByMode,
      yelp: yelpByPlaceId[place.place_id] || null
    };
  });
}

async function fetchYelpBatch(places) {
  try {
    const payload = {
      places: places.map((place) => ({
        placeId: place.place_id,
        name: place.name,
        address: place.vicinity || "",
        lat: place.geometry?.location?.lat?.(),
        lng: place.geometry?.location?.lng?.()
      }))
    };

    const response = await fetch("/api/yelp/batch", {
      method: "POST",
      headers: {
        "Content-Type": "application/json"
      },
      body: JSON.stringify(payload)
    });

    if (!response.ok) {
      return {};
    }

    const data = await response.json();
    return data.reviewsByPlaceId || {};
  } catch {
    return {};
  }
}

function getDistanceMatrix(request) {
  return new Promise((resolve, reject) => {
    distanceService.getDistanceMatrix(request, (response, status) => {
      if (status !== "OK") {
        reject(new Error(status));
        return;
      }
      resolve(response);
    });
  });
}

function renderPlaces(places) {
  const results = document.getElementById("results");
  results.innerHTML = "";

  if (!places.length) {
    setEmptyState("No places found.");
    return;
  }

  places.forEach((place) => {
    const marker = new google.maps.Marker({
      position: place.geometry.location,
      map,
      title: place.name,
      icon: `https://maps.google.com/mapfiles/ms/icons/${activeCategory.color}-dot.png`
    });

    marker.addListener("click", () => {
      const content = `
        <div style="max-width: 260px; font-family: Manrope, sans-serif;">
          <strong>${sanitize(place.name)}</strong><br />
          <span>${sanitize(place.vicinity || "")}</span><br />
          <span>⭐ ${place.rating || "N/A"} (${place.user_ratings_total || 0} ratings)</span>
        </div>
      `;
      activeInfoWindow.setContent(content);
      activeInfoWindow.open({ anchor: marker, map });
    });

    placeMarkers.push(marker);

    const card = document.createElement("article");
    card.className = "result-card";

    const yelpQuery = encodeURIComponent(`${place.name} ${place.vicinity || ""}`);
    const yelpLink = `https://www.yelp.com/search?find_desc=${yelpQuery}`;
    const googleMapsLink = `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(place.name)}&query_place_id=${place.place_id}`;
    const yelpRating = place.yelp?.rating ? `${place.yelp.rating} (${place.yelp.reviewCount || 0})` : "N/A";

    card.innerHTML = `
      <div class="result-top">
        <div>
          <p class="result-name">${sanitize(place.name)}</p>
          <p class="result-address">${sanitize(place.vicinity || "Address not listed")}</p>
        </div>
        <div>
          <div>Google ⭐ ${place.rating || "N/A"}</div>
          <div>Yelp ⭐ ${sanitize(yelpRating)}</div>
        </div>
      </div>

      <div class="distance-grid">
        ${Object.entries(place.distanceByMode)
          .map(([mode, value]) => `<div class="distance-pill"><strong>${mode}:</strong> ${value}</div>`)
          .join("")}
      </div>

      ${place.topReview ? `
        <div class="review">
          <div>\"${sanitize(trimReview(place.topReview.text))}\"</div>
          <div class="review-meta">Recent Google review by ${sanitize(place.topReview.author_name)} (${place.topReview.relative_time_description || "recent"})</div>
        </div>
      ` : ""}

      ${place.yelp?.topReview?.text ? `
        <div class="review">
          <div>\"${sanitize(trimReview(place.yelp.topReview.text))}\"</div>
          <div class="review-meta">Recent Yelp review by ${sanitize(place.yelp.topReview.author)} (${sanitize(place.yelp.topReview.timeCreated || "recent")})</div>
        </div>
      ` : ""}

      <div class="links">
        <a href="${googleMapsLink}" target="_blank" rel="noopener noreferrer">Open in Google Maps</a>
        <a href="${place.yelp?.url || yelpLink}" target="_blank" rel="noopener noreferrer">Open Yelp</a>
      </div>
    `;

    card.addEventListener("click", () => {
      map.panTo(place.geometry.location);
      map.setZoom(15);
      google.maps.event.trigger(marker, "click");
    });

    results.appendChild(card);
  });
}

function setOrigin(latLng, label) {
  originLocation = latLng;

  if (originMarker) {
    originMarker.setMap(null);
  }

  originMarker = new google.maps.Marker({
    map,
    position: latLng,
    title: "Starting Point",
    icon: "https://maps.google.com/mapfiles/ms/icons/black-dot.png"
  });

  geocoder.geocode({ location: latLng }, (results, status) => {
    if (status === "OK" && results && results[0]) {
      setStatus(`${label}: ${results[0].formatted_address}`);
    } else {
      setStatus(label);
    }
  });

  if (activeCategory) {
    runNearbySearch();
  }
}

function clearPlaceMarkers() {
  placeMarkers.forEach((marker) => marker.setMap(null));
  placeMarkers = [];
  activeInfoWindow.close();
}

function setStatus(message) {
  document.getElementById("origin-status").textContent = message;
}

function setEmptyState(message) {
  document.getElementById("results").innerHTML = `<div class="empty">${sanitize(message)}</div>`;
}

function trimReview(text) {
  if (!text) {
    return "";
  }
  return text.length > 160 ? `${text.slice(0, 157)}...` : text;
}

function sanitize(text) {
  return String(text)
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/\"/g, "&quot;")
    .replace(/'/g, "&#039;");
}

window.initMap = initMap;
