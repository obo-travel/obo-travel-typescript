import assert from "node:assert/strict";
import { after, before, beforeEach, describe, it } from "node:test";
import { OboTravelClient } from "obo-travel";
import {
  ALL_TOOLS,
  CATALOGUE_TOOLS,
  LIVE_TOOLS,
  dispatch,
  toAnthropicTools,
  toOpenAiTools,
  toolDefinitions,
} from "obo-travel/agent-tools";
import { TOOL_NAMES, cannedFetch, loadFixture, startMock, type MockMcpServer } from "./helpers.js";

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

describe("tool sets", () => {
  setup();
  it("six catalogue tools, eight live tools, 14 in all", () => {
    assert.equal(CATALOGUE_TOOLS.size, 6);
    assert.equal(LIVE_TOOLS.size, 8);
    assert.deepEqual([...ALL_TOOLS].sort(), [...TOOL_NAMES].sort());
  });
});

describe("toolDefinitions", () => {
  setup();
  it("defaults to the six catalogue tools from the static copy, no request", () => {
    const defs = toolDefinitions();
    assert.deepEqual(defs.map((d) => d.name).sort(), [...CATALOGUE_TOOLS].sort());
    assert.equal(mock.requests.length, 0);
    for (const d of defs) {
      assert.equal(typeof d.description, "string");
      assert.equal(d.input_schema["type"], "object");
    }
  });

  it("live: true gives all 14", () => {
    assert.equal(toolDefinitions({ live: true }).length, 14);
  });

  it("the static copy matches the server's tools/list fixture", () => {
    const server = loadFixture("tools_list").tools;
    const defs = toolDefinitions({ live: true });
    assert.deepEqual(
      defs.map((d) => ({ name: d.name, description: d.description, inputSchema: d.input_schema })),
      server,
    );
  });

  it("returns copies, so callers cannot change the bundled list", () => {
    const first = toolDefinitions();
    first[0]!.description = "changed";
    assert.notEqual(toolDefinitions()[0]!.description, "changed");
  });

  it("with a client it reads tools/list once", async () => {
    const defs = await toolDefinitions({ client });
    assert.equal(defs.length, 6);
    const all = await toolDefinitions({ client, live: true });
    assert.equal(all.length, 14);
    assert.equal(mock.requests.length, 2);
    assert.ok(mock.calls().every((b) => b.method === "tools/list"));
  });
});

describe("toolDefinitions with a client keeps only known tools", () => {
  it("a tool the server lists that this package does not know is left out", async () => {
    const tools = [
      ...loadFixture("tools_list").tools,
      { name: "some_future_tool", description: "Not known here.", inputSchema: { type: "object", properties: {} } },
    ];
    const fetch = cannedFetch({ jsonrpc: "2.0", id: 1, result: { tools } });
    const c = new OboTravelClient({ fetch });
    const all = await toolDefinitions({ client: c, live: true });
    assert.equal(all.length, 14);
    assert.deepEqual(all.map((d) => d.name).sort(), [...ALL_TOOLS].sort());
    const catalogue = await toolDefinitions({ client: c });
    assert.deepEqual(catalogue.map((d) => d.name).sort(), [...CATALOGUE_TOOLS].sort());
  });
});

describe("reshaping", () => {
  setup();
  it("toOpenAiTools", () => {
    const tools = toOpenAiTools(toolDefinitions());
    assert.equal(tools.length, 6);
    for (const t of tools) {
      assert.equal(t.type, "function");
      assert.equal(typeof t.function.name, "string");
      assert.equal(t.function.parameters["type"], "object");
    }
  });

  it("toAnthropicTools", () => {
    const tools = toAnthropicTools(toolDefinitions({ live: true }));
    assert.equal(tools.length, 14);
    for (const t of tools) {
      assert.deepEqual(Object.keys(t).sort(), ["description", "input_schema", "name"]);
    }
  });
});

describe("dispatch", () => {
  setup();
  it("returns the structured result as JSON", async () => {
    const out = await dispatch(client, "search_destinations", { query: "Lisbon" });
    assert.deepEqual(JSON.parse(out), loadFixture("search_destinations"));
    assert.deepEqual(mock.calls()[0].params, { name: "search_destinations", arguments: { query: "Lisbon" } });
  });

  it("accepts arguments as a JSON string, an empty string or null", async () => {
    await dispatch(client, "get_trip_ideas", '{"theme":"beach"}');
    await dispatch(client, "get_trip_ideas", "");
    await dispatch(client, "get_trip_ideas", null);
    assert.deepEqual(
      mock.calls().map((b) => b.params.arguments),
      [{ theme: "beach" }, {}, {}],
    );
  });

  it("bad arguments come back as an error object, no request", async () => {
    const bad = JSON.parse(await dispatch(client, "get_trip_ideas", "{not json"));
    assert.equal(bad.error.code, "INVALID_INPUT");
    const notObject = JSON.parse(await dispatch(client, "get_trip_ideas", "[1]"));
    assert.equal(notObject.error.code, "INVALID_INPUT");
    assert.equal(mock.requests.length, 0);
  });

  it("an unknown tool comes back as an error object, no request", async () => {
    const out = JSON.parse(await dispatch(client, "book_hotel", {}));
    assert.equal(out.error.code, "UNKNOWN_TOOL");
    assert.equal(mock.requests.length, 0);
  });

  it("tool errors come back as JSON, one request", async () => {
    mock.mode = "rate_limited";
    const out = JSON.parse(await dispatch(client, "search_hotels", { check_in: "2027-05-12", check_out: "2027-05-15" }));
    assert.deepEqual(out, {
      error: { code: "RATE_LIMITED", message: "Mock tool error RATE_LIMITED.", retryable: true, retry_after_seconds: 30 },
    });
    assert.equal(mock.requests.length, 1);
  });

  it("transport errors come back as JSON", async () => {
    mock.mode = "http503";
    const out = JSON.parse(await dispatch(client, "get_trip_ideas", {}));
    assert.equal(out.error.code, "UNAVAILABLE");
    assert.equal(out.error.retryable, true);
    assert.equal(out.error.retry_after_seconds, 120);
  });

  it("adds the client's sourceContext to get_booking_link when the model passed none", async () => {
    await dispatch(client, "get_booking_link", { hotel_id: "h_example_001" });
    assert.equal(mock.calls()[0].params.arguments.source_context, "github-typescript");
  });

  it("keeps the model's own source_context", async () => {
    await dispatch(client, "get_booking_link", { hotel_id: "h_example_001", source_context: "chat" });
    assert.equal(mock.calls()[0].params.arguments.source_context, "chat");
  });

  it("an explicit null from the model sends none", async () => {
    await dispatch(client, "get_booking_link", { hotel_id: "h_example_001", source_context: null });
    assert.equal("source_context" in mock.calls()[0].params.arguments, false);
  });

  it("a client with sourceContext null sends none", async () => {
    const off = new OboTravelClient({ baseUrl: mock.url, sourceContext: null });
    await dispatch(off, "get_booking_link", { hotel_id: "h_example_001" });
    assert.equal("source_context" in mock.calls()[0].params.arguments, false);
  });

  it("does not add source_context to other tools", async () => {
    await dispatch(client, "get_hotel_details", { hotel_id: "h_example_001" });
    assert.equal("source_context" in mock.calls()[0].params.arguments, false);
  });
});
