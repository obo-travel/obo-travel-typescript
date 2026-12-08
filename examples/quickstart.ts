/**
 * Quickstart: catalogue tools only, no live price search.
 *
 * Resolves "Lisbon" to a destination, prints the lowest priced upcoming
 * weekends and the search link. Weekend totals are indicative (from tracked
 * prices): confirm them with a live search. Links are passed on exactly as
 * received.
 *
 *   node build-test/examples/quickstart.js [--base-url URL]
 */

import { parseArgs } from "node:util";
import { DEFAULT_BASE_URL, OboTravelClient, priceText } from "obo-travel";

const { values } = parseArgs({ options: { "base-url": { type: "string", default: DEFAULT_BASE_URL } } });
const client = new OboTravelClient({ baseUrl: values["base-url"] });

const found = await client.searchDestinations({ query: "Lisbon", limit: 3 });
const place = found.candidates[0];
if (!place || !place.destination_id) {
  console.log("No destination found.");
} else {
  console.log(`Destination: ${place.name} (${place.destination_id})`);

  const weekends = await client.findCheapestWeekends({ destination_id: place.destination_id, weeks: 8 });
  for (const w of weekends.weekends) {
    console.log(`  ${w.check_in} to ${w.check_out}: ${priceText(w.price)} (indicative)`);
  }

  console.log(`Search link: ${place.search_url}`);
}
