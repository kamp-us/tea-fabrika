# `@kalfa/github/Webhook`

Use `Webhook.verify` after your app receives a GitHub webhook delivery. Give it the raw headers and body bytes, the
redacted webhook secret, and the events your app accepts.

```ts
import * as Webhook from "@kalfa/github/Webhook";
import { Effect, Layer, type Redacted, Schema } from "effect";
import { Mac, SecureRandom } from "effect/crypto";
import type { Headers } from "effect/http";

const ping = Webhook.event("ping", Schema.Struct({ zen: Schema.String }));
const mac = Mac.layerWebCrypto.pipe(Layer.provide(SecureRandom.layerWebCrypto));

const check = (secret: Redacted.Redacted<string>, headers: Headers.Input, body: Uint8Array) =>
  Webhook.verify(secret, { headers, body }, [ping]).pipe(Effect.provide(mac));
```

## `event`

`event(name, schema)` pairs an exact event name with the Schema for its JSON payload. The Schema must decode without
services. Declare each name once.

## `verify`

Pass the body as a `Uint8Array` with the bytes GitHub sent, before parsing or reformatting it. The effect needs
`Mac.Mac`. It verifies the HMAC-SHA256 in `X-Hub-Signature-256` before selecting the event and decoding the payload.
[GitHub's delivery validation guide](https://docs.github.com/en/webhooks/using-webhooks/validating-webhook-deliveries)

Success gives `{ id, _tag, payload }`. The delivery id comes from `X-GitHub-Delivery`. The `_tag` is the declared event
name from `X-GitHub-Event` and narrows the type of the decoded payload. Both headers are unsigned. The app receives
the delivery and handles replay and storage.

## `Verified`

`Verified<E>` is the type of what `verify` gives for the declared events `E`, such as
`Verified<(typeof events)[number]>`. A caller that hands deliveries on, such as `@kalfa/codehost/github`'s `deliveries`,
names them by it.

## `WebhookRefused`

A refusal gives a `reason._tag` and includes the delivery id as `id` and event name as `event` when each is usable.
Headers are matched without regard to case. Blank, repeated, comma-joined or line-broken id and event headers are unusable.

| `reason._tag`  | When the verifier refuses                                                                                   |
| -------------- | ----------------------------------------------------------------------------------------------------------- |
| `NoSignature`  | The signature header is absent.                                                                             |
| `BadSignature` | The signature header is malformed or repeated, or authentication fails.                                     |
| `UnknownEvent` | The authenticated delivery's event name is unusable or matches anything other than exactly one declaration. |
| `BadPayload`   | The matched delivery has no usable id, or its bytes fail UTF-8, JSON or Schema decoding.                    |

The refusal's message is the reason tag. The `github.webhook.verify` span records success, failure or interruption without retaining
the result, refusal or lower cause.
