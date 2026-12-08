import assert from "node:assert/strict";
import { after, before, beforeEach, describe, it } from "node:test";
import { inspect } from "node:util";
import { MAX_RESPONSE_BYTES, OboTravelClient, type FetchInitLike } from "obo-travel";
import { cannedFetch, startMock, toolAnswer, type MockMcpServer } from "./helpers.js";

const KEY = "test-key-0123456789-not-real";

let mock: MockMcpServer;

// Hooks are registered inside each describe block: Node 18 runs root level
// beforeEach hooks around suites too, before the root before hook ends.
function setup(): void {
  before(async () => {
    mock = await startMock();
  });
  after(async () => {
    await mock.stop();
  });
  beforeEach(() => {
    mock.reset();
  });
}

function assertNoKey(text: string, where: string): void {
  assert.equal(text.includes(KEY), false, `the key shows in ${where}`);
}

function assertErrorHasNoKey(err: unknown): void {
  assert.ok(err instanceof Error);
  assertNoKey(String(err), "String(error)");
  assertNoKey(err.message, "error.message");
  assertNoKey(err.stack ?? "", "error.stack");
  assertNoKey(JSON.stringify(err), "JSON of the error");
  assertNoKey(inspect(err, { depth: 10, showHidden: true }), "inspect of the error");
}

describe("the optional key", () => {
  setup();
  it("is sent in X-OBO-Key", async () => {
    const c = new OboTravelClient({ baseUrl: mock.url, apiKey: KEY });
    await c.ping();
    assert.equal(mock.requests[0]!.headers["x-obo-key"], KEY);
    assert.equal(c.hasApiKey, true);
  });

  it("is not sent when not given", async () => {
    const c = new OboTravelClient({ baseUrl: mock.url });
    await c.ping();
    assert.equal(mock.requests[0]!.headers["x-obo-key"], undefined);
    assert.equal(c.hasApiKey, false);
  });

  it("is refused over plain http to a remote host", () => {
    for (const url of ["http://example.com/mcp", "http://10.0.0.1/mcp", "http://localhost.example.com/mcp"]) {
      assert.throws(
        () => new OboTravelClient({ baseUrl: url, apiKey: KEY }),
        (err: unknown) => {
          assert.ok(err instanceof TypeError);
          assertNoKey(String(err), "construction error");
          assertNoKey(err.stack ?? "", "construction error stack");
          return true;
        },
      );
    }
  });

  it("is allowed over https and over http to loopback", () => {
    for (const url of [
      "https://example.com/mcp",
      "http://localhost:8080/mcp",
      "http://127.0.0.1:8080/mcp",
      "http://[::1]:8080/mcp",
    ]) {
      assert.doesNotThrow(() => new OboTravelClient({ baseUrl: url, apiKey: KEY }));
    }
  });

  it("plain http without a key is allowed", () => {
    assert.doesNotThrow(() => new OboTravelClient({ baseUrl: "http://example.com/mcp" }));
  });

  it("a base URL that is not http or https is refused", () => {
    assert.throws(() => new OboTravelClient({ baseUrl: "ftp://example.com/mcp" }), TypeError);
    assert.throws(() => new OboTravelClient({ baseUrl: "not a url" }), TypeError);
  });

  it("never shows in inspect, JSON, String or own properties", () => {
    const c = new OboTravelClient({ baseUrl: mock.url, apiKey: KEY });
    assertNoKey(inspect(c, { depth: 10, showHidden: true }), "inspect");
    assertNoKey(JSON.stringify(c), "JSON");
    assertNoKey(String(c), "String");
    assertNoKey(`${c}`, "template string");
    assertNoKey(JSON.stringify(Object.getOwnPropertyNames(c).map((k) => (c as any)[k])), "own properties");
    assert.equal(JSON.parse(JSON.stringify(c)).hasApiKey, true);
  });

  it("never shows in any error", async () => {
    const modes = ["rate_limited", "tool_error", "http503", "http503json", "http401", "malformed", "http400", "redirect", "oversized"] as const;
    for (const mode of modes) {
      mock.reset();
      mock.mode = mode;
      const c = new OboTravelClient({ baseUrl: mock.url, apiKey: KEY });
      // tool_error only touches tools/call, and ping is free when rate limited.
      const calls: Array<() => Promise<unknown>> = [() => c.getTripIdeas()];
      if (mode !== "tool_error") {
        calls.push(() => c.listTools());
      }
      if (mode !== "tool_error" && mode !== "rate_limited") {
        calls.push(() => c.ping());
      }
      for (const call of calls) {
        await assert.rejects(call(), (err: unknown) => {
          assertErrorHasNoKey(err);
          return true;
        });
      }
    }
  });

  it("never shows in a network or timeout error", async () => {
    const failing = new OboTravelClient({
      apiKey: KEY,
      fetch: async (_url, init: FetchInitLike) => {
        throw new TypeError(`failed with ${init.headers["X-OBO-Key"]}`);
      },
    });
    await assert.rejects(failing.ping(), (err: unknown) => {
      assertErrorHasNoKey(err);
      return true;
    });
    const slow = new OboTravelClient({
      apiKey: KEY,
      timeoutMs: 20,
      fetch: (_url, init) =>
        new Promise((_res, rej) => {
          (init.signal as AbortSignal).addEventListener("abort", () => rej(new Error(`aborted ${init.headers["X-OBO-Key"]}`)));
        }),
    });
    await assert.rejects(slow.ping(), (err: unknown) => {
      assertErrorHasNoKey(err);
      return true;
    });
  });
});

describe("redirects", () => {
  setup();
  it("are never followed, so the key cannot be forwarded", async () => {
    mock.mode = "redirect";
    const c = new OboTravelClient({ baseUrl: mock.url, apiKey: KEY });
    await assert.rejects(c.getTripIdeas(), (err: any) => {
      assert.equal(err.kind, "transport");
      assert.equal(err.code, "REDIRECT");
      assert.equal(err.status, 302);
      return true;
    });
    assert.equal(mock.requests.length, 1);
    assert.equal(mock.requests[0]!.path, "/mcp");
    assert.equal(mock.requests.some((r) => r.path === "/elsewhere"), false);
  });

  it("fetch is called with redirect manual and an abort signal", async () => {
    const fetch = cannedFetch(toolAnswer({}));
    await new OboTravelClient({ fetch }).getTripIdeas();
    assert.equal(fetch.requests.length, 1);
    const init = fetch.requests[0]!.init;
    assert.equal(init.redirect, "manual");
    assert.equal(init.method, "POST");
    assert.ok(init.signal);
    assert.equal(fetch.requests[0]!.url, "https://onebookingonline.com/mcp");
  });

  it("an opaque redirect (browsers) is an error too", async () => {
    const c = new OboTravelClient({
      fetch: async () => ({
        status: 0,
        type: "opaqueredirect",
        headers: { get: () => null },
        body: null,
        arrayBuffer: async () => new ArrayBuffer(0),
      }),
    });
    await assert.rejects(c.ping(), (err: any) => err.code === "REDIRECT");
  });
});

describe("response size cap", () => {
  setup();
  it("defaults to 8 MB", () => {
    assert.equal(MAX_RESPONSE_BYTES, 8 * 1024 * 1024);
    assert.equal(new OboTravelClient().maxResponseBytes, 8 * 1024 * 1024);
  });

  it("stops reading a streamed answer over 8 MB", async () => {
    mock.mode = "oversized";
    const c = new OboTravelClient({ baseUrl: mock.url });
    await assert.rejects(c.ping(), (err: any) => {
      assert.equal(err.code, "RESPONSE_TOO_LARGE");
      return true;
    });
    assert.equal(mock.requests.length, 1);
  });

  it("refuses a declared Content-Length over 8 MB", async () => {
    mock.mode = "oversized";
    mock.oversizedWithLength = true;
    const c = new OboTravelClient({ baseUrl: mock.url });
    await assert.rejects(c.ping(), (err: any) => err.code === "RESPONSE_TOO_LARGE");
  });

  it("honours a smaller cap", async () => {
    const c = new OboTravelClient({ baseUrl: mock.url, maxResponseBytes: 100 });
    await assert.rejects(c.listTools(), (err: any) => err.code === "RESPONSE_TOO_LARGE");
  });

  it("applies when the runtime gives no stream", async () => {
    const c = new OboTravelClient({ fetch: cannedFetch({ jsonrpc: "2.0", id: 1, result: { pad: "x".repeat(500) } }), maxResponseBytes: 100 });
    await assert.rejects(c.ping(), (err: any) => err.code === "RESPONSE_TOO_LARGE");
  });
});

describe("sourceContext for get_booking_link", () => {
  setup();
  it("defaults to github-typescript", async () => {
    const c = new OboTravelClient({ baseUrl: mock.url });
    assert.equal(c.sourceContext, "github-typescript");
    await c.getBookingLink({ hotel_id: "h_example_001" });
    assert.equal(mock.calls()[0].params.arguments.source_context, "github-typescript");
  });

  it("a client option overrides it", async () => {
    const c = new OboTravelClient({ baseUrl: mock.url, sourceContext: "my-app.v2" });
    await c.getBookingLink({ hotel_id: "h_example_001" });
    assert.equal(mock.calls()[0].params.arguments.source_context, "my-app.v2");
  });

  it("a call argument overrides the client option", async () => {
    const c = new OboTravelClient({ baseUrl: mock.url, sourceContext: "my-app" });
    await c.getBookingLink({ hotel_id: "h_example_001", source_context: "newsletter" });
    assert.equal(mock.calls()[0].params.arguments.source_context, "newsletter");
  });

  it("null on the client switches it off", async () => {
    const c = new OboTravelClient({ baseUrl: mock.url, sourceContext: null });
    await c.getBookingLink({ hotel_id: "h_example_001" });
    assert.equal("source_context" in mock.calls()[0].params.arguments, false);
  });

  it("null on the call sends none", async () => {
    const c = new OboTravelClient({ baseUrl: mock.url });
    await c.getBookingLink({ hotel_id: "h_example_001", source_context: null });
    assert.equal("source_context" in mock.calls()[0].params.arguments, false);
  });

  it("is only added to get_booking_link", async () => {
    const c = new OboTravelClient({ baseUrl: mock.url });
    await c.getHotelDetails({ hotel_id: "h_example_001" });
    assert.equal("source_context" in mock.calls()[0].params.arguments, false);
  });
});
