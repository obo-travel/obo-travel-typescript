/**
 * Errors thrown by the OBO Travel client.
 *
 * Nothing in this package calls again by itself or waits. When an error
 * says it is retryable, you decide whether and when to call again;
 * `retryAfterSeconds` carries the server's hint when it sent one.
 */

/** Tool error codes that mean "change the request". */
export const NON_RETRYABLE_CODES: ReadonlySet<string> = new Set([
  "INVALID_INPUT",
  "INVALID_DATES",
  "INVALID_OCCUPANCY",
  "DESTINATION_NOT_FOUND",
  "DESTINATION_AMBIGUOUS",
  "HOTEL_NOT_FOUND",
  "UNSUPPORTED_CURRENCY",
]);

/** Tool error codes that may succeed on a later call. */
export const RETRYABLE_CODES: ReadonlySet<string> = new Set([
  "NO_AVAILABILITY",
  "UPSTREAM_TIMEOUT",
  "UPSTREAM_ERROR",
  "RATE_LIMITED",
  "OFFER_EXPIRED",
  "PRICE_CHANGED",
  "TOOL_BUDGET_EXCEEDED",
  "INTERNAL",
]);

/** The tool error codes the server documents today. */
export type KnownToolErrorCode =
  | "INVALID_INPUT"
  | "INVALID_DATES"
  | "INVALID_OCCUPANCY"
  | "DESTINATION_NOT_FOUND"
  | "DESTINATION_AMBIGUOUS"
  | "HOTEL_NOT_FOUND"
  | "UNSUPPORTED_CURRENCY"
  | "NO_AVAILABILITY"
  | "UPSTREAM_TIMEOUT"
  | "UPSTREAM_ERROR"
  | "RATE_LIMITED"
  | "OFFER_EXPIRED"
  | "PRICE_CHANGED"
  | "TOOL_BUDGET_EXCEEDED"
  | "INTERNAL"
  | "OFFER_NOT_AVAILABLE";

/** A known code, or any other string a newer server may send. */
export type ToolErrorCode = KnownToolErrorCode | (string & {});

/** Codes this client gives to transport errors. */
export type TransportErrorCode =
  | "INVALID_API_KEY"
  | "TIMEOUT"
  | "NETWORK_ERROR"
  | "REDIRECT"
  | "RESPONSE_TOO_LARGE"
  | "INVALID_RESPONSE"
  | "UNAVAILABLE"
  | "RATE_LIMITED"
  | "HTTP_ERROR"
  | "RPC_ERROR"
  | "INVALID_ARGUMENTS"
  | (string & {});

/** Base class of every error this package throws for a failed call. */
export abstract class OboTravelError extends Error {
  abstract readonly kind: "tool" | "transport";
  readonly code: string;
  readonly retryable: boolean;
  /** Seconds the server asked you to wait, when it said so. */
  readonly retryAfterSeconds: number | null;

  protected constructor(message: string, code: string, retryable: boolean, retryAfterSeconds: number | null) {
    super(message);
    this.code = code;
    this.retryable = retryable;
    this.retryAfterSeconds = retryAfterSeconds;
  }
}

export interface ToolErrorInit {
  code: ToolErrorCode;
  message: string;
  retryable?: boolean | null;
  suggestedAction?: string | null;
  details?: { [key: string]: unknown } | null;
  correlationId?: string | null;
  retryAfterSeconds?: number | null;
}

/** A tool answered with `isError: true`. */
export class ToolError extends OboTravelError {
  readonly kind = "tool" as const;
  declare readonly code: ToolErrorCode;
  readonly suggestedAction: string | null;
  readonly details: { [key: string]: unknown };
  readonly correlationId: string | null;

  constructor(init: ToolErrorInit) {
    const retryable = typeof init.retryable === "boolean" ? init.retryable : RETRYABLE_CODES.has(init.code);
    super(init.message, init.code, retryable, init.retryAfterSeconds ?? null);
    this.name = "ToolError";
    this.suggestedAction = init.suggestedAction ?? null;
    this.details = init.details ?? {};
    this.correlationId = init.correlationId ?? null;
  }
}

export interface TransportErrorInit {
  code: TransportErrorCode;
  message: string;
  status?: number | null;
  rpcCode?: number | null;
  retryable?: boolean;
  retryAfterSeconds?: number | null;
}

/** An HTTP, network, JSON or JSON-RPC level failure (not a tool error). */
export class TransportError extends OboTravelError {
  readonly kind = "transport" as const;
  declare readonly code: TransportErrorCode;
  /** The HTTP status, when there was a response. */
  readonly status: number | null;
  /** The JSON-RPC error code, when the server sent one. */
  readonly rpcCode: number | null;

  constructor(init: TransportErrorInit) {
    super(init.message, init.code, init.retryable ?? false, init.retryAfterSeconds ?? null);
    this.name = "TransportError";
    this.status = init.status ?? null;
    this.rpcCode = init.rpcCode ?? null;
  }
}

/** Every error a call can throw, discriminated by `kind`. */
export type OboError = ToolError | TransportError;

/** True for errors thrown by this package. */
export function isOboTravelError(value: unknown): value is OboError {
  return value instanceof ToolError || value instanceof TransportError;
}

/** A whole number of seconds from a number or a numeric string, else null. */
export function secondsOrNull(value: unknown): number | null {
  if (typeof value === "number" && Number.isFinite(value) && value >= 0) {
    return Math.floor(value);
  }
  if (typeof value === "string" && /^\s*\d+\s*$/.test(value)) {
    return Number.parseInt(value.trim(), 10);
  }
  return null;
}

function isObject(value: unknown): value is { [key: string]: unknown } {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

/**
 * Build a ToolError from `structuredContent.error`. Unknown or missing codes
 * still give a ToolError.
 */
export function toolErrorFromPayload(
  error: unknown,
  correlationId: string | null = null,
  retryAfterHeader: string | null = null,
): ToolError {
  const e = isObject(error) ? error : {};
  const code = typeof e["code"] === "string" && e["code"] ? e["code"] : "UNKNOWN_ERROR";
  const message = typeof e["message"] === "string" && e["message"] ? e["message"] : "The tool returned an error.";
  const details = isObject(e["details"]) ? e["details"] : {};
  const retryAfter = secondsOrNull(details["retry_after_seconds"]) ?? secondsOrNull(retryAfterHeader);
  return new ToolError({
    code,
    message,
    retryable: typeof e["retryable"] === "boolean" ? e["retryable"] : null,
    suggestedAction: typeof e["suggested_action"] === "string" ? e["suggested_action"] : null,
    details,
    correlationId,
    retryAfterSeconds: retryAfter,
  });
}
