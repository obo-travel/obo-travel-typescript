import { MockMcpServer } from "./mock-server.js";
import type { FetchInitLike, FetchLike, FetchResponseLike } from "obo-travel";

export { MockMcpServer, loadFixture, TOOL_NAMES } from "./mock-server.js";

export async function startMock(): Promise<MockMcpServer> {
  return new MockMcpServer().start();
}

/** A fake fetch that answers one canned JSON-RPC result and records the request. */
export function cannedFetch(
  answer: unknown,
  options: { status?: number; headers?: Record<string, string>; rawBody?: string } = {},
): FetchLike & { requests: Array<{ url: string; init: FetchInitLike }> } {
  const requests: Array<{ url: string; init: FetchInitLike }> = [];
  const fn = async (url: string, init: FetchInitLike): Promise<FetchResponseLike> => {
    requests.push({ url, init });
    const body = options.rawBody ?? JSON.stringify(answer);
    const lower: Record<string, string> = {};
    for (const [k, v] of Object.entries(options.headers ?? {})) {
      lower[k.toLowerCase()] = v;
    }
    const bytes = new TextEncoder().encode(body);
    return {
      status: options.status ?? 200,
      headers: { get: (name: string) => lower[name.toLowerCase()] ?? null },
      body: null,
      arrayBuffer: async () => {
        const copy = new ArrayBuffer(bytes.byteLength);
        new Uint8Array(copy).set(bytes);
        return copy;
      },
    };
  };
  return Object.assign(fn, { requests });
}

/** A JSON-RPC answer for tools/call with the given structured content. */
export function toolAnswer(structured: unknown, extra: Record<string, unknown> = {}): unknown {
  return {
    jsonrpc: "2.0",
    id: 1,
    result: {
      content: [{ type: "text", text: JSON.stringify(structured) }],
      structuredContent: structured,
      isError: false,
      _meta: { correlation_id: "corr_test" },
      ...extra,
    },
  };
}
