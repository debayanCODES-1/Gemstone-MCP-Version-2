# Gemstone architecture

A single Node.js process owns the configured sources, model adapter, cache and temporary browser views. Stdio uses one MCP session. Streamable HTTP creates a stateless MCP server for each request and shares the same runtime across requests. The optional --web mode adds HTTP alongside stdio.

```mermaid
flowchart LR
  Host[MCP host] --> Transport[stdio or HTTP]
  Transport --> Inline[Inline input]
  Transport --> Sources[Named source]
  Sources --> Cache[Memory LRU and in-flight requests]
  Cache --> Redis[(Optional Redis)]
  Cache --> Fetch[Bounded JSON fetch]
  Inline --> Router[Select view]
  Sources --> Router
  Router --> Output[Text and structured result]
  Output --> Host
  Host --> UI[Sandboxed React panel]
  Transport --> Link[Expiring browser capability]
  Link --> Browser[Standalone workspace]
  Browser --> Model[Configured streaming model]
```

## Presentation

The tool result contains a text preview and structured data with a view, title and timing metadata. The panel is one self-contained HTML resource at `ui://gemstone/workspace.html`. It accepts MCP Apps events and performs sorting, filtering, chart changes, checklist edits and view changes locally. Checklist edits last until the panel is reset or a new result arrives.

The HTTP root serves the same bundle in standalone mode. It talks only to its own server. The access token is held in React memory. Anyone using an assistant that can provide data can paste it into the workspace. A text-only MCP host can call gemstone_open to create an interactive browser view using a random 256-bit capability. At most 64 views of 128 KiB each are held in process memory for five minutes. Recipients with the link can view that data without the workspace token. Capability IDs use URL fragments and POST bodies rather than URL paths or query strings.

## Model response lifecycle

The operator fixes the provider origin, model, credential, system instruction and output budget at startup. User input contains only user/assistant messages and an explicit reuse flag. The adapter targets streaming Chat Completions and accepts text-only answers that finish normally.

Without reuse, every request is independent. With reuse, a digest of the entire message history identifies a completed answer or an in-flight job within this model service. Provider and system settings are immutable for that service. No model responses are stored in Redis. The service retains at most 32 completed answers, each limited to 32,768 characters, with a configurable lifetime. It allows eight upstream generations and at most 32 listeners per shared job. Each late listener receives the existing prefix before new deltas.

The browser receives SSE text deltas immediately. Disconnect or Stop detaches the caller, aborting the provider when no listeners remain. Timeouts, malformed streams, output-limit termination and errors never populate the answer cache. Requests are never retried automatically. A model may already have incurred provider costs before cancellation. MCP tools return the completed answer because streaming a tool result depends on host support.

Explicit view selection wins. In auto mode, an intent like “show a table” takes priority over data shape. A simple labeled numeric series with 2–24 rows becomes a chart. Other record arrays become tables. String lists become checklists, recognizable source text becomes code, and ordinary text or objects become summaries. This is a deterministic heuristic. No additional model request is made.

## Source and cache lifecycle

1. Operators configure up to 32 source names. Callers select a name, never a URL, path or header. The service performs a GET with redirects disabled. Only HTTPS and loopback HTTP endpoints are allowed.
2. Inline data and private reads bypass storage. For a normal source read, a SHA-256 digest of the namespace and URL identifies the dataset regardless of view. A local LRU hit returns a fresh JSON copy without refreshing the TTL.
3. Concurrent misses in a single process join one pending promise. A Redis hit inherits its remaining lifetime. Redis errors trigger a short retry delay while memory and upstream reads remain available.
4. A miss fetches and validates JSON before caching it. Up to 16 source fetches run concurrently. Failed loads release the pending key. Each caller independently chooses a view and receives a copy of the data.

The memory cache holds at most 256 entries and 8 MiB of serialized data plus bookkeeping. TTL bounds freshness. Different processes can miss concurrently. Redis provides shared storage and no distributed locking. Configure the same TTL across workers.

## Trust boundary

Use a separate deployment per trusted workspace. Every bearer token holder can read every configured endpoint, call the configured model and opt into sharing answers. Restrict egress, use trusted endpoints, and keep credentials and personal data out of source URLs. The cache stores plaintext data. A checksum detects accidental corruption, and anyone controlling Redis could replace both a payload and its checksum. Use private Redis networking and TLS for remote deployments.

Stdio inherits operating-system access. HTTP requires a random bearer token. Use loopback or a TLS gateway, protect the token and rate-limit unauthenticated traffic at that gateway. The server does not implement delegated OAuth, browser CORS preflight, user-specific authorization or per-user caches. Private reads still return data to the host and model. Treat all tool outputs as untrusted content.

## Configuration

| Variable | Default | Purpose |
| --- | --- | --- |
| GEMSTONE_SOURCES | empty | JSON object mapping names to operator-controlled read-only endpoints |
| GEMSTONE_TTL_MS | 60000 | Positive integer lifetime in milliseconds |
| GEMSTONE_NAMESPACE | gemstone-default | Redis scope. Set a unique value per workspace |
| REDIS_URL | unset | Optional second cache layer. Use rediss for remote connections |
| GEMSTONE_TOKEN | required for HTTP | 32–256 URL-safe characters, generated randomly |
| GEMSTONE_BIND / PORT | 127.0.0.1 / 8787 | HTTP listen address and port |
| GEMSTONE_HOSTS | 127.0.0.1,localhost,[::1] | Accepted HTTP hostnames without ports, comma-separated |
| GEMSTONE_ORIGINS | empty | Additional exact allowed Origin header values, comma-separated. Same-origin and absent Origin are permitted |
| GEMSTONE_PUBLIC_URL | loopback origin using PORT | Reachable HTTPS or loopback origin for browser links |
| GEMSTONE_RPM | 240 | Authenticated POST requests per minute per process |

Inputs allow text up to 32,768 characters, a flat object, up to 500 strings or 500 records with at most 32 distinct fields. Cells accept numbers, booleans, null or strings up to 2,000 characters. Serialized data is limited to 96 KiB. HTTP request and upstream response bodies are limited to 128 KiB. Upstream reads time out after five seconds.

Model input accepts at most 16 messages, 16,000 characters per message and 48 KB of serialized history. The model HTTP body limit is 64 KiB. A provider stream is limited to 1 MiB and the configured overall deadline. These constraints are independent of the JSON-source fetch limits.

## Design references

- [MCP Apps](https://modelcontextprotocol.io/extensions/apps/overview)
- [MCP transports](https://modelcontextprotocol.io/specification/latest/basic/transports)
- [OWASP REST security guidance](https://cheatsheetseries.owasp.org/cheatsheets/REST_Security_Cheat_Sheet.html)
