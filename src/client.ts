/**
 * A typed client for the OBO Travel public hotel search MCP server.
 *
 * One HTTP POST per call: nothing is sent twice, nothing waits, nothing
 * loops over dates or pages. This client has no booking, payment or account
 * function. Booking happens on the website, through the links in each
 * result; pass them on exactly as received.
 */

import { TransportError, secondsOrNull, toolErrorFromPayload } from "./errors.js";
import type {
  BookingLink,
  BrandHotels,
  CompareHotelsArgs,
  Deals,
  DestinationSearch,
  FindCheapestWeekendsArgs,
  FindDealsArgs,
  FlexibleDates,
  GetBookingLinkArgs,
  GetHotelDetailsArgs,
  GetHotelOffersArgs,
  GetOfferPoliciesArgs,
  GetPriceCalendarArgs,
  GetTripIdeasArgs,
  HotelComparison,
  HotelDetails,
  HotelOffers,
  HotelSearch,
  InitializeResult,
  JsonObject,
  ListBrandHotelsArgs,
  OfferPolicies,
  PlanTripsArgs,
  PriceCalendar,
  SearchDestinationsArgs,
  SearchFlexibleDatesArgs,
  SearchHotelsArgs,
  ServerTool,
  ToolArgsMap,
  ToolName,
  ToolResult,
  ToolResultMap,
  TripIdeas,
  TripPlan,
  Weekends,
  WithRaw,
} from "./types.js";
import { VERSION } from "./version.js";

export const DEFAULT_BASE_URL = "https://onebookingonline.com/mcp";
export const PROTOCOL_VERSIONS = ["2025-06-18", "2025-03-26", "2024-11-05"] as const;
export const DEFAULT_SOURCE_CONTEXT = "github-typescript";
/** Largest response body the client reads: 8 MB. */
export const MAX_RESPONSE_BYTES = 8 * 1024 * 1024;
export const DEFAULT_TIMEOUT_MS = 30_000;

const LOOPBACK_HOSTS = new Set(["localhost", "127.0.0.1", "::1", "[::1]"]);

// ---------------------------------------------------------------------------
// Minimal runtime shapes, so the package needs neither DOM nor Node typings.
// ---------------------------------------------------------------------------

/** The part of a fetch Response this client uses. */
export interface FetchResponseLike {
  status: number;
  type?: string;
  headers: { get(name: string): string | null };
  body?: {
    getReader(): {
      read(): Promise<{ done: boolean; value?: Uint8Array }>;
      cancel(reason?: unknown): Promise<void>;
    };
  } | null;
  arrayBuffer(): Promise<ArrayBuffer>;
}

/** The request options this client passes to fetch. */
export interface FetchInitLike {
  method: "POST";
  headers: { [name: string]: string };
  body: string;
  redirect: "manual";
  signal: unknown;
}

/** Any function shaped like the built-in fetch. */
export type FetchLike = (url: string, init: FetchInitLike) => Promise<FetchResponseLike>;

interface RuntimeGlobals {
  fetch?: FetchLike;
  setTimeout(handler: () => void, ms: number): unknown;
  clearTimeout(id: unknown): void;
  AbortController: new () => { signal: unknown; abort(): void };
  TextDecoder: new (label?: string, options?: { fatal?: boolean }) => { decode(input: Uint8Array): string };
  URL: new (input: string) => { protocol: string; hostname: string };
}

const runtime = globalThis as unknown as RuntimeGlobals;

/**
 * True when the code runs in a browser page or a web worker. There the
 * client sends no User-Agent header: a browser either drops it or asks the
 * endpoint's cross-origin rules to allow it, and the endpoint does not.
 */
export function isBrowserRuntime(): boolean {
  const g = globalThis as { document?: unknown; WorkerGlobalScope?: unknown };
  return typeof g.document !== "undefined" || typeof g.WorkerGlobalScope !== "undefined";
}

function positiveFinite(value: number, name: string): number {
  if (typeof value !== "number" || !Number.isFinite(value) || value <= 0) {
    throw new RangeError(`${name} must be a positive finite number`);
  }
  return value;
}

export interface OboTravelClientOptions {
  /** The MCP endpoint. Default `https://onebookingonline.com/mcp`. */
  baseUrl?: string;
  /**
   * Optional personal key, sent as `X-OBO-Key`. Refused over plain http
   * unless the host is localhost, 127.0.0.1 or ::1.
   */
  apiKey?: string | null;
  /** Abort a call after this many milliseconds. Default 30000; must be a positive finite number. */
  timeoutMs?: number;
  /**
   * Default `obo-travel-typescript/<version>`. Sent only outside a browser:
   * in a browser page or web worker no User-Agent header is sent, even when
   * this is set.
   */
  userAgent?: string;
  /** Sent by get_booking_link unless the call says otherwise. `null` sends none. */
  sourceContext?: string | null;
  /** A fetch to use instead of the built-in one (tests, odd runtimes). */
  fetch?: FetchLike;
  /** Largest response body to read. Default 8 MB; must be a positive finite number. */
  maxResponseBytes?: number;
}

type Headers = { get(name: string): string | null };

function isObject(value: unknown): value is JsonObject {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

/** Copy an argument object without its undefined and null values. */
export function cleanArguments(args: object | null | undefined): JsonObject {
  const out: JsonObject = {};
  if (!args) {
    return out;
  }
  for (const [key, value] of Object.entries(args)) {
    if (value !== undefined && value !== null) {
      out[key] = value;
    }
  }
  return out;
}

/**
 * Wrap a structured result: list fields that are missing become empty
 * lists, and the untouched answer stays available as `.raw` (not enumerable,
 * so JSON.stringify of the result does not repeat it).
 */
function withRaw<T>(
  structured: JsonObject,
  listFields: readonly string[],
  mapFields: readonly string[] = [],
  raw: JsonObject = structured,
): WithRaw<T> {
  const out: JsonObject = { ...structured };
  for (const field of listFields) {
    if (!Array.isArray(out[field])) {
      out[field] = [];
    }
  }
  for (const field of mapFields) {
    if (!isObject(out[field])) {
      out[field] = {};
    }
  }
  Object.defineProperty(out, "raw", { value: raw, enumerable: false });
  return out as WithRaw<T>;
}

function tooLarge(limit: number): TransportError {
  return new TransportError({
    code: "RESPONSE_TOO_LARGE",
    message: `The server answer is larger than ${limit} bytes.`,
  });
}

async function readCapped(response: FetchResponseLike, limit: number): Promise<Uint8Array> {
  const declared = secondsOrNull(response.headers.get("content-length"));
  if (declared !== null && declared > limit) {
    await response.body?.getReader().cancel().catch(() => undefined);
    throw tooLarge(limit);
  }
  const body = response.body;
  if (!body || typeof body.getReader !== "function") {
    const whole = new Uint8Array(await response.arrayBuffer());
    if (whole.byteLength > limit) {
      throw tooLarge(limit);
    }
    return whole;
  }
  const reader = body.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  let done = false;
  while (!done) {
    const step = await reader.read();
    done = step.done;
    if (step.value) {
      total += step.value.byteLength;
      if (total > limit) {
        await reader.cancel().catch(() => undefined);
        throw tooLarge(limit);
      }
      chunks.push(step.value);
    }
  }
  const out = new Uint8Array(total);
  let offset = 0;
  for (const chunk of chunks) {
    out.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return out;
}

function rpcError(error: JsonObject, status: number | null, retryAfterHeader: string | null): TransportError {
  const rpcCode = typeof error["code"] === "number" ? error["code"] : null;
  const message = typeof error["message"] === "string" && error["message"] ? error["message"] : "JSON-RPC error";
  const data = isObject(error["data"]) ? error["data"] : {};
  const retryAfter = secondsOrNull(data["retry_after_seconds"]) ?? secondsOrNull(retryAfterHeader);
  if (data["code"] === "RATE_LIMITED") {
    return new TransportError({ code: "RATE_LIMITED", message, status, rpcCode, retryable: true, retryAfterSeconds: retryAfter });
  }
  return new TransportError({
    code: typeof data["code"] === "string" && data["code"] ? data["code"] : "RPC_ERROR",
    message,
    status,
    rpcCode,
    retryable: status !== null && status >= 500,
    retryAfterSeconds: retryAfter,
  });
}

function httpError(status: number, payload: unknown, headers: Headers): TransportError {
  const retryAfter = secondsOrNull(headers.get("retry-after"));
  if (status === 401) {
    return new TransportError({
      code: "INVALID_API_KEY",
      message: "The server did not accept the API key (HTTP 401).",
      status,
      retryable: false,
    });
  }
  // A body counts as a JSON-RPC error only when it says so: a "jsonrpc"
  // member or an integer error code. Anything else falls through to the
  // HTTP status.
  if (isObject(payload) && isObject(payload["error"])) {
    const error = payload["error"];
    if ("jsonrpc" in payload || Number.isInteger(error["code"])) {
      return rpcError(error, status, headers.get("retry-after"));
    }
  }
  if (status === 503) {
    return new TransportError({
      code: "UNAVAILABLE",
      message: "The server is unavailable (HTTP 503).",
      status,
      retryable: true,
      retryAfterSeconds: retryAfter,
    });
  }
  if (status === 429) {
    return new TransportError({
      code: "RATE_LIMITED",
      message: "Too many requests (HTTP 429).",
      status,
      retryable: true,
      retryAfterSeconds: retryAfter,
    });
  }
  return new TransportError({
    code: "HTTP_ERROR",
    message: `HTTP ${status} from the server.`,
    status,
    retryable: status >= 500,
    retryAfterSeconds: retryAfter,
  });
}

function parseJson(bytes: Uint8Array): unknown {
  const text = new runtime.TextDecoder("utf-8", { fatal: true }).decode(bytes);
  return JSON.parse(text);
}

/**
 * Client for the OBO Travel MCP server.
 *
 * Every method sends exactly one request. Errors are thrown as `ToolError`
 * or `TransportError` (see `errors.ts`); nothing is retried.
 */
export class OboTravelClient {
  readonly baseUrl: string;
  readonly timeoutMs: number;
  readonly userAgent: string;
  readonly sourceContext: string | null;
  readonly maxResponseBytes: number;
  #apiKey: string | null;
  #fetch: FetchLike;
  #nextId = 1;

  constructor(options: OboTravelClientOptions = {}) {
    const baseUrl = options.baseUrl ?? DEFAULT_BASE_URL;
    let parsed: { protocol: string; hostname: string };
    try {
      parsed = new runtime.URL(baseUrl);
    } catch {
      throw new TypeError("baseUrl must be an http or https URL");
    }
    if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
      throw new TypeError("baseUrl must be an http or https URL");
    }
    const apiKey = options.apiKey ? String(options.apiKey) : null;
    if (apiKey && parsed.protocol === "http:" && !LOOPBACK_HOSTS.has(parsed.hostname)) {
      throw new TypeError("An API key needs an https baseUrl (plain http is allowed only for localhost).");
    }
    const fetchFn = options.fetch ?? (typeof runtime.fetch === "function" ? runtime.fetch.bind(globalThis) : undefined);
    if (!fetchFn) {
      throw new TypeError("No fetch is available in this runtime: pass options.fetch.");
    }
    this.baseUrl = baseUrl;
    this.timeoutMs = positiveFinite(options.timeoutMs ?? DEFAULT_TIMEOUT_MS, "timeoutMs");
    this.userAgent = options.userAgent ?? `obo-travel-typescript/${VERSION}`;
    this.sourceContext = options.sourceContext === undefined ? DEFAULT_SOURCE_CONTEXT : options.sourceContext;
    this.maxResponseBytes = positiveFinite(options.maxResponseBytes ?? MAX_RESPONSE_BYTES, "maxResponseBytes");
    this.#apiKey = apiKey;
    this.#fetch = fetchFn;
  }

  /** Whether a personal key was given. The key itself is never exposed. */
  get hasApiKey(): boolean {
    return this.#apiKey !== null;
  }

  toJSON(): JsonObject {
    return {
      baseUrl: this.baseUrl,
      timeoutMs: this.timeoutMs,
      userAgent: this.userAgent,
      sourceContext: this.sourceContext,
      maxResponseBytes: this.maxResponseBytes,
      hasApiKey: this.hasApiKey,
    };
  }

  toString(): string {
    return `OboTravelClient(${this.baseUrl}${this.hasApiKey ? ", with key" : ""})`;
  }

  /** What Node's util.inspect shows. */
  [Symbol.for("nodejs.util.inspect.custom")](): string {
    return `OboTravelClient ${JSON.stringify(this.toJSON())}`;
  }

  /** What Deno's console shows. */
  [Symbol.for("Deno.customInspect")](): string {
    return `OboTravelClient ${JSON.stringify(this.toJSON())}`;
  }

  // -------------------------------------------------------------------------
  // Transport
  // -------------------------------------------------------------------------

  async #post(message: JsonObject): Promise<{ payload: JsonObject | null; headers: Headers }> {
    // Serialised before anything is sent: arguments that cannot become JSON
    // (a circular object, a BigInt) are the caller's mistake, not a network
    // failure, so they throw a TransportError that is not retryable.
    let body: string;
    try {
      body = JSON.stringify(message);
    } catch (err) {
      const name = err instanceof Error ? err.name : "Error";
      throw new TransportError({
        code: "INVALID_ARGUMENTS",
        message: `The request could not be serialised as JSON (${name}); nothing was sent.`,
        retryable: false,
      });
    }
    const headers: { [name: string]: string } = {
      "Content-Type": "application/json",
      Accept: "application/json",
    };
    if (!isBrowserRuntime()) {
      headers["User-Agent"] = this.userAgent;
    }
    if (this.#apiKey !== null) {
      headers["X-OBO-Key"] = this.#apiKey;
    }
    const controller = new runtime.AbortController();
    let timedOut = false;
    const timer = runtime.setTimeout(() => {
      timedOut = true;
      controller.abort();
    }, this.timeoutMs);
    let response: FetchResponseLike;
    let bytes: Uint8Array;
    try {
      try {
        response = await this.#fetch(this.baseUrl, {
          method: "POST",
          headers,
          body,
          redirect: "manual",
          signal: controller.signal,
        });
      } catch (err) {
        throw this.#networkError(err, timedOut);
      }
      if (response.type === "opaqueredirect" || (response.status >= 300 && response.status < 400)) {
        await response.body?.getReader().cancel().catch(() => undefined);
        throw new TransportError({
          code: "REDIRECT",
          message: `The server answered with a redirect (HTTP ${response.status}); redirects are not followed.`,
          status: response.status || null,
        });
      }
      try {
        bytes = await readCapped(response, this.maxResponseBytes);
      } catch (err) {
        if (err instanceof TransportError) {
          throw err;
        }
        throw this.#networkError(err, timedOut);
      }
    } finally {
      runtime.clearTimeout(timer);
    }

    const status = response.status;
    if (status < 200 || status >= 300) {
      let payload: unknown = null;
      try {
        payload = parseJson(bytes);
      } catch {
        payload = null;
      }
      throw httpError(status, payload, response.headers);
    }
    if (status === 202 || bytes.byteLength === 0) {
      return { payload: null, headers: response.headers };
    }
    let payload: unknown;
    try {
      payload = parseJson(bytes);
    } catch {
      throw new TransportError({ code: "INVALID_RESPONSE", message: "The server answered with invalid JSON.", status });
    }
    if (!isObject(payload)) {
      throw new TransportError({ code: "INVALID_RESPONSE", message: "The server answered with an unexpected JSON value.", status });
    }
    return { payload, headers: response.headers };
  }

  #networkError(err: unknown, timedOut: boolean): TransportError {
    if (timedOut) {
      return new TransportError({ code: "TIMEOUT", message: `The request timed out after ${this.timeoutMs} ms.`, retryable: true });
    }
    // Only the error's name: messages of some runtimes repeat request details.
    const name = err instanceof Error ? err.name : "Error";
    return new TransportError({ code: "NETWORK_ERROR", message: `Could not reach the server (${name}).`, retryable: true });
  }

  async #rpc(method: string, params?: JsonObject): Promise<{ result: JsonObject; headers: Headers }> {
    const message: JsonObject = { jsonrpc: "2.0", id: this.#nextId++, method };
    if (params !== undefined) {
      message["params"] = params;
    }
    const { payload, headers } = await this.#post(message);
    if (payload === null) {
      throw new TransportError({ code: "INVALID_RESPONSE", message: "The server sent no answer to a request." });
    }
    if (isObject(payload["error"])) {
      throw rpcError(payload["error"], null, headers.get("retry-after"));
    }
    const result = payload["result"];
    if (!isObject(result)) {
      throw new TransportError({ code: "INVALID_RESPONSE", message: "The server answer has no result object." });
    }
    return { result, headers };
  }

  // -------------------------------------------------------------------------
  // Protocol methods
  // -------------------------------------------------------------------------

  /** Optional handshake; the server is stateless, so tools work without it. */
  async initialize(protocolVersion: string = PROTOCOL_VERSIONS[0]): Promise<InitializeResult> {
    const { result } = await this.#rpc("initialize", {
      protocolVersion,
      capabilities: {},
      clientInfo: { name: "obo-travel-typescript", version: VERSION },
    });
    return result;
  }

  async ping(): Promise<JsonObject> {
    const { result } = await this.#rpc("ping");
    return result;
  }

  /** The server's own tool list (name, description, inputSchema). */
  async listTools(): Promise<ServerTool[]> {
    const { result } = await this.#rpc("tools/list");
    const tools = result["tools"];
    return Array.isArray(tools) ? (tools.filter((t) => isObject(t) && typeof t["name"] === "string") as ServerTool[]) : [];
  }

  /**
   * Call any tool by name. Undefined and null arguments are left out.
   * Throws a ToolError when the tool answers `isError: true`.
   */
  callTool<N extends ToolName>(name: N, args?: ToolArgsMap[N]): Promise<ToolResult<ToolResultMap[N]>>;
  callTool(name: string, args?: object | null): Promise<ToolResult<JsonObject>>;
  async callTool(name: string, args?: object | null): Promise<ToolResult<JsonObject>> {
    const { result, headers } = await this.#rpc("tools/call", { name, arguments: cleanArguments(args) });
    const content = Array.isArray(result["content"]) ? result["content"] : [];
    const text = content
      .filter((part): part is JsonObject => isObject(part) && part["type"] === "text" && typeof part["text"] === "string")
      .map((part) => part["text"] as string)
      .join("\n");
    let structured: JsonObject = {};
    if (isObject(result["structuredContent"])) {
      structured = result["structuredContent"];
    } else if (text) {
      try {
        const parsed: unknown = JSON.parse(text);
        structured = isObject(parsed) ? parsed : {};
      } catch {
        structured = {};
      }
    }
    const meta = isObject(result["_meta"]) ? result["_meta"] : {};
    const correlationId = typeof meta["correlation_id"] === "string" ? meta["correlation_id"] : null;
    if (result["isError"] === true) {
      throw toolErrorFromPayload(structured["error"], correlationId, headers.get("retry-after"));
    }
    return { name, structured, text, correlationId, raw: result };
  }

  async #tool<N extends ToolName>(
    name: N,
    args: object,
    listFields: readonly string[],
    mapFields: readonly string[] = [],
  ): Promise<WithRaw<ToolResultMap[N]>> {
    const { structured } = await this.callTool(name, args);
    return withRaw<ToolResultMap[N]>(structured, listFields, mapFields);
  }

  // -------------------------------------------------------------------------
  // Catalogue tools: answer from data the site holds, no live price search
  // -------------------------------------------------------------------------

  /** Places matching a name or a point, each with a destination_id. */
  async searchDestinations(args: SearchDestinationsArgs = {}): Promise<WithRaw<DestinationSearch>> {
    const { structured } = await this.callTool("search_destinations", args);
    // Without a query the server lists covered cities under "destinations".
    const filled =
      !Array.isArray(structured["candidates"]) && Array.isArray(structured["destinations"])
        ? { ...structured, candidates: structured["destinations"] }
        : structured;
    return withRaw<DestinationSearch>(filled, ["candidates"], [], structured);
  }

  /** Static details of one hotel. */
  getHotelDetails(args: GetHotelDetailsArgs = {}): Promise<WithRaw<HotelDetails>> {
    return this.#tool("get_hotel_details", args, []);
  }

  /** Destination ideas for a theme. */
  getTripIdeas(args: GetTripIdeasArgs = {}): Promise<WithRaw<TripIdeas>> {
    return this.#tool("get_trip_ideas", args, ["ideas", "available_themes"]);
  }

  /** Hotels of one brand with from prices. */
  listBrandHotels(args: ListBrandHotelsArgs): Promise<WithRaw<BrandHotels>> {
    return this.#tool("list_brand_hotels", args, ["regions", "countries", "hotels"]);
  }

  /** The lowest priced upcoming weekends: indicative, from tracked prices. */
  findCheapestWeekends(args: FindCheapestWeekendsArgs = {}): Promise<WithRaw<Weekends>> {
    return this.#tool("find_cheapest_weekends", args, ["weekends"]);
  }

  /**
   * A link to book on the website. Pass the URL on exactly as received.
   * `source_context` left out: the client's sourceContext is sent; `null`: none.
   */
  getBookingLink(args: GetBookingLinkArgs = {}): Promise<WithRaw<BookingLink>> {
    const withContext =
      args.source_context === undefined ? { ...args, source_context: this.sourceContext } : args;
    return this.#tool("get_booking_link", withContext, []);
  }

  // -------------------------------------------------------------------------
  // Live tools: each call runs a live price search and counts against the
  // live limits
  // -------------------------------------------------------------------------

  /** Live hotel search. One page per call: pass `next_offset` as `offset` yourself. */
  searchHotels(args: SearchHotelsArgs): Promise<WithRaw<HotelSearch>> {
    return this.#tool("search_hotels", args, ["results"]);
  }

  /** Live room offers of one hotel. Offer ids expire after about 30 minutes. */
  getHotelOffers(args: GetHotelOffersArgs): Promise<WithRaw<HotelOffers>> {
    return this.#tool("get_hotel_offers", args, ["offers"]);
  }

  /** Live check of one offer: confirmed price, cancellation and payment terms. */
  getOfferPolicies(args: GetOfferPoliciesArgs): Promise<WithRaw<OfferPolicies>> {
    return this.#tool("get_offer_policies", args, ["penalties"]);
  }

  /** Live nightly prices of one hotel. */
  getPriceCalendar(args: GetPriceCalendarArgs): Promise<WithRaw<PriceCalendar>> {
    return this.#tool("get_price_calendar", args, [], ["nights"]);
  }

  /** Live. Low priced short stays coming up in a place. */
  findDeals(args: FindDealsArgs): Promise<WithRaw<Deals>> {
    return this.#tool("find_deals", args, ["deals", "windows_checked", "windows_skipped"]);
  }

  /** Live. Stays that fit a total budget. */
  planTrips(args: PlanTripsArgs): Promise<WithRaw<TripPlan>> {
    return this.#tool("plan_trips", args, ["offers"]);
  }

  /** Live comparison of 2 to 4 hotels for the same stay. */
  compareHotels(args: CompareHotelsArgs): Promise<WithRaw<HotelComparison>> {
    return this.#tool("compare_hotels", args, ["comparison", "shared_amenities"]);
  }

  /** Live. The lowest priced dates inside a window; the server picks the windows. */
  searchFlexibleDates(args: SearchFlexibleDatesArgs): Promise<WithRaw<FlexibleDates>> {
    return this.#tool("search_flexible_dates", args, ["results"]);
  }
}
