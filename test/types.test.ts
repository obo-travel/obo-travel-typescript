/**
 * The argument types follow the server's input schemas: every schema
 * property is an argument and the required ones are required. The compiler
 * checks the types against the lists below, and the test checks the lists
 * against the tools/list fixture.
 */

import assert from "node:assert/strict";
import { describe, it } from "node:test";
import type { ToolArgsMap, ToolName } from "obo-travel";
import { loadFixture } from "./helpers.js";

type Eq<A, B> = [A] extends [B] ? ([B] extends [A] ? true : false) : false;
type RequiredKeys<T> = { [K in keyof T]-?: {} extends Pick<T, K> ? never : K }[keyof T];

const OCC = ["adults", "children", "children_ages", "rooms"] as const;

const KEYS = {
  search_destinations: ["query", "country", "latitude", "longitude", "limit"],
  search_hotels: [
    "destination", "destination_id", "check_in", "check_out", ...OCC, "latitude", "longitude", "max_distance_km",
    "min_stars", "star_ratings", "max_total_price", "min_total_price", "guest_rating_min", "meal_plan",
    "refundable_only", "hotel_name", "brand", "neighborhood", "amenities", "currency", "country", "sort", "limit",
    "offset",
  ],
  get_hotel_details: ["hotel_id"],
  get_hotel_offers: ["hotel_id", "check_in", "check_out", ...OCC, "currency", "refundable_only", "meal_plan"],
  get_offer_policies: ["offer_id", "currency"],
  get_price_calendar: ["hotel_id", "start_date", "end_date", "adults", "currency"],
  find_deals: ["destination", "nights", ...OCC, "currency"],
  plan_trips: [
    "budget", "currency", "travellers", "children", "child_ages", "rooms", "nights", "when", "min_stars",
    "flex_nights", "board", "refundable_only", "vibes", "destinations", "near_lat", "near_lng", "radius_km",
    "near_label", "free_text",
  ],
  get_trip_ideas: ["theme"],
  list_brand_hotels: ["brand", "country", "region", "currency"],
  compare_hotels: [
    "hotel_ids", "check_in", "check_out", ...OCC, "currency", "refundable_only", "meal_plan", "latitude",
    "longitude", "point_label",
  ],
  search_flexible_dates: [
    "hotel_id", "hotel_token", "destination", "destination_id", "earliest_check_in", "latest_check_out", "nights",
    ...OCC, "currency", "max_total_price", "weekends_only", "min_stars", "guest_rating_min",
  ],
  find_cheapest_weekends: ["destination", "destination_id", "weeks", "currency"],
  get_booking_link: [
    "offer_id", "hotel_id", "hotel_token", "destination", "destination_id", "check_in", "check_out", ...OCC,
    "currency", "source_context",
  ],
} as const;

const REQUIRED = {
  search_destinations: [],
  search_hotels: ["check_in", "check_out"],
  get_hotel_details: [],
  get_hotel_offers: ["check_in", "check_out"],
  get_offer_policies: ["offer_id"],
  get_price_calendar: ["start_date"],
  find_deals: ["destination"],
  plan_trips: ["budget"],
  get_trip_ideas: [],
  list_brand_hotels: ["brand"],
  compare_hotels: ["hotel_ids", "check_in", "check_out"],
  search_flexible_dates: ["earliest_check_in", "latest_check_out"],
  find_cheapest_weekends: [],
  get_booking_link: [],
} as const;

// Compile time: the lists match the argument types exactly.
const keysMatchTypes: { [N in ToolName]: Eq<keyof ToolArgsMap[N], (typeof KEYS)[N][number]> } = {
  search_destinations: true,
  search_hotels: true,
  get_hotel_details: true,
  get_hotel_offers: true,
  get_offer_policies: true,
  get_price_calendar: true,
  find_deals: true,
  plan_trips: true,
  get_trip_ideas: true,
  list_brand_hotels: true,
  compare_hotels: true,
  search_flexible_dates: true,
  find_cheapest_weekends: true,
  get_booking_link: true,
};
const requiredMatchTypes: { [N in ToolName]: Eq<RequiredKeys<ToolArgsMap[N]>, (typeof REQUIRED)[N][number]> } = {
  search_destinations: true,
  search_hotels: true,
  get_hotel_details: true,
  get_hotel_offers: true,
  get_offer_policies: true,
  get_price_calendar: true,
  find_deals: true,
  plan_trips: true,
  get_trip_ideas: true,
  list_brand_hotels: true,
  compare_hotels: true,
  search_flexible_dates: true,
  find_cheapest_weekends: true,
  get_booking_link: true,
};

describe("argument types follow the server schemas", () => {
  const tools: Array<{ name: ToolName; inputSchema: { properties: object; required?: string[] } }> =
    loadFixture("tools_list").tools;

  it("the compile time checks hold", () => {
    assert.ok(Object.values(keysMatchTypes).every((v) => v === true));
    assert.ok(Object.values(requiredMatchTypes).every((v) => v === true));
  });

  for (const tool of tools) {
    it(`${tool.name}: every schema property is an argument, required as the schema says`, () => {
      assert.deepEqual([...KEYS[tool.name]].sort(), Object.keys(tool.inputSchema.properties).sort());
      assert.deepEqual([...REQUIRED[tool.name]].sort(), [...(tool.inputSchema.required ?? [])].sort());
    });
  }
});
