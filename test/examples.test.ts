import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { after, before, beforeEach, describe, it } from "node:test";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";
import { startMock, type MockMcpServer } from "./helpers.js";

const run = promisify(execFile);
const EXAMPLES = fileURLToPath(new URL("../examples/", import.meta.url));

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

async function example(name: string): Promise<string> {
  const { stdout } = await run(process.execPath, [EXAMPLES + name, "--base-url", mock.url], { timeout: 20_000 });
  return stdout;
}

describe("examples against the mock", () => {
  setup();
  it("quickstart uses catalogue tools only and prints the weekends and the link", async () => {
    const out = await example("quickstart.js");
    assert.match(out, /Destination: Lisbon \(d_example_lisbon\)/);
    assert.match(out, /2027-05-14 to 2027-05-16: 180 USD/);
    assert.match(out, /Search link: https:\/\/onebookingonline\.com\/search\?destination=Lisbon/);
    const tools = mock.calls().map((b) => b.params.name);
    assert.deepEqual(tools, ["search_destinations", "find_cheapest_weekends"]);
  });

  it("agent-loop runs two catalogue tool calls and answers", async () => {
    const out = await example("agent-loop.js");
    assert.match(out, /tool call: search_destinations/);
    assert.match(out, /tool call: find_cheapest_weekends/);
    assert.match(out, /The lowest priced weekend is 2027-05-14 to 2027-05-16/);
    assert.deepEqual(
      mock.calls().map((b) => b.params.name),
      ["search_destinations", "find_cheapest_weekends"],
    );
  });
});
