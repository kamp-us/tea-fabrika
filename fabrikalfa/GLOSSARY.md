# fabrikalfa

The app that runs this repo's own work, and the name it goes by on GitHub.

## Language

**fabrikalfa**:
The app we deploy to run this repo's own work: a Cloudflare Worker and its Durable Objects, put together from kalfa
packages, doing the nine jobs.
_Avoid_: the bot, kalfa, Fabrika

**fabrikalfa GitHub App**:
The identity fabrikalfa acts as on GitHub. Its pushes and comments show as `fabrikalfa[bot]`.
_Avoid_: fabrikalfa (bare, when the identity is meant), the bot account

**Health check**:
`GET /health` on the fabrikalfa Worker: it answers that the Worker is up and the commit it runs. It is read-only and
needs no token.
_Avoid_: ping, status route, version route
