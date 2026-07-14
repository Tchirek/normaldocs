# Security policy

## Reporting a vulnerability

Please use a private
[GitHub security advisory](https://github.com/Tchirek/normaldocs/security/advisories/new)
rather than a public issue.

## Trust boundaries

- Browser uploads use a short-lived presigned R2 URL plus a separate upload
  session token for Worker callbacks.
- The daemon authenticates with `DAEMON_SECRET`; production packages containing
  it are private artifacts and must not be redistributed publicly.
- Central-account tokens are introspected server-side. Invalid or unavailable
  authentication never silently falls back to an anonymous write.
- Destructive document actions require a short-lived delete token and are
  rate-limited. The configured value is a PIN hash, never a raw PIN.
- Comment iframe messages require both the exact origin and expected window.

Real values belong in `.dev.vars`, Wrangler secrets, ignored production config,
or the ignored private daemon package config.
