# The GitHub App logs in with `@octokit/auth-app`, and the permission check sits at the grant

`@kalfa/github` logs in as the App and as an installation with the standard `@octokit/auth-app`, in place of our own
JWT signing and token refresh. The permission check and the audit record move one level up: they happen once, when the
bot asks Code hosting for an access grant, not at each signing of the App's JWT. We chose this because the hand-built
login was never its own decision: it fell out of Secrets' design (issues
https://github.com/kamp-us/tea-fabrika/issues/1752 and https://github.com/kamp-us/tea-fabrika/issues/1753), where
`sign` returns raw bytes, and every store loads a given key into memory anyway (its place is `memory`), so "the key
never enters the app's memory" was never a real reason to sign by hand.

## Considered Options

- Keep our own JWT signing through Secrets' `sign`, with a permission check on each signing: rejected, because it
  rebuilds what `auth-app` already does well (claims, clock skew, token cache and refresh) and protects nothing extra,
  since the key is in memory either way.

## Consequences

- The App's key is fetched from Secrets as a value, behind the app's Permissions guard, and handed to `auth-app`.
  Secrets' `sign` is no longer on the App login's path.
- The check that decides what the bot may do, and the record of it, belong to the grant step
  (https://github.com/kamp-us/tea-fabrika/issues/1967). A grant is still narrowed to the repositories and actions asked
  (https://github.com/kamp-us/tea-fabrika/issues/1954).
- This amends decision 0050's line that Secrets' signing key signs the App login.
- Not tried yet: `auth-app` inside a Cloudflare Worker. A spike runs it there before any build that depends on it. If
  it does not run there, this decision is opened again.
