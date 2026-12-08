import assert from "node:assert/strict";
import { after, before, beforeEach, describe, it } from "node:test";
import { OboTravelClient, VERSION, isOboTravelError, priceText } from "obo-travel";
import { cannedFetch, loadFixture, startMock, toolAnswer, type MockMcpServer } from "./helpers.js";

let mock: MockMcpServer;
let client: OboTravelClient;

// Hooks are registered inside each describe block: Node 18 runs root level
// beforeEach hooks around suites too, before the root before hook ends.
function setup(): void {
  before(async () => {
    mock = await startMock();
    client = new OboTravelClient({ baseUrl: mock.url });
  });
  after(async () => {
    await mock.stop();
  });
  beforeEach(() => {
    mock.reset();
  });
}

type Case = {
  tool: string;
  call: (c: OboTravelClient) => Promise<any>;
  sent: Record<string, unknown>;
  check: (r: any) => void;
};

const STAY = { check_in: "2027-05-12", check_out: "2027-05-15" };

const CASES: Case[] = [
  {
    tool: "search_destinations",
    call: (c) => c.searchDestinations({ query: "Lisbon", country: "PT", limit: 3 }),
    sent: { query: "Lisbon", country: "PT", limit: 3 },
    check: (r) => {
      assert.equal(r.candidates.length, 2);
      assert.equal(r.candidates[0].destination_id, "d_example_lisbon");
      assert.equal(r.candidates[0].type, "city");
      assert.deepEqual(r.candidates[0].aliases, ["Lisboa"]);
      assert.equal(r.translated_query, null);
      assert.equal(r.incomplete, false);
    },
  },
  {
    tool: "search_hotels",
    call: (c) =>
      c.searchHotels({
        ...STAY,
        destination: "Lisbon",
        adults: 2,
        rooms: [{ adults: 2, children: [7] }],
        star_ratings: [4, 5],
        amenities: ["pool"],
        limit: 10,
        offset: 0,
      }),
    sent: {
      ...STAY,
      destination: "Lisbon",
      adults: 2,
      rooms: [{ adults: 2, children: [7] }],
      star_ratings: [4, 5],
      amenities: ["pool"],
      limit: 10,
      offset: 0,
    },
    check: (r) => {
      assert.equal(r.results.length, 2);
      const [first, second] = r.results;
      assert.equal(first.hotel_id, "h_example_001");
      assert.equal(first.guest_rating.score, 8.5);
      assert.equal(first.recommendation.mode, "value");
      assert.equal(second.guest_rating, null);
      assert.equal(second.freshness.quoted_at, null);
      assert.equal(second.freshness.age_seconds, null);
      assert.equal(priceText(first.price), "300 USD");
      assert.equal(r.next_offset, null);
      assert.equal(r.nights, 3);
    },
  },
  {
    tool: "get_hotel_details",
    call: (c) => c.getHotelDetails({ hotel_id: "h_example_001" }),
    sent: { hotel_id: "h_example_001" },
    check: (r) => {
      assert.equal(r.hotel.name, "Harbour View Hotel");
      assert.equal(r.hotel.rooms.length, 2);
      assert.deepEqual(r.hotel.coordinates, { lat: 38.7, lng: -9.13 });
    },
  },
  {
    tool: "get_hotel_offers",
    call: (c) => c.getHotelOffers({ hotel_id: "h_example_001", ...STAY, adults: 2, refundable_only: false }),
    sent: { hotel_id: "h_example_001", ...STAY, adults: 2, refundable_only: false },
    check: (r) => {
      assert.equal(r.offers.length, 2);
      const [a, b] = r.offers;
      assert.equal(a.room, "Double Room");
      assert.equal(a.payment.timing, "reserve_now_pay_later");
      assert.equal(a.price.taxes_included, false);
      assert.equal(a.price.extra_charges[0].amount.currency, "EUR");
      assert.equal(a.price.extra_charges[0].payable_at, "property");
      assert.equal(a.cancellation.penalties.length, 1);
      assert.equal(b.refundable, false);
      assert.equal(b.price.taxes_included, null);
      assert.equal(b.availability.status, "limited");
      assert.equal(b.availability.rooms_left, 2);
      assert.equal(r.summary.cheapest_total.amount, 300);
    },
  },
  {
    tool: "get_offer_policies",
    call: (c) => c.getOfferPolicies({ offer_id: "0123456789abcdef01234567", currency: "EUR" }),
    sent: { offer_id: "0123456789abcdef01234567", currency: "EUR" },
    check: (r) => {
      assert.equal(r.confirmed_price.total_price, 300);
      assert.equal(r.confirmed_price.per_night_usd, 100);
      assert.equal(r.price_changed_since_search, false);
      assert.equal(r.penalties.length, 2);
      assert.equal(r.penalties[0].kind, "percent");
      assert.equal(r.penalties[0].fee_percent, 50);
      assert.equal(r.penalties[0].fee_money.amount, 150);
      assert.equal(r.penalties[1].kind, "nights");
      assert.equal(r.penalties[1].fee_money, null);
      assert.equal(r.cancellation.kind, "free_cancellation");
      assert.equal(r.hotel.hotel_id, "h_example_001");
      assert.equal(r.payment.timing, "pay_now");
    },
  },
  {
    tool: "get_price_calendar",
    call: (c) => c.getPriceCalendar({ hotel_id: "h_example_001", start_date: "2027-05-01", end_date: "2027-05-05" }),
    sent: { hotel_id: "h_example_001", start_date: "2027-05-01", end_date: "2027-05-05" },
    check: (r) => {
      assert.equal(r.nights["2027-05-03"], 90);
      assert.equal(r.nights["2027-05-04"], null);
      assert.equal(r.cheapest_night.date, "2027-05-03");
    },
  },
  {
    tool: "find_deals",
    call: (c) => c.findDeals({ destination: "Lisbon", nights: 2, adults: 2 }),
    sent: { destination: "Lisbon", nights: 2, adults: 2 },
    check: (r) => {
      assert.equal(r.deals.length, 1);
      assert.equal(r.deals[0].hotel, "Harbour View Hotel");
      assert.ok(r.windows_checked.length > 0);
      assert.ok(r.windows_checked.every((d: unknown) => typeof d === "string"));
      assert.ok(Array.isArray(r.windows_skipped));
      assert.equal(r.destination, "Lisbon");
      assert.equal(r.nights, 2);
    },
  },
  {
    tool: "plan_trips",
    call: (c) => c.planTrips({ budget: 1000, travellers: 2, nights: 3, vibes: ["beach"], min_stars: 0 }),
    sent: { budget: 1000, travellers: 2, nights: 3, vibes: ["beach"], min_stars: 0 },
    check: (r) => {
      assert.equal(r.offers.length, 1);
      assert.equal(r.offers[0].leftover, 760);
      assert.equal(r.offers[0].over_budget, false);
      assert.match(r.planner_url, /travel-budget-planner/);
    },
  },
  {
    tool: "get_trip_ideas",
    call: (c) => c.getTripIdeas({ theme: "city_break" }),
    sent: { theme: "city_break" },
    check: (r) => {
      assert.equal(r.ideas[0].city, "Lisbon");
      assert.deepEqual(r.available_themes, ["city_break", "beach", "family"]);
    },
  },
  {
    tool: "list_brand_hotels",
    call: (c) => c.listBrandHotels({ brand: "Example Collection", country: "PT" }),
    sent: { brand: "Example Collection", country: "PT" },
    check: (r) => {
      assert.equal(r.from_price.amount, 80);
      assert.equal(r.hotels.length, 1);
      assert.equal(r.brand.name, "Example Collection");
      assert.equal(r.brand.slug, "example-collection");
      assert.equal(r.brand.countries, 1);
      assert.equal(r.countries[0].code, "PT");
      assert.equal(r.regions[0].region, "europe");
    },
  },
  {
    tool: "compare_hotels",
    call: (c) => c.compareHotels({ hotel_ids: ["h_example_001", "h_example_002"], ...STAY, adults: 2 }),
    sent: { hotel_ids: ["h_example_001", "h_example_002"], ...STAY, adults: 2 },
    check: (r) => {
      assert.equal(r.comparison.length, 2);
      assert.equal(r.comparison[1].cheapest_refundable_total, null);
      assert.equal(r.winners.cheapest, "h_example_002");
      assert.deepEqual(r.shared_amenities, ["Free WiFi"]);
    },
  },
  {
    tool: "search_flexible_dates",
    call: (c) =>
      c.searchFlexibleDates({
        earliest_check_in: "2027-05-01",
        latest_check_out: "2027-05-31",
        hotel_id: "h_example_001",
        nights: 3,
        weekends_only: false,
      }),
    sent: {
      earliest_check_in: "2027-05-01",
      latest_check_out: "2027-05-31",
      hotel_id: "h_example_001",
      nights: 3,
      weekends_only: false,
    },
    check: (r) => {
      assert.equal(r.mode, "hotel");
      assert.equal(r.results[0].savings_vs_median, 30);
      assert.equal(r.median_total, 330);
    },
  },
  {
    tool: "find_cheapest_weekends",
    call: (c) => c.findCheapestWeekends({ destination_id: "d_example_lisbon", weeks: 8, currency: "USD" }),
    sent: { destination_id: "d_example_lisbon", weeks: 8, currency: "USD" },
    check: (r) => {
      assert.equal(r.destination, "Lisbon");
      assert.equal(r.country, "Portugal");
      assert.equal(r.weekends.length, 2);
      assert.equal(priceText(r.weekends[0].price), "180 USD");
      assert.equal(typeof r.note, "string");
    },
  },
  {
    tool: "get_booking_link",
    call: (c) => c.getBookingLink({ hotel_id: "h_example_001", ...STAY, adults: 2, rooms: 1 }),
    sent: { hotel_id: "h_example_001", ...STAY, adults: 2, rooms: 1, source_context: "github-typescript" },
    check: (r) => {
      assert.equal(r.url, loadFixture("get_booking_link").url);
      assert.equal(r.link.room_name, "Double Room");
      assert.equal(r.revalidate, true);
    },
  },
];

describe("one method per tool", () => {
  setup();
  it("covers all 14 tools", () => {
    assert.equal(new Set(CASES.map((c) => c.tool)).size, 14);
  });

  for (const c of CASES) {
    it(`${c.tool}: sends the right JSON-RPC body and parses its fixture`, async () => {
      const result = await c.call(client);
      assert.equal(mock.requests.length, 1, "exactly one request");
      const body = mock.calls()[0];
      assert.equal(body.jsonrpc, "2.0");
      assert.equal(body.method, "tools/call");
      assert.equal(typeof body.id, "number");
      assert.deepEqual(body.params, { name: c.tool, arguments: c.sent });
      c.check(result);
      assert.deepEqual(result.raw, loadFixture(c.tool), "raw keeps the whole answer");
      assert.equal(Object.keys(result).includes("raw"), false, "raw is not enumerable");
    });
  }

  it("links are passed on exactly as received", async () => {
    const r = await client.searchHotels({ ...STAY, destination: "Lisbon" });
    const fixture = loadFixture("search_hotels");
    assert.equal(r.results[0]!.booking_url, fixture.results[0].booking_url);
    assert.equal(r.all_results_url, fixture.all_results_url);
  });
});

describe("arguments", () => {
  setup();
  it("drops undefined and null, keeps false and 0", async () => {
    await client.searchHotels({
      ...STAY,
      destination: undefined,
      destination_id: null,
      refundable_only: false,
      offset: 0,
      min_stars: 0,
      currency: undefined,
    });
    assert.deepEqual(mock.calls()[0].params.arguments, { ...STAY, refundable_only: false, offset: 0, min_stars: 0 });
  });

  it("callTool drops undefined and null too", async () => {
    const r = await client.callTool("get_trip_ideas", { theme: undefined, extra: null } as any);
    assert.deepEqual(mock.calls()[0].params, { name: "get_trip_ideas", arguments: {} });
    assert.equal(r.correlationId, "corr_mock_0001");
    assert.equal(r.name, "get_trip_ideas");
    assert.deepEqual(r.structured, loadFixture("get_trip_ideas"));
    assert.equal(JSON.parse(r.text).theme, "city_break");
  });

  it("uses a new id for each request", async () => {
    await client.ping();
    await client.ping();
    const [a, b] = mock.calls();
    assert.notEqual(a.id, b.id);
  });
});

describe("protocol methods", () => {
  setup();
  it("initialize sends the default protocol version and client info", async () => {
    const r = await client.initialize();
    const body = mock.calls()[0];
    assert.equal(body.method, "initialize");
    assert.equal(body.params.protocolVersion, "2025-06-18");
    assert.deepEqual(body.params.clientInfo, { name: "obo-travel-typescript", version: VERSION });
    assert.equal(r.protocolVersion, "2025-06-18");
    assert.equal(typeof r.instructions, "string");
  });

  it("initialize accepts an older protocol version", async () => {
    const r = await client.initialize("2024-11-05");
    assert.equal(r.protocolVersion, "2024-11-05");
  });

  it("ping", async () => {
    assert.deepEqual(await client.ping(), {});
    assert.equal(mock.calls()[0].method, "ping");
    assert.equal("params" in mock.calls()[0], false);
  });

  it("listTools returns the 14 tools", async () => {
    const tools = await client.listTools();
    assert.equal(tools.length, 14);
    assert.ok(tools.every((t) => typeof t.name === "string" && typeof t.inputSchema === "object"));
  });

  it("sends JSON with the documented headers and the User-Agent", async () => {
    await client.ping();
    const headers = mock.requests[0]!.headers;
    assert.equal(headers["content-type"], "application/json");
    assert.equal(headers["user-agent"], `obo-travel-typescript/${VERSION}`);
    assert.equal(headers["x-obo-key"], undefined);
  });

  it("a custom User-Agent is used as given", async () => {
    const c = new OboTravelClient({ baseUrl: mock.url, userAgent: "my-app/1.0" });
    await c.ping();
    assert.equal(mock.requests[0]!.headers["user-agent"], "my-app/1.0");
  });
});

describe("User-Agent only outside a browser", () => {
  const g = globalThis as Record<string, unknown>;

  it("outside a browser the default User-Agent is sent", async () => {
    const fetch = cannedFetch({ jsonrpc: "2.0", id: 1, result: {} });
    await new OboTravelClient({ fetch }).ping();
    assert.equal(fetch.requests[0]!.init.headers["User-Agent"], `obo-travel-typescript/${VERSION}`);
  });

  it("outside a browser the caller's User-Agent is sent", async () => {
    const fetch = cannedFetch({ jsonrpc: "2.0", id: 1, result: {} });
    await new OboTravelClient({ fetch, userAgent: "my-app/1.0" }).ping();
    assert.equal(fetch.requests[0]!.init.headers["User-Agent"], "my-app/1.0");
  });

  for (const marker of ["document", "WorkerGlobalScope"]) {
    it(`with a global ${marker} no User-Agent is sent, even when the caller set one`, async () => {
      assert.equal(marker in g, false);
      g[marker] = {};
      try {
        const fetch = cannedFetch({ jsonrpc: "2.0", id: 1, result: {} });
        await new OboTravelClient({ fetch }).ping();
        await new OboTravelClient({ fetch, userAgent: "my-app/1.0" }).ping();
        assert.equal(fetch.requests.length, 2);
        for (const { init } of fetch.requests) {
          assert.equal(
            Object.keys(init.headers).some((h) => h.toLowerCase() === "user-agent"),
            false,
          );
          assert.equal(init.headers["Content-Type"], "application/json");
        }
      } finally {
        delete g[marker];
      }
    });
  }
});

describe("arguments that cannot become JSON", () => {
  for (const [label, value] of [
    ["a BigInt", () => ({ limit: BigInt(3) })],
    ["a circular object", () => {
      const loop: Record<string, unknown> = { a: 1 };
      loop["self"] = loop;
      return { query: loop };
    }],
  ] as const) {
    it(`${label} throws a TransportError that is not retryable, and nothing is sent`, async () => {
      const fetch = cannedFetch({ jsonrpc: "2.0", id: 1, result: {} });
      const c = new OboTravelClient({ fetch });
      await assert.rejects(c.callTool("search_destinations", value()), (err: any) => {
        assert.ok(isOboTravelError(err));
        assert.equal(err.kind, "transport");
        assert.equal(err.code, "INVALID_ARGUMENTS");
        assert.equal(err.retryable, false);
        return true;
      });
      assert.equal(fetch.requests.length, 0);
    });
  }
});

describe("constructor limits", () => {
  for (const bad of [0, -1, Number.NaN, Number.POSITIVE_INFINITY, "100" as unknown as number]) {
    it(`timeoutMs ${String(bad)} is refused`, () => {
      assert.throws(() => new OboTravelClient({ fetch: cannedFetch({}), timeoutMs: bad }), RangeError);
    });
    it(`maxResponseBytes ${String(bad)} is refused`, () => {
      assert.throws(() => new OboTravelClient({ fetch: cannedFetch({}), maxResponseBytes: bad }), RangeError);
    });
  }

  it("positive values are kept", () => {
    const c = new OboTravelClient({ fetch: cannedFetch({}), timeoutMs: 5, maxResponseBytes: 1024 });
    assert.equal(c.timeoutMs, 5);
    assert.equal(c.maxResponseBytes, 1024);
  });
});

describe("tolerant results", () => {
  setup();
  it("unknown fields are kept and missing lists become empty", async () => {
    const fetch = cannedFetch(toolAnswer({ brand_new_field: { a: 1 } }));
    const c = new OboTravelClient({ fetch });
    const r = await c.searchHotels(STAY);
    assert.deepEqual(r.results, []);
    assert.deepEqual(r["brand_new_field"], { a: 1 });
    assert.deepEqual(r.raw, { brand_new_field: { a: 1 } });
    assert.equal(fetch.requests.length, 1);
  });

  it("falls back to the text content when structuredContent is missing", async () => {
    const answer = toolAnswer({}) as any;
    delete answer.result.structuredContent;
    answer.result.content = [{ type: "text", text: JSON.stringify({ weekends: [{ check_in: "2027-01-01" }] }) }];
    const c = new OboTravelClient({ fetch: cannedFetch(answer) });
    const r = await c.findCheapestWeekends({ destination: "Lisbon" });
    assert.equal(r.weekends[0]!.check_in, "2027-01-01");
  });

  it("search_destinations without a query: destinations fill candidates", async () => {
    const answer = toolAnswer({
      destinations: [{ destination_id: "d_a", name: "Alpha", type: "city" }],
      count: 1,
    });
    const fetch = cannedFetch(answer);
    const r = await new OboTravelClient({ fetch }).searchDestinations({ country: "PT" });
    assert.equal(r.candidates.length, 1);
    assert.equal(r.candidates[0]!.destination_id, "d_a");
    assert.equal(r.destinations?.[0]?.name, "Alpha");
    assert.equal("candidates" in r.raw, false, "raw stays as received");
    assert.deepEqual(JSON.parse(fetch.requests[0]!.init.body).params.arguments, { country: "PT" });
  });

  it("search_destinations keeps candidates when both lists come", async () => {
    const answer = toolAnswer({ candidates: [{ name: "C" }], destinations: [{ name: "D" }] });
    const r = await new OboTravelClient({ fetch: cannedFetch(answer) }).searchDestinations({ query: "x" });
    assert.equal(r.candidates[0]!.name, "C");
  });

  it("a missing price calendar map becomes an empty object", async () => {
    const c = new OboTravelClient({ fetch: cannedFetch(toolAnswer({})) });
    const r = await c.getPriceCalendar({ hotel_id: "h", start_date: "2027-01-01" });
    assert.deepEqual(r.nights, {});
  });

  it("priceText handles missing amounts", () => {
    assert.equal(priceText(null), "price unknown");
    assert.equal(priceText({ total: null }), "price unknown");
    assert.equal(priceText({ amount: 12, currency: "EUR" }), "12 EUR");
  });
});
