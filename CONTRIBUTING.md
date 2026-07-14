# Contributing to NormalDocs

Issues and pull requests are welcome.

## Local checks

Run the same checks as CI:

```bash
npm ci
npm run build:all
npm --workspace packages/worker test
npm run audit:hardening
npm run audit:public-export
npm audit --audit-level=high
```

## Conventions

- Never commit `.env`, `.dev.vars`, production Wrangler configuration, private
  daemon configuration, local data, vendor binaries, or release artifacts.
- Keep tracked domains and Cloudflare identifiers as example values.
- Prefer platform primitives and existing dependencies over new wrappers.
- Preserve rollback compatibility when changing D1 schema.

See [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md) and [SECURITY.md](SECURITY.md).
