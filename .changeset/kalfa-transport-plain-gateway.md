---
"@kalfa/transport": minor
---

The Cloudflare gateway runs in a plain Durable Object class and uses the platform's own types, with no Alchemy. `Hibernation.layer` takes the object's `ctx`, `upgrade` gives the platform's `Response`, and a `HeldSocket` is four calls of the platform's own socket, so a class passes its own `ws` to each slot. `effect` is the one required peer: `@alchemy.run/cloudflare` and `alchemy` are no longer peers.
