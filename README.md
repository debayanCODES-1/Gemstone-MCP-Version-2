# Gemstone MCP v2

Gemstone turns an MCP tool result into an interactive chart, table, summary, checklist or code viewer. Filter rows, change metrics and switch views without asking the model to regenerate the answer.

For named JSON sources, Gemstone caches the data and combines simultaneous reads. A chart and a table can share one fetch. Gemstone has no control over the model's own inference time.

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

The host launches the server. Running `node dist/index.js` directly waits for MCP messages on stdin. An [MCP Apps host](https://modelcontextprotocol.io/extensions/apps/build) displays the embedded controls. Other MCP clients receive a text preview and structured data. A standalone model needs a host or adapter.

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

The display tools accept optional `intent`, `title` and `view`. Use `auto`, `summary`, `table`, `chart`, `code` or `checklist`. Explicit choices take priority over intent and shape. Charts need numeric rows, checklists need a string list.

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
```

Set `TEST_REDIS_URL` to an isolated Redis instance to include the live Redis test. Set `CHROME_CHANNEL=chrome` to reuse installed Chrome. The browser suite exercises all views at two widths and delivers a real tool result to a sandboxed iframe.

The benchmark measures 25 uncached and 25 warm calls against a local endpoint with an artificial 40 ms delay. It also checks that 20 concurrent cold calls generate one fetch. Times cover source loading and view preparation. Model inference, MCP transport and browser rendering are outside the measurement.
