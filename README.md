# NormalDocs

NormalDocs is a document library with direct browser-to-R2 uploads, D1 metadata,
and a local Electron daemon for document conversion. The daemon communicates
with the Worker through outbound HTTPS only; it does not expose a local server
or require R2 credentials.

## Architecture

- Frontend: React and Vite.
- Worker: Hono on Cloudflare Workers with D1, R2, and KV.
- Daemon: Node/Electron with PDF.js, Mammoth, read-excel-file, Sharp, and a
  packaged LibreOffice runtime for high-fidelity Office conversion.
- Comments: isolated in an independently deployed iframe.

See [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md) for request flows and data
ownership.

## Development

Requires Node.js 20.19 or newer.

```bash
npm ci
npm run build:all
npm --workspace packages/worker test
```

Run the frontend and Worker in separate terminals. Vite proxies `/api` to the
local Worker on port 8787.

```bash
npm run dev:worker
npm run dev:frontend
```

Daemon source development requires a private `NORMALDOCS_DAEMON_SECRET` in an
ignored `.env` or generated private config:

```bash
npm run dev:daemon
```

The Windows portable build embeds its private endpoint configuration and a
verified LibreOffice runtime, generates a stable per-machine device ID, and
uses the Electron user-data directory. It is zero-configuration at runtime:

```bash
npm --workspace packages/daemon run package:win
```

## Deployment

Tracked configuration contains example domains and placeholder Cloudflare IDs.
Keep real bindings in an ignored `packages/worker/wrangler.production.toml` and
secrets in Wrangler:

```bash
npx wrangler d1 migrations apply normaldocs --remote --config wrangler.production.toml
npx wrangler deploy --config wrangler.production.toml
```

Never commit `.env`, `.dev.vars`, the private daemon config, document caches,
LibreOffice binaries, or release artifacts.
