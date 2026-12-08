import assert from "node:assert/strict";
import { after, before, beforeEach, describe, it } from "node:test";
import {
  NON_RETRYABLE_CODES,
  OboTravelClient,
  OboTravelError,
  RETRYABLE_CODES,
  ToolError,
  TransportError,
  isOboTravelError,
  type OboError,
} from "obo-travel";
import { cannedFetch, startMock, type MockMcpServer } from "./helpers.js";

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

async function caught(p: Promise<unknown>): Promise<OboError> {
  try {
    await p;
  } catch (err) {
    assert.ok(isOboTravelError(err), `not an OboTravelError: ${String(err)}`);
    assert.ok(err instanceof OboTravelError);
    return err;
  }
  assert.fail("expected an error");
}

const NON_RETRYABLE = [
  "INVALID_INPUT",
  "INVALID_DATES",
  "INVALID_OCCUPANCY",
  "DESTINATION_NOT_FOUND",
  "DESTINATION_AMBIGUOUS",
  "HOTEL_NOT_FOUND",
  "UNSUPPORTED_CURRENCY",
];
const RETRYABLE = [
  "NO_AVAILABILITY",
  "UPSTREAM_TIMEOUT",
  "UPSTREAM_ERROR",
  "RATE_LIMITED",
  "OFFER_EXPIRED",
  "PRICE_CHANGED",
  "TOOL_BUDGET_EXCEEDED",
  "INTERNAL",
];

describe("tool errors", () => {
  setup();
  it("the code sets match the documented lists", () => {
    assert.deepEqual([...NON_RETRYABLE_CODES].sort(), [...NON_RETRYABLE].sort());
    assert.deepEqual([...RETRYABLE_CODES].sort(), [...RETRYABLE].sort());
  });

  for (const code of [...NON_RETRYABLE, ...RETRYABLE]) {
    it(`${code} maps to a ToolError`, async () => {
      mock.mode = "tool_error";
      mock.errorCode = code;
      const err = await caught(client.getHotelDetails({ hotel_id: "h_example_001" }));
      assert.ok(err instanceof ToolError);
      assert.equal(err.kind, "tool");
      assert.equal(err.code, code);
      assert.equal(err.retryable, RETRYABLE.includes(code));
      assert.equal(err.message, `Mock tool error ${code}.`);
      assert.equal(err.suggestedAction, "Mock suggested action.");
      assert.equal(err.correlationId, "corr_mock_error");
      assert.equal(err.name, "ToolError");
      assert.equal(mock.requests.length, 1, "no retry");
    });
  }

  it("OFFER_NOT_AVAILABLE and UNSUPPORTED_CURRENCY keep the server's retryable flag", async () => {
    for (const [code, flag] of [
      ["OFFER_NOT_AVAILABLE", true],
      ["OFFER_NOT_AVAILABLE", false],
      ["UNSUPPORTED_CURRENCY", true],
      ["UNSUPPORTED_CURRENCY", false],
    ] as const) {
      const answer = {
        jsonrpc: "2.0",
        id: 1,
        result: { content: [], structuredContent: { error: { code, message: "m", retryable: flag } }, isError: true },
      };
      const err = await caught(new OboTravelClient({ fetch: cannedFetch(answer) }).getTripIdeas());
      assert.ok(err instanceof ToolError);
      assert.equal(err.code, code);
      assert.equal(err.retryable, flag);
    }
  });

  it("OFFER_NOT_AVAILABLE without a flag is not retryable", async () => {
    mock.mode = "tool_error";
    mock.errorCode = "OFFER_NOT_AVAILABLE";
    const err = await caught(client.getOfferPolicies({ offer_id: "0123456789abcdef01234567" }));
    assert.ok(err instanceof ToolError);
    assert.equal(err.code, "OFFER_NOT_AVAILABLE");
    assert.equal(err.retryable, false);
  });

  it("an unknown code still maps to a generic ToolError", async () => {
    mock.mode = "tool_error";
    mock.errorCode = "SOMETHING_NEW";
    mock.errorDetails = { hint: "x" };
    const err = await caught(client.getTripIdeas());
    assert.ok(err instanceof ToolError);
    assert.equal(err.code, "SOMETHING_NEW");
    assert.equal(err.retryable, false);
    assert.deepEqual(err.details, { hint: "x" });
  });

  it("an error without a code becomes UNKNOWN_ERROR", async () => {
    const answer = {
      jsonrpc: "2.0",
      id: 1,
      result: { content: [], structuredContent: {}, isError: true },
    };
    const err = await caught(new OboTravelClient({ fetch: cannedFetch(answer) }).getTripIdeas());
    assert.ok(err instanceof ToolError);
    assert.equal(err.code, "UNKNOWN_ERROR");
    assert.equal(err.correlationId, null);
  });

  it("RATE_LIMITED from a tool carries retryAfterSeconds and is not retried", async () => {
    mock.mode = "rate_limited";
    const err = await caught(client.searchDestinations({ query: "Lisbon" }));
    assert.ok(err instanceof ToolError);
    assert.equal(err.code, "RATE_LIMITED");
    assert.equal(err.retryable, true);
    assert.equal(err.retryAfterSeconds, 30);
    assert.equal(mock.requests.length, 1);
  });

  it("Retry-After header is used when details have none", async () => {
    const answer = {
      jsonrpc: "2.0",
      id: 1,
      result: {
        content: [],
        structuredContent: { error: { code: "RATE_LIMITED", message: "slow down", retryable: true, details: {} } },
        isError: true,
      },
    };
    const c = new OboTravelClient({ fetch: cannedFetch(answer, { headers: { "Retry-After": "17" } }) });
    const err = await caught(c.getTripIdeas());
    assert.equal(err.retryAfterSeconds, 17);
  });
});

describe("transport errors", () => {
  setup();
  it("JSON-RPC -32000 rate limit on a non tool method", async () => {
    mock.mode = "rate_limited";
    const err = await caught(client.listTools());
    assert.ok(err instanceof TransportError);
    assert.equal(err.kind, "transport");
    assert.equal(err.code, "RATE_LIMITED");
    assert.equal(err.rpcCode, -32000);
    assert.equal(err.retryable, true);
    assert.equal(err.retryAfterSeconds, 42);
    assert.equal(mock.requests.length, 1);
  });

  it("ping is not limited", async () => {
    mock.mode = "rate_limited";
    assert.deepEqual(await client.ping(), {});
  });

  it("HTTP 503 with Retry-After", async () => {
    mock.mode = "http503";
    const err = await caught(client.searchDestinations({ query: "Lisbon" }));
    assert.ok(err instanceof TransportError);
    assert.equal(err.code, "UNAVAILABLE");
    assert.equal(err.status, 503);
    assert.equal(err.retryable, true);
    assert.equal(err.retryAfterSeconds, 120);
    assert.equal(mock.requests.length, 1, "no retry");
  });

  it("HTTP 503 with a JSON body that is not JSON-RPC is still UNAVAILABLE", async () => {
    mock.mode = "http503json";
    const err = await caught(client.getTripIdeas());
    assert.ok(err instanceof TransportError);
    assert.equal(err.code, "UNAVAILABLE");
    assert.equal(err.status, 503);
    assert.equal(err.rpcCode, null);
    assert.equal(err.retryable, true);
    assert.equal(err.retryAfterSeconds, 90);
    assert.equal(mock.requests.length, 1, "no retry");
  });

  it("an HTTP error body with an integer error code is a JSON-RPC error", async () => {
    const c = new OboTravelClient({
      fetch: cannedFetch({ error: { code: -32600, message: "Invalid Request" } }, { status: 400 }),
    });
    const err = await caught(c.ping());
    assert.equal(err.code, "RPC_ERROR");
    assert.equal((err as TransportError).rpcCode, -32600);
  });

  it("HTTP 401 is INVALID_API_KEY, not retryable", async () => {
    mock.mode = "http401";
    const err = await caught(client.getTripIdeas());
    assert.ok(err instanceof TransportError);
    assert.equal(err.code, "INVALID_API_KEY");
    assert.equal(err.status, 401);
    assert.equal(err.retryable, false);
    assert.equal(mock.requests.length, 1, "no retry");
  });

  it("malformed JSON", async () => {
    mock.mode = "malformed";
    const err = await caught(client.ping());
    assert.ok(err instanceof TransportError);
    assert.equal(err.code, "INVALID_RESPONSE");
    assert.equal(err.status, 200);
    assert.equal(err.retryable, false);
  });

  it("HTTP 400 parse error", async () => {
    mock.mode = "http400";
    const err = await caught(client.ping());
    assert.ok(err instanceof TransportError);
    assert.equal(err.status, 400);
    assert.equal(err.rpcCode, -32700);
    assert.equal(err.code, "RPC_ERROR");
    assert.equal(err.retryable, false);
  });

  it("HTTP 429 without a JSON body", async () => {
    const c = new OboTravelClient({ fetch: cannedFetch(null, { status: 429, rawBody: "", headers: { "Retry-After": "5" } }) });
    const err = await caught(c.ping());
    assert.ok(err instanceof TransportError);
    assert.equal(err.code, "RATE_LIMITED");
    assert.equal(err.retryAfterSeconds, 5);
  });

  it("other HTTP errors", async () => {
    const c = new OboTravelClient({ fetch: cannedFetch(null, { status: 500, rawBody: "oops" }) });
    const err = await caught(c.ping());
    assert.equal(err.code, "HTTP_ERROR");
    assert.equal((err as TransportError).status, 500);
    assert.equal(err.retryable, true);
  });

  it("a JSON value that is not an object", async () => {
    const c = new OboTravelClient({ fetch: cannedFetch([1, 2, 3]) });
    const err = await caught(c.ping());
    assert.equal(err.code, "INVALID_RESPONSE");
  });

  it("an answer without a result", async () => {
    const c = new OboTravelClient({ fetch: cannedFetch({ jsonrpc: "2.0", id: 1 }) });
    const err = await caught(c.ping());
    assert.equal(err.code, "INVALID_RESPONSE");
  });

  it("an unknown method answer -32601", async () => {
    const c = new OboTravelClient({
      fetch: cannedFetch({ jsonrpc: "2.0", id: 1, error: { code: -32601, message: "Method not found" } }),
    });
    const err = await caught(c.ping());
    assert.equal(err.code, "RPC_ERROR");
    assert.equal((err as TransportError).rpcCode, -32601);
  });

  it("a network failure", async () => {
    let calls = 0;
    const c = new OboTravelClient({
      fetch: async () => {
        calls++;
        throw new TypeError("fetch failed");
      },
    });
    const err = await caught(c.ping());
    assert.equal(err.code, "NETWORK_ERROR");
    assert.equal(err.retryable, true);
    assert.equal(calls, 1, "no retry");
  });

  it("a timeout aborts the request", async () => {
    let calls = 0;
    const c = new OboTravelClient({
      timeoutMs: 30,
      fetch: (_url, init) => {
        calls++;
        return new Promise((_resolve, reject) => {
          (init.signal as AbortSignal).addEventListener("abort", () => reject(new Error("aborted")));
        });
      },
    });
    const err = await caught(c.ping());
    assert.equal(err.code, "TIMEOUT");
    assert.equal(err.retryable, true);
    assert.equal(calls, 1, "no retry");
  });

  it("a connection refused is a network error, one attempt", async () => {
    const closed = await startMock();
    const url = closed.url;
    await closed.stop();
    const err = await caught(new OboTravelClient({ baseUrl: url }).ping());
    assert.equal(err.code, "NETWORK_ERROR");
  });
});
