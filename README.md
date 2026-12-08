# obo-travel-typescript

A typed TypeScript client for the OBO Travel public MCP server, a read only hotel search service run by One Booking Online. It gives you one method for each of the 14 public search tools, full argument and result types, and ready made tool definitions for language model agents, with no runtime dependencies.

```bash
npm install github:obo-travel/obo-travel-typescript
```

> **Warning:** this package is not on the npm registry. Install it only from the GitHub address shown above. A package named `obo-travel` on npm or any other registry is not ours.

The package is built on install by its `prepare` script (TypeScript is a development dependency and is fetched for that step only). Node 18 or newer. With install scripts switched off (`--ignore-scripts`, or a package manager that blocks the build scripts of git dependencies) nothing is built, there is no `dist/`, and the import fails; run `npm run build` in the installed package folder (for example `node_modules/obo-travel`) to fix it.

```ts
import { OboTravelClient, priceText } from "obo-travel";

const client = new OboTravelClient();
const place = (await client.searchDestinations({ query: "Lisbon" })).candidates[0];
console.log(place?.name, place?.destination_id);

const found = await client.findCheapestWeekends({ destination_id: place?.destination_id, weeks: 8 });
for (const w of found.weekends.slice(0, 2)) {
  console.log(w.check_in, "to", w.check_out, priceText(w.price));
  // totals are indicative, from tracked prices: confirm with searchHotels
}
```

Against the mock server in `test/` it prints (real answers differ):

```text
Lisbon d_example_lisbon
2027-05-14 to 2027-05-16 180 USD
2027-05-21 to 2027-05-23 200 USD
```

Both calls above are catalogue tools: they answer from data the site already holds instead of running a live price search. [The server's page](https://onebookingonline.com/mcp) gives an overview; `client.listTools()` returns every tool with its full input schema.

## The client

```ts
import { OboTravelClient } from "obo-travel";

const client = new OboTravelClient({
  apiKey: undefined,               // optional personal key, sent as X-OBO-Key
  timeoutMs: 30_000,
  sourceContext: "github-typescript", // sent by getBookingLink; null sends nothing
  // baseUrl, userAgent, maxResponseBytes (default 8 MB) and fetch can be set too
});
```

`timeoutMs` and `maxResponseBytes` must be positive finite numbers; anything else throws a `RangeError` in the constructor.

- One method per tool, each taking one argument object: `searchDestinations`, `searchHotels`, `getHotelDetails`, `getHotelOffers`, `getOfferPolicies`, `getPriceCalendar`, `findDeals`, `planTrips`, `getTripIdeas`, `listBrandHotels`, `compareHotels`, `searchFlexibleDates`, `findCheapestWeekends`, `getBookingLink`.
- Argument names are the wire names (`check_in`, `destination_id`, `children_ages`), the same as in the tool schemas and in the results. `undefined` and `null` values are left out of the request; `false` and `0` are sent.
- Results are typed (`HotelSearch`, `HotelOffers`, `Weekends`, `BookingLink` and so on). Every field is optional, unknown fields are kept, list fields that are missing come back as empty lists, and the untouched answer is in `.raw`. New server fields never break your code.
- `client.callTool(name, args)` is the generic path. It returns `{ structured, text, correlationId, raw }` and is typed for the 14 known names.
- `client.listTools()`, `client.ping()` and `client.initialize()` are there too. You do not need to call `initialize()` first: the server is stateless.
- Occupancy: `adults` (1 to 8 per room), `children` (0 to 4 per room), `children_ages`, and `rooms` as a number or a list like `[{ adults: 2, children: [7] }]`.
- Results carry links to the website (`booking_url`, `hotel_url`, `search_url`, `planner_url`). Show them or pass them on exactly as received.
- `searchHotels` returns one page per call. To get the next page, call it again yourself with `offset: result.next_offset`.

### The personal key

A personal key makes the limits count per key instead of per address. It is only taken from the `apiKey` option, kept in a private field of the client, and never shown by `toJSON()`, `String(client)`, `util.inspect` or any error. The client refuses a key when `baseUrl` is plain http to anything other than localhost, 127.0.0.1 or ::1. Redirects are never followed (a 3xx is an error), so the key is never sent anywhere else. Keep the key out of browser code.

### Other runtimes

The client uses only `fetch`, `AbortController`, `TextDecoder` and `URL`, so it runs in Node 18+, Deno, Bun and browsers.

- Deno and Bun: clone the repository, run `npm install` (it builds `dist/`), and import `dist/index.js`.
- Browsers: bundle the package with your usual tool, or serve `dist/` as ES modules. In a browser page or a web worker (detected by a global `document` or `WorkerGlobalScope`) the client sends no `User-Agent` header at all, even when you set the `userAgent` option; outside a browser it sends the default or your value. In a browser the `Retry-After` response header is not readable across origins, so `retryAfterSeconds` on a `TransportError` is `null` there; a `ToolError` still carries it from the answer body. Calls from a web page follow the browser's cross-origin rules; when the endpoint does not allow your page, call it from your own server instead.
- Anything else: pass your own `fetch` in the options.

## Agent tools

`obo-travel/agent-tools` is for people who hand these tools to a language model.

```ts
import { OboTravelClient } from "obo-travel";
import { dispatch, toAnthropicTools, toOpenAiTools, toolDefinitions } from "obo-travel/agent-tools";

const client = new OboTravelClient();
const defs = toolDefinitions();          // the six catalogue tools; { live: true } for all 14
const tools = toAnthropicTools(defs);     // or toOpenAiTools(defs); plain objects, no SDK

const messages = [{ role: "user", content: "When is the cheapest weekend in Lisbon?" }];
for (let step = 0; step < 6; step++) {   // a step budget for the model
  const reply = await myModel(messages, tools); // your model call
  if (!reply.toolCall) {
    console.log(reply.text);
    break;
  }
  const result = await dispatch(client, reply.toolCall.name, reply.toolCall.arguments);
  messages.push({ role: "tool", content: result }); // always a JSON string
}
```

- `toolDefinitions()` reads a static copy bundled with the package. `toolDefinitions({ client })` fetches the server's own `tools/list` instead and returns a promise; it keeps only the 14 tools this package knows, so a model is never offered a tool `dispatch()` would refuse.
- `dispatch()` never rejects for tool or transport errors. It resolves to `{"error": {"code", "message", "retryable", "retry_after_seconds"}}` as JSON so your loop can go on and the model can read what went wrong. For `get_booking_link` it adds the client's `sourceContext` when the model passed none.
- `LIVE_TOOLS` and `CATALOGUE_TOOLS` are sets of tool names. Catalogue tools do not run a live price search.
- `examples/agent-loop.ts` is a complete loop with a stub model you can run as is.
- The text the server offers to assistants is at [llms-full.txt](https://onebookingonline.com/llms-full.txt); it describes the tools, their arguments and the limits, and you can add it to your system prompt.

## Tools

| Tool | What you get back | Live |
| --- | --- | --- |
| `search_destinations` | Places matching a name or a point, each with a `destination_id` and a search link | no, but a landmark lookup can count as one live call |
| `get_hotel_details` | Name, stars, rating, address, facilities and room types of one hotel | no |
| `get_trip_ideas` | Destination ideas for a theme, with reasons and search links | no |
| `list_brand_hotels` | Hotels of one brand by country and region, with from prices | no |
| `find_cheapest_weekends` | The lowest priced upcoming weekends for a place; indicative totals from tracked prices, confirm with `search_hotels` | no |
| `get_booking_link` | A link to book an offer, a hotel or a stay on the website | no |
| `search_hotels` | Hotels with prices for your dates and guests, one page per call | yes |
| `get_hotel_offers` | Room offers of one hotel with price, board, cancellation and a link each | yes |
| `get_offer_policies` | The confirmed price and cancellation and payment terms of one offer | yes |
| `get_price_calendar` | Nightly prices of one hotel across a date range | yes |
| `compare_hotels` | Prices of 2 to 4 hotels side by side for the same stay | yes |
| `find_deals` | Low priced short stays coming up in a place | yes |
| `plan_trips` | Stays that fit a total budget, with reasons | yes |
| `search_flexible_dates` | The lowest priced dates for a stay inside a window | yes |

"Live" tools run a live price search and count against the live limits. Some tools count as more than one live call; the limits section of llms-full.txt has the details. Offer ids expire after about 30 minutes.

## Errors and limits

Every failed call throws an `OboTravelError` with `code`, `message`, `retryable` and `retryAfterSeconds` (when the server sent one). The `kind` field tells the two subclasses apart:

- `kind: "tool"`, a `ToolError`: the tool answered with an error. It also has `suggestedAction`, `details` and `correlationId`. `code` is typed as the documented codes but accepts any string, so a new code from the server still arrives as a `ToolError`.
- `kind: "transport"`, a `TransportError`: HTTP, network, JSON or JSON-RPC failures. It also has `status` and `rpcCode`.

For a tool error, `retryable` is the flag the server sent. The table shows the usual value; the client falls back to it only when the server sends no flag.

| Situation | Class and `code` | Retryable |
| --- | --- | --- |
| `INVALID_INPUT`, `INVALID_DATES`, `INVALID_OCCUPANCY`, `DESTINATION_NOT_FOUND`, `DESTINATION_AMBIGUOUS`, `HOTEL_NOT_FOUND` | `ToolError` | no |
| `UNSUPPORTED_CURRENCY` | `ToolError` | as the server says |
| `NO_AVAILABILITY`, `UPSTREAM_TIMEOUT`, `UPSTREAM_ERROR`, `RATE_LIMITED`, `OFFER_EXPIRED`, `PRICE_CHANGED`, `TOOL_BUDGET_EXCEEDED`, `INTERNAL` | `ToolError` | yes |
| `OFFER_NOT_AVAILABLE`, codes this client does not know yet | `ToolError` | as the server says |
| HTTP 401: the server did not accept the personal key | `TransportError`, `INVALID_API_KEY` | no |
| A limit hit on `tools/list` or `initialize` | `TransportError`, `RATE_LIMITED` | yes |
| HTTP 503 | `TransportError`, `UNAVAILABLE` | yes |
| Network failure, timeout | `TransportError`, `NETWORK_ERROR`, `TIMEOUT` | yes |
| Bad JSON, a redirect, an answer over the size cap | `TransportError`, `INVALID_RESPONSE`, `REDIRECT`, `RESPONSE_TOO_LARGE` | no |
| Arguments that cannot become JSON (a circular object, a BigInt); nothing is sent | `TransportError`, `INVALID_ARGUMENTS` | no |

```ts
import { isOboTravelError } from "obo-travel";

try {
  await client.searchHotels({ destination: "Lisbon", check_in: "2027-05-12", check_out: "2027-05-15" });
} catch (err) {
  if (isOboTravelError(err) && err.code === "RATE_LIMITED") {
    console.log(`limit reached, the server suggests waiting ${err.retryAfterSeconds} seconds`);
  }
}
```

Limits per IP address: 30 requests a minute and 500 a day in all; live tools 10 a minute and 150 a day. A personal key, created by a user with an account on the website's developer page, makes the limits count per key instead. Some tools count as more than one live call; the limits section of llms-full.txt has the details.

The client never calls again by itself and never waits. When you get a retryable error, deciding whether and when to call again is up to you.

## What this does not do

- This client has no booking, payment or account function. Booking happens on the website, [One Booking Online](https://onebookingonline.com), through the links in each result.
- No automatic retries, no timers other than the request timeout, no loops over dates or pages, no caching.
- It does not read keys or settings from files or the environment.

## Development

```bash
npm ci
npm test
```

The package is not on the npm registry; install it from GitHub as shown above.

`npm test` builds `dist/`, compiles the tests and examples into `build-test/`, and runs them with the built-in `node:test` runner. The tests start a mock MCP server on 127.0.0.1 (`test/mock-server.ts`) that answers from invented fixtures in `test/fixtures/`. They never reach the real server. `examples/live-search.ts` makes one real live price search: run it by hand only.

## Licence

MIT. See `LICENSE`.
