# Gemstone MCP v2

Gemstone turns an MCP tool result into an interactive chart, table, summary, checklist or code viewer. Filter rows, change metrics and switch views without asking the model to regenerate the answer.

For named JSON sources, Gemstone caches data and combines simultaneous reads. The browser workspace also connects to an OpenAI-compatible Chat Completions endpoint, streams answers, supports cancellation and can reuse identical completed answers when requested. Model hardware and provider scheduling still determine raw generation speed.

![Interactive API traffic chart with sample data](docs/preview.png)

[Architecture and limits](ARCHITECTURE.md) · [MCP Apps overview](https://modelcontextprotocol.io/extensions/apps/overview)

## Preview

Use Node.js 22.13+ or 24 LTS and npm.

```sh
npm ci
npm run build
npm run demo
```

The preview at `/?demo=1` shows sample data and timings. You can also open `dist/ui/index.html` directly in a browser. The preview needs no AI credentials or Redis instance.

## Connect to a host

For a desktop MCP host with stdio support, adapt this example to its settings. Use an absolute path, then restart the host.

```json
{
  "mcpServers": {
    "gemstone": {
      "command": "node",
      "args": ["/absolute/path/to/Gemstone-MCP-Version-2/dist/index.js"]
    }
  }
}
```

The host launches the server. Running `node dist/index.js` directly waits for MCP messages on stdin. An [MCP Apps host](https://modelcontextprotocol.io/extensions/apps/build) displays the embedded controls. Other MCP clients receive text and structured data and can use a browser view as described below.

Try asking your assistant to use `gemstone_present` to compare Monday's 42 orders with Tuesday's 63. The tool input looks like this:

```json
{
  "title": "Daily orders",
  "intent": "Compare order counts",
  "data": [{"day":"Monday","orders":42},{"day":"Tuesday","orders":63}]
}
```

| Tool | Purpose |
| --- | --- |
| `gemstone_present` | Display inline `data` without caching it |
| `gemstone_source` | Read a named `source`. Available only when endpoints are configured |
| `gemstone_stats` | Inspect aggregate cache and fetch counters for the process. Takes `{}` |
| `gemstone_open` | Create a five-minute browser view. Available with HTTP or `--web` |
| `gemstone_ask` | Call the configured model. Accepts `messages` and optional `reuse` |

The data display tools accept optional `intent`, `title` and `view`. Use `auto`, `summary`, `table`, `chart`, `code` or `checklist`. Explicit choices take priority over intent and shape. Charts need numeric rows, checklists need a string list.

### Use the browser from any assistant

Start the HTTP server with a random GEMSTONE_TOKEN as shown below, then open `http://127.0.0.1:8787/`. Enter that token to paste JSON, choose a view or ask your model. The token stays in the tab's memory and is cleared on disconnect or reload. Your model API key stays on the server.

For a desktop host that only supports text and stdio, add `"--web"` after `dist/index.js` in its args and supply GEMSTONE_TOKEN in its environment. This starts both stdio and the companion browser workspace. Ask it to call `gemstone_open` with the same data used by `gemstone_present`. The result includes a browser link. Keep the MCP server running while opening it.

Anyone holding a view link can read that presentation. Links expire after five minutes, on restart, or when evicted from the 64-view memory limit. They do not expose the model API or other views. The view ID travels in the URL fragment and is removed from the address bar once opened. For remote clients, configure GEMSTONE_PUBLIC_URL as the reachable HTTPS origin and set GEMSTONE_HOSTS and GEMSTONE_ORIGINS to match your gateway. A remote assistant cannot open a link pointing to your computer's loopback address.

### Connect an OpenAI-compatible model

Set these in the server environment using your endpoint's actual values:

```powershell
$env:GEMSTONE_MODEL_BASE_URL = 'https://your-provider.example/v1'
$env:GEMSTONE_MODEL_ID = 'your-model-id'
# Supply GEMSTONE_MODEL_API_KEY securely in this environment if required.
npm run http
```

For stdio, put these settings in the host's server environment instead. The adapter sends a streaming POST to BASE_URL plus `/chat/completions`. HTTPS and loopback HTTP are supported. It accepts text deltas, requires normal completion and rejects tool calls, refusal, truncation and broken streams. It performs no automatic retry that could create duplicate charges.

The browser shows text as it arrives and offers Stop. MCP callers use `gemstone_ask` with `{"messages":[{"role":"user","content":"Explain this result"}]}` and receive the completed answer. User and assistant message history is supported. System instructions are operator configuration.

Answer reuse is off by default. Set `reuse:true`, or check the browser's reuse option, to reuse identical message histories within the workspace. Completed answers live in bounded process memory for 60 seconds by default. Concurrent identical opted-in calls share a generation and receive the prefix already produced. Stopping one caller leaves other callers running. Stopping the last caller aborts the upstream request. Partial answers are never cached.

The model configuration supports:

| Variable | Default | Purpose |
| --- | --- | --- |
| GEMSTONE_MODEL_BASE_URL | unset | Provider base URL. Enables the model adapter |
| GEMSTONE_MODEL_ID | required when enabled | Exact provider model ID |
| GEMSTONE_MODEL_API_KEY | unset | Server-side bearer credential if required |
| GEMSTONE_MODEL_TOKEN_FIELD | max_completion_tokens | Use max_tokens for providers that require it |
| GEMSTONE_MODEL_MAX_TOKENS | 1024 | Output budget from 1 to 8192 |
| GEMSTONE_MODEL_TIMEOUT_MS | 60000 | Total request deadline, up to 120000 ms |
| GEMSTONE_MODEL_CACHE_MS | 60000 | Opt-in answer lifetime, up to one hour |
| GEMSTONE_MODEL_SYSTEM | concise-answer instruction | Operator system instruction, up to 8000 characters |

Run `npm run test:provider` with your actual provider configuration to verify one live streaming request. It may incur provider charges and prints timing and character counts without response contents or credentials. The automated suite uses simulated endpoints and makes no claims about live provider speed or model-specific compatibility.

### Try cached reads

Start a local sample endpoint in another terminal with `node scripts/sample-source.mjs`. Add this property alongside `command` and `args` in your host settings, then restart the host:

```json
{
  "env": {
    "GEMSTONE_SOURCES": "{\"orders\":\"http://127.0.0.1:8790/orders\"}",
    "GEMSTONE_TTL_MS": "60000"
  }
}
```

Call `gemstone_source` with `{"source":"orders","view":"chart"}`, then `{"source":"orders","view":"table"}`. The sample server logs one request within the TTL. Inspect `structuredContent.meta.cache` for `hit`, `miss`, `shared` or `bypass`. Set `private:true` to skip both cache layers and sharing. Existing cache entries remain unchanged.

### Streamable HTTP and Docker

For a local client that supports custom bearer headers, use PowerShell:

```powershell
$env:GEMSTONE_TOKEN = node -p "require('node:crypto').randomBytes(32).toString('hex')"
npm run http
```

On Linux or macOS set `export GEMSTONE_TOKEN="$(openssl rand -hex 32)"` before starting the server. Configure the host with `http://127.0.0.1:8787/mcp` and the header `Authorization: Bearer <generated token>`. Keep the token private. The server accepts stateless JSON POST requests. The public `GET /healthz` returns 204 while HTTP is running.

For containers, set the token and run `docker compose up --build --wait` instead of `npm run http`. This starts Gemstone and ephemeral Redis, exposing only HTTP on loopback. Stop with `docker compose down`. Loopback inside Docker refers to the container itself, so use a reachable HTTPS source.

## Verify

```sh
npm run check
npm run build
npm test
npx playwright install chromium
npm run test:ui
npm run benchmark
npm run benchmark:model
```

Set `TEST_REDIS_URL` to an isolated Redis instance to include the live Redis test. Set `CHROME_CHANNEL=chrome` to reuse installed Chrome. The browser suite exercises all views at two widths and delivers a real tool result to a sandboxed iframe.

The benchmark measures 25 uncached and 25 warm calls against a local endpoint with an artificial 40 ms delay. It also checks that 20 concurrent cold calls generate one fetch. Times cover source loading and view preparation. Model inference, MCP transport and browser rendering are outside the measurement.

The model benchmark uses a simulated streaming provider to measure first-text time, completion time, cached reuse and 20 concurrent identical requests. Browser tests also cover the standalone workspace, early text, cancellation, answer reuse, the model MCP tool and a portable view opened by a client without MCP Apps.
