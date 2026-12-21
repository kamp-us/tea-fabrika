---
"@kalfa/identity": minor
---

A human device can grant a first ES256 passkey. `Presence.check` verifies its proof of one exact message.
A passkey can never sign a client in or change membership. Callers inspecting `Key` should narrow its
`kind` before using its id as an Ed25519 `KeyId`.
