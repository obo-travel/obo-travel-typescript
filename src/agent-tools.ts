/**
 * Helpers for handing these tools to a language model.
 *
 * `toolDefinitions()` returns plain definitions, `toOpenAiTools()` and
 * `toAnthropicTools()` reshape them for the two common request formats (no
 * SDK is imported), and `dispatch()` runs one tool call and always resolves
 * to a JSON string, with errors as a JSON object so the agent loop can go on.
 */

import { STATIC_TOOLS } from "./catalogue.js";
import type { OboTravelClient } from "./client.js";
import { OboTravelError } from "./errors.js";
import type { JsonObject } from "./types.js";

/** A tool definition: name, description and a JSON Schema for its input. */
export interface ToolDefinition {
  name: string;
  description: string;
  input_schema: JsonObject;
}

/** The function tool shape of the OpenAI style request format. */
export interface OpenAiTool {
  type: "function";
  function: { name: string; description: string; parameters: JsonObject };
}

/** The tool shape of the Anthropic style request format. */
export interface AnthropicTool {
  name: string;
  description: string;
  input_schema: JsonObject;
}

/** Tools that run a live price search and count against the live limits. */
export const LIVE_TOOLS: ReadonlySet<string> = new Set([
  "search_hotels",
  "get_hotel_offers",
  "get_offer_policies",
  "get_price_calendar",
  "find_deals",
  "plan_trips",
  "compare_hotels",
  "search_flexible_dates",
]);

/** Tools that answer from the catalogue without a live price search. */
export const CATALOGUE_TOOLS: ReadonlySet<string> = new Set([
  "search_destinations",
  "get_hotel_details",
  "get_trip_ideas",
  "list_brand_hotels",
  "find_cheapest_weekends",
  "get_booking_link",
]);

/** All 14 tool names. */
export const ALL_TOOLS: ReadonlySet<string> = new Set([...CATALOGUE_TOOLS, ...LIVE_TOOLS]);

const EMPTY_SCHEMA: JsonObject = { type: "object", properties: {} };

function isObject(value: unknown): value is JsonObject {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function copy<T>(value: T): T {
  return JSON.parse(JSON.stringify(value)) as T;
}

function select(source: readonly ToolDefinition[], live: boolean): ToolDefinition[] {
  // Only the 14 tools this package knows: a model is never offered a tool
  // that dispatch() would refuse.
  return source.filter((tool) => ALL_TOOLS.has(tool.name) && (live || CATALOGUE_TOOLS.has(tool.name)));
}

/**
 * Tool definitions for a model.
 *
 * Without a client the bundled static copy is used and the answer is
 * immediate. With a client the list comes from the server's `tools/list`
 * (one request) and a promise is returned. `live: false` (the default) keeps
 * the six catalogue tools; `live: true` gives all 14. Tools the server lists
 * that this package does not know are left out.
 */
export function toolDefinitions(options?: { live?: boolean; client?: undefined }): ToolDefinition[];
export function toolDefinitions(options: { live?: boolean; client: OboTravelClient }): Promise<ToolDefinition[]>;
export function toolDefinitions(
  options: { live?: boolean; client?: OboTravelClient } = {},
): ToolDefinition[] | Promise<ToolDefinition[]> {
  const live = options.live === true;
  const client = options.client;
  if (!client) {
    return select(copy(STATIC_TOOLS), live);
  }
  return client.listTools().then((tools) =>
    select(
      tools.map((tool) => ({
        name: tool.name,
        description: typeof tool.description === "string" ? tool.description : "",
        input_schema: isObject(tool.inputSchema)
          ? copy(tool.inputSchema)
          : isObject(tool["input_schema"])
            ? copy(tool["input_schema"])
            : copy(EMPTY_SCHEMA),
      })),
      live,
    ),
  );
}

/** Reshape definitions into `{ type: "function", function: {...} }`. */
export function toOpenAiTools(defs: readonly ToolDefinition[]): OpenAiTool[] {
  return defs.map((d) => ({
    type: "function",
    function: { name: d.name, description: d.description ?? "", parameters: d.input_schema ?? copy(EMPTY_SCHEMA) },
  }));
}

/** Reshape definitions into `{ name, description, input_schema }`. */
export function toAnthropicTools(defs: readonly ToolDefinition[]): AnthropicTool[] {
  return defs.map((d) => ({
    name: d.name,
    description: d.description ?? "",
    input_schema: d.input_schema ?? copy(EMPTY_SCHEMA),
  }));
}

function errorJson(code: string, message: string, retryable = false, retryAfterSeconds: number | null = null): string {
  return JSON.stringify({ error: { code, message, retryable, retry_after_seconds: retryAfterSeconds } });
}

/**
 * Run one tool call for a model and resolve to a JSON string.
 *
 * Tool and transport errors never reject: they come back as
 * `{"error": {"code", "message", "retryable", "retry_after_seconds"}}`.
 * Nothing is retried; the model or your loop decides what to do next. For
 * get_booking_link the client's sourceContext is added when the model passed
 * no `source_context` at all (an explicit null sends none).
 */
export async function dispatch(
  client: OboTravelClient,
  name: string,
  args: JsonObject | string | null | undefined,
): Promise<string> {
  if (!ALL_TOOLS.has(name)) {
    return errorJson("UNKNOWN_TOOL", `There is no tool named ${JSON.stringify(name)}.`);
  }
  let parsed: unknown = args ?? {};
  if (typeof parsed === "string") {
    if (parsed.trim() === "") {
      parsed = {};
    } else {
      try {
        parsed = JSON.parse(parsed);
      } catch {
        return errorJson("INVALID_INPUT", "The tool arguments are not valid JSON.");
      }
    }
  }
  if (parsed === null) {
    parsed = {};
  }
  if (!isObject(parsed)) {
    return errorJson("INVALID_INPUT", "The tool arguments must be a JSON object.");
  }
  let callArgs: JsonObject = parsed;
  if (name === "get_booking_link" && !("source_context" in callArgs) && client.sourceContext !== null) {
    callArgs = { ...callArgs, source_context: client.sourceContext };
  }
  try {
    const result = await client.callTool(name, callArgs);
    return JSON.stringify(result.structured);
  } catch (err) {
    if (err instanceof OboTravelError) {
      return errorJson(err.code, err.message, err.retryable, err.retryAfterSeconds);
    }
    throw err;
  }
}
