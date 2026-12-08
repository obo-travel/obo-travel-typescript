/**
 * An in-repo mock of the OBO Travel MCP server, for tests and examples.
 *
 * It listens on 127.0.0.1 on a free port and answers from test/fixtures/*.json
 * (invented data). Every request is recorded so tests can count calls and
 * read headers. It never contacts anything else.
 *
 * Modes (set `server.mode`):
 *   "ok"            normal answers
 *   "rate_limited"  tools/call answers a RATE_LIMITED tool error with Retry-After;
 *                   other methods (but ping) answer JSON-RPC error -32000
 *   "tool_error"    tools/call answers a tool error with `server.errorCode`
 *   "http503"       HTTP 503 with Retry-After and a text body
 *   "http503json"   HTTP 503 with Retry-After and a JSON body that is not JSON-RPC
 *   "malformed"     HTTP 200 with a body that is not JSON
 *   "http401"       HTTP 401, as for a key the server does not accept
 *   "http400"       HTTP 400 with JSON-RPC error -32700, as for a parse error
 *   "redirect"      HTTP 302 from /mcp to /elsewhere on the same server
 *   "oversized"     HTTP 200 with a body over 8 MB (chunked, no Content-Length;
 *                   set `oversizedWithLength` to send one)
 *
 * Run it by hand after a build: `node build-test/test/mock-server.js`.
 */

import { readFileSync } from "node:fs";
import { createServer, type IncomingMessage, type Server, type ServerResponse } from "node:http";
import type { AddressInfo } from "node:net";
import { fileURLToPath, pathToFileURL } from "node:url";

export const FIXTURES_DIR = fileURLToPath(new URL("../../test/fixtures/", import.meta.url));

const PROTOCOL_VERSIONS = ["2025-06-18", "2025-03-26", "2024-11-05"];
const MAX_BODY = 64 * 1024;
const RETRYABLE = new Set([
  "NO_AVAILABILITY",
  "UPSTREAM_TIMEOUT",
  "UPSTREAM_ERROR",
  "RATE_LIMITED",
  "OFFER_EXPIRED",
  "PRICE_CHANGED",
  "TOOL_BUDGET_EXCEEDED",
  "INTERNAL",
]);
export const TOOL_NAMES = [
  "search_destinations",
  "search_hotels",
  "get_hotel_details",
  "get_hotel_offers",
  "get_offer_policies",
  "get_price_calendar",
  "find_deals",
  "plan_trips",
  "get_trip_ideas",
  "list_brand_hotels",
  "compare_hotels",
  "search_flexible_dates",
  "find_cheapest_weekends",
  "get_booking_link",
];

export type MockMode =
  | "ok"
  | "rate_limited"
  | "tool_error"
  | "http503"
  | "http503json"
  | "malformed"
  | "http400"
  | "http401"
  | "redirect"
  | "oversized";

export interface RecordedRequest {
  path: string;
  headers: IncomingMessage["headers"];
  body: any;
}

export function loadFixture(name: string): any {
  return JSON.parse(readFileSync(FIXTURES_DIR + name + ".json", "utf8"));
}

export class MockMcpServer {
  mode: MockMode = "ok";
  errorCode = "INVALID_INPUT";
  errorDetails: Record<string, unknown> = {};
  oversizedWithLength = false;
  readonly requests: RecordedRequest[] = [];
  readonly #server: Server;

  constructor() {
    this.#server = createServer((req, res) => {
      this.#handle(req, res);
    });
  }

  get port(): number {
    return (this.#server.address() as AddressInfo).port;
  }

  get url(): string {
    return `http://127.0.0.1:${this.port}/mcp`;
  }

  async start(): Promise<this> {
    await new Promise<void>((resolve) => this.#server.listen(0, "127.0.0.1", resolve));
    return this;
  }

  async stop(): Promise<void> {
    await new Promise<void>((resolve) => this.#server.close(() => resolve()));
  }

  reset(): void {
    this.mode = "ok";
    this.errorCode = "INVALID_INPUT";
    this.errorDetails = {};
    this.oversizedWithLength = false;
    this.requests.length = 0;
  }

  /** Recorded JSON-RPC bodies, in order. */
  calls(): any[] {
    return this.requests.map((r) => r.body);
  }

  #send(res: ServerResponse, status: number, body: string | Buffer, headers: Record<string, string> = {}): void {
    const data = typeof body === "string" ? Buffer.from(body, "utf8") : body;
    res.writeHead(status, { ...headers, "Content-Length": String(data.byteLength), Connection: "close" });
    res.end(data);
  }

  #json(res: ServerResponse, status: number, payload: unknown, headers: Record<string, string> = {}): void {
    this.#send(res, status, JSON.stringify(payload), { "Content-Type": "application/json", ...headers });
  }

  #handle(req: IncomingMessage, res: ServerResponse): void {
    const chunks: Buffer[] = [];
    req.on("data", (chunk: Buffer) => chunks.push(chunk));
    req.on("end", () => {
      const raw = Buffer.concat(chunks);
      const record: RecordedRequest = { path: req.url ?? "", headers: req.headers, body: null };
      this.requests.push(record);
      try {
        record.body = JSON.parse(raw.toString("utf8"));
      } catch {
        record.body = null;
      }
      this.#route(req, res, raw, record);
    });
  }

  #route(req: IncomingMessage, res: ServerResponse, raw: Buffer, record: RecordedRequest): void {
    if (req.method !== "POST") {
      return this.#send(res, 405, "");
    }
    if ((req.url ?? "").split("?")[0] !== "/mcp") {
      return this.#send(res, 404, "");
    }
    if (this.mode === "redirect") {
      return this.#send(res, 302, "", { Location: `http://127.0.0.1:${this.port}/elsewhere` });
    }
    if (this.mode === "http503") {
      return this.#send(res, 503, "Service unavailable", { "Retry-After": "120", "Content-Type": "text/plain" });
    }
    if (this.mode === "http503json") {
      return this.#json(res, 503, { error: { code: "UNAVAILABLE", message: "Down for maintenance." } }, { "Retry-After": "90" });
    }
    if (this.mode === "http401") {
      return this.#json(res, 401, { error: { code: "INVALID_API_KEY", message: "Unknown key." } });
    }
    if (this.mode === "http400") {
      return this.#json(res, 400, { jsonrpc: "2.0", id: null, error: { code: -32700, message: "Parse error" } });
    }
    if (raw.byteLength > MAX_BODY) {
      return this.#json(res, 413, { jsonrpc: "2.0", id: null, error: { code: -32600, message: "Body too large" } });
    }
    const message = record.body;
    if (message === null) {
      return this.#json(res, 400, { jsonrpc: "2.0", id: null, error: { code: -32700, message: "Parse error" } });
    }
    if (typeof message !== "object" || Array.isArray(message) || typeof message.method !== "string") {
      return this.#json(res, 400, { jsonrpc: "2.0", id: null, error: { code: -32600, message: "Invalid Request" } });
    }
    if (!("id" in message)) {
      res.writeHead(202, { "Content-Length": "0", Connection: "close" });
      res.end();
      return;
    }
    if (this.mode === "malformed") {
      return this.#send(res, 200, "{this is not json", { "Content-Type": "application/json" });
    }
    if (this.mode === "oversized") {
      return this.#oversized(res);
    }
    const id = message.id;
    const method: string = message.method;
    const params = message.params && typeof message.params === "object" ? message.params : {};

    if (this.mode === "rate_limited" && method !== "tools/call" && method !== "ping") {
      return this.#json(res, 200, {
        jsonrpc: "2.0",
        id,
        error: { code: -32000, message: "Rate limit reached.", data: { code: "RATE_LIMITED", retry_after_seconds: 42 } },
      });
    }
    let result: unknown;
    if (method === "initialize") {
      const asked = params.protocolVersion;
      result = {
        protocolVersion: PROTOCOL_VERSIONS.includes(asked) ? asked : PROTOCOL_VERSIONS[0],
        capabilities: { tools: {} },
        serverInfo: { name: "obo-travel-mock", version: "0.0.0" },
        instructions: "Mock server for tests. Read only.",
      };
    } else if (method === "ping") {
      result = {};
    } else if (method === "tools/list") {
      result = loadFixture("tools_list");
    } else if (method === "tools/call") {
      return this.#toolsCall(res, id, params);
    } else {
      return this.#json(res, 200, { jsonrpc: "2.0", id, error: { code: -32601, message: "Method not found" } });
    }
    return this.#json(res, 200, { jsonrpc: "2.0", id, result });
  }

  #oversized(res: ServerResponse): void {
    const size = 8 * 1024 * 1024 + 4096;
    const chunk = Buffer.alloc(64 * 1024, 0x20);
    const headers: Record<string, string> = { "Content-Type": "application/json", Connection: "close" };
    if (this.oversizedWithLength) {
      headers["Content-Length"] = String(size);
    }
    res.writeHead(200, headers);
    let sent = 0;
    const pump = (): void => {
      while (sent < size) {
        const part = chunk.subarray(0, Math.min(chunk.byteLength, size - sent));
        sent += part.byteLength;
        if (!res.write(part)) {
          res.once("drain", pump);
          return;
        }
      }
      res.end();
    };
    res.on("error", () => undefined);
    res.on("close", () => {
      sent = size;
    });
    pump();
  }

  #toolError(res: ServerResponse, id: unknown, code: string, details: Record<string, unknown>, headers: Record<string, string> = {}): void {
    const error = {
      code,
      message: `Mock tool error ${code}.`,
      retryable: RETRYABLE.has(code),
      suggested_action: "Mock suggested action.",
      details,
    };
    this.#json(
      res,
      200,
      {
        jsonrpc: "2.0",
        id,
        result: {
          content: [{ type: "text", text: JSON.stringify({ error }) }],
          structuredContent: { error },
          isError: true,
          _meta: { correlation_id: "corr_mock_error" },
        },
      },
      headers,
    );
  }

  #toolsCall(res: ServerResponse, id: unknown, params: any): void {
    const name = params.name;
    if (this.mode === "rate_limited") {
      return this.#toolError(res, id, "RATE_LIMITED", { retry_after_seconds: 30 }, { "Retry-After": "30" });
    }
    if (this.mode === "tool_error") {
      return this.#toolError(res, id, this.errorCode, { ...this.errorDetails });
    }
    if (typeof name !== "string" || !TOOL_NAMES.includes(name)) {
      return this.#toolError(res, id, "INVALID_INPUT", { tool: name });
    }
    const structured = loadFixture(name);
    this.#json(res, 200, {
      jsonrpc: "2.0",
      id,
      result: {
        content: [{ type: "text", text: JSON.stringify(structured) }],
        structuredContent: structured,
        isError: false,
        _meta: { correlation_id: "corr_mock_0001" },
      },
    });
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const server = await new MockMcpServer().start();
  console.log(server.url);
}
