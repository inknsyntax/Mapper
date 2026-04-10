require("dotenv").config();

const path = require("path");
const express = require("express");

const app = express();
const PORT = Number(process.env.PORT || 8080);
const YELP_API_KEY = process.env.YELP_API_KEY;

app.use(express.json({ limit: "300kb" }));
app.use(express.static(path.join(__dirname)));

app.get("/api/health", (_req, res) => {
  res.json({ ok: true, yelpConfigured: Boolean(YELP_API_KEY) });
});

app.post("/api/yelp/batch", async (req, res) => {
  if (!YELP_API_KEY) {
    return res.status(503).json({
      error: "Yelp API key is missing. Add YELP_API_KEY to .env.",
      reviewsByPlaceId: {}
    });
  }

  const places = Array.isArray(req.body?.places) ? req.body.places : [];
  if (!places.length) {
    return res.json({ reviewsByPlaceId: {} });
  }

  const limitedPlaces = places.slice(0, 10);

  try {
    const pairs = await Promise.all(
      limitedPlaces.map(async (place) => {
        const data = await getYelpDataForPlace(place);
        return [place.placeId, data];
      })
    );

    const reviewsByPlaceId = Object.fromEntries(pairs.filter(([_, v]) => Boolean(v)));
    return res.json({ reviewsByPlaceId });
  } catch (error) {
    return res.status(502).json({ error: "Failed to fetch Yelp data.", details: error.message });
  }
});

async function getYelpDataForPlace(place) {
  const term = place.name || "";
  if (!term) {
    return null;
  }

  const searchParams = new URLSearchParams({
    term,
    limit: "1"
  });

  if (typeof place.lat === "number" && typeof place.lng === "number") {
    searchParams.set("latitude", String(place.lat));
    searchParams.set("longitude", String(place.lng));
  } else if (place.address) {
    searchParams.set("location", place.address);
  } else {
    return null;
  }

  const searchResponse = await fetch(`https://api.yelp.com/v3/businesses/search?${searchParams.toString()}`, {
    headers: {
      Authorization: `Bearer ${YELP_API_KEY}`
    }
  });

  if (!searchResponse.ok) {
    return null;
  }

  const searchData = await searchResponse.json();
  const business = searchData.businesses?.[0];
  if (!business?.id) {
    return null;
  }

  const reviewsResponse = await fetch(`https://api.yelp.com/v3/businesses/${business.id}/reviews?limit=1&sort_by=yelp_sort`, {
    headers: {
      Authorization: `Bearer ${YELP_API_KEY}`
    }
  });

  let topReview = null;
  if (reviewsResponse.ok) {
    const reviewsData = await reviewsResponse.json();
    const yelpReview = reviewsData.reviews?.[0];
    if (yelpReview) {
      topReview = {
        text: yelpReview.text,
        rating: yelpReview.rating,
        author: yelpReview.user?.name || "Anonymous",
        timeCreated: yelpReview.time_created,
        url: yelpReview.url
      };
    }
  }

  return {
    id: business.id,
    name: business.name,
    rating: business.rating,
    reviewCount: business.review_count,
    url: business.url,
    topReview
  };
}

app.listen(PORT, () => {
  console.log(`Local Pulse Mapper server running at http://localhost:${PORT}`);
});
