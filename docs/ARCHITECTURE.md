# Architecture and operations

```text
Browser ── signed PUT ──> R2 originals
   │                       ▲
   └──────> Worker ────────┤
              │            │
              v            │
             D1       local daemon
          metadata      previews
```

## Ownership

| Component | Responsibility |
| --- | --- |
| Frontend | Library, upload, viewer, selection, and iframe boundary. |
| Worker | Authorization, metadata, upload sessions, leases, rate limits, and R2 mediation. |
| D1 | Document/comment facts, claims, rate-limit state, and durable R2 deletion jobs. |
| R2 | Original files and generated preview assets. |
| Daemon | One leased conversion at a time, lease renewal, streaming transfers, and local cleanup. |

## Upload and conversion

1. The browser creates a short-lived upload session and receives a presigned R2
   URL plus an independent session token.
2. R2 receives the original. The Worker verifies the actual stored size before
   transitioning the document to `pending`.
3. The daemon atomically claims one pending document. Long conversions renew
   the lease every minute.
4. Every generated key is constrained to the claimed document and checked
   against a type-specific size limit. Confirmation verifies required objects.
5. The daemon removes its download and work directory in `finally`.

Failed documents require an explicit retry; they are not automatically claimed.

## Anonymous view counting

List, search, and detail reads do not create an anonymous identifier. Opening a
ready document also sends a view-count mutation; that operation creates or
reuses a cryptographically random, session-scoped viewer ID so likes, comments,
and views can be deduplicated within the current tab session. The ID is kept in
`sessionStorage`, not as a persistent device identity.

## Deletion and rollback

Document deletion registers a durable D1 cleanup job in the same batch that
removes metadata. R2 cleanup runs asynchronously and is retried by scheduled
maintenance. A transient R2 error can therefore leave only a recoverable orphan,
never a visible database row whose source file was already destroyed.

Migration `0004` predates the rollback discipline and removed the obsolete
`editor_sessions` table. Migrations from `0008` onward are additive so an
archived Worker version remains deployable during the production rollback
window.

## Secrets

Tracked files contain placeholders only. Worker secrets use Wrangler secret
bindings; the portable daemon receives an ignored private config at packaging
time. The daemon secret grants processing access and must never be included in
a public binary.
