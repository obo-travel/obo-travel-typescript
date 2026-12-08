# Changelog

## 0.1.0

First release.

- `OboTravelClient`: one method for each of the 14 public search tools of the MCP server, plus `callTool`, `listTools`, `initialize` and `ping`. Built-in `fetch` only, no runtime dependencies.
- Full argument and result types for every tool. Results tolerate unknown and missing fields and keep the raw answer in `.raw`.
- Errors as `ToolError` and `TransportError`, told apart by `kind`, with `retryAfterSeconds`. Nothing retries or waits.
- Optional personal key sent in `X-OBO-Key`: refused over plain http to a remote host, never shown by `toJSON()`, `util.inspect` or error text.
- Redirects are never followed and answers are capped at 8 MB.
- `obo-travel/agent-tools`: tool definitions for language models, reshaping helpers and `dispatch()`.
- Examples and a test suite that runs against an in-repo mock server.
