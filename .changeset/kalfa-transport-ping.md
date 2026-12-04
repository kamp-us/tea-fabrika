---
"@kalfa/transport": minor
---

A connection `connect` opened pings its gateway at the interval the gateway named, and fails with the new `Stalled` error when a ping gets no pong by the next one, closing with 4000. `connect` waits `ConnectWait` (10 seconds unless provided) for the challenge and for the answer. `serve` sets the ping and its pong as the object's auto-response, so the platform answers a ping while the object sleeps, and `Hibernation.layer` now uses `setWebSocketAutoResponse` too. The new `@kalfa/transport/Settings` entry declares `transport.ping-interval` and `transport.connect-wait` with `@kalfa/config`.
