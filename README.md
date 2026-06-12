# NormalDocs

NormalDocs is a document-sharing sibling project to NormalPics. It keeps the same reliable architecture: browser-to-R2 uploads, D1 metadata, and a local daemon that performs heavy document conversion through outbound HTTPS.

## Architecture

- Frontend: React, Vite, TailwindCSS.
- Worker: Hono on Cloudflare Workers with D1, R2, and KV.
- Daemon: Node/Electron-ready document processor using LibreOffice, Poppler, and Sharp.
- Comments: loaded through the existing independent `comment-ui` iframe boundary.

## Local Development

```bash
npm install
npm run build:all
```

Frontend:

```bash
npm run dev:frontend
```

Worker:

```bash
npm run dev:worker
```

Daemon:

```bash
npm run dev:daemon
```

## Deployment Defaults

- Frontend domain: `https://sicnu.docs.tchirek.top`
- Worker domain: `https://api.docs.tchirek.top`
- Pages project: `normaldocs-frontend`
- Worker name: `normaldocs-worker`
- D1 database: `normaldocs`
- R2 bucket: `normaldocs`
- KV binding: `NORMALDOCS_KV`

Secrets must be configured through Cloudflare secrets or ignored local `.env` files. Do not commit live tokens, daemon secrets, local document caches, generated previews, or release binaries.
