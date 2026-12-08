// Run this by hand only. It makes ONE live price search (search_hotels),
// which counts against the live limits (10 a minute, 150 a day per address).
// The tests compile it but never run it.

/**
 * One live hotel search.
 *
 *   node build-test/examples/live-search.js --check-in 2027-05-12 --check-out 2027-05-15 [--destination Lisbon]
 *
 * An optional personal key is read from the OBO_TRAVEL_API_KEY environment
 * variable by this example (the library itself never reads it).
 */

import { parseArgs } from "node:util";
import { DEFAULT_BASE_URL, OboTravelClient, isOboTravelError, priceText } from "obo-travel";

const { values } = parseArgs({
  options: {
    "base-url": { type: "string", default: DEFAULT_BASE_URL },
    destination: { type: "string", default: "Lisbon" },
    "check-in": { type: "string" },
    "check-out": { type: "string" },
    adults: { type: "string", default: "2" },
    currency: { type: "string", default: "USD" },
  },
});

const checkIn = values["check-in"];
const checkOut = values["check-out"];
if (!checkIn || !checkOut) {
  console.error("Pass --check-in and --check-out as YYYY-MM-DD.");
  process.exit(2);
}

const client = new OboTravelClient({
  baseUrl: values["base-url"],
  apiKey: process.env["OBO_TRAVEL_API_KEY"] || null,
});

try {
  const result = await client.searchHotels({
    check_in: checkIn,
    check_out: checkOut,
    destination: values.destination,
    adults: Number(values.adults),
    currency: values.currency,
    limit: 10,
  });
  for (const hotel of result.results) {
    console.log(`${hotel.name} (${hotel.stars ?? "?"} stars): ${priceText(hotel.price)}`);
    console.log(`  book on the website: ${hotel.booking_url}`);
  }
  if (result.partial) {
    console.log("Some results may be missing (partial answer).");
  }
} catch (err) {
  if (!isOboTravelError(err)) {
    throw err;
  }
  console.log(`error: ${err.code}: ${err.message}`);
  if (err.retryAfterSeconds !== null) {
    console.log(`the server asks to wait ${err.retryAfterSeconds} seconds`);
  }
}
