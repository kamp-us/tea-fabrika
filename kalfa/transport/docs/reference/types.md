# Types

`@kalfa/transport` exports five types.

```ts
import type { Answer, Connected, Frame, Hello, Traced } from "@kalfa/transport";
```

## `Frame`

`string`. One piece of text on a socket, holding one message of the format. Any text read from a socket is a frame,
whether it is a message of the format or not.

## `Traced<A>`

| Field   | Type                          | Meaning                                   |
| ------- | ----------------------------- | ----------------------------------------- |
| `value` | `A`                           | The value.                                |
| `trace` | `Option<Tracer.ExternalSpan>` | The span that sent it, when there is one. |

`encodeTraced` takes it, `decodeTraced` gives it.

## `Connected<A>`

What `Transport.connect` gives.

| Field     | Type            | Meaning                                                            |
| --------- | --------------- | ------------------------------------------------------------------ |
| `version` | `number`        | The protocol version the gateway picked.                           |
| `ping`    | `Duration`      | The ping interval the gateway named.                               |
| `answer`  | `A`             | The app's answer, whole.                                           |
| `socket`  | `Socket.Socket` | The one connection `connect` dialed: reading it never dials again. |

## `Hello<P>`

What `Transport.accept` gives the gateway.

| Field      | Type                    | Meaning                                         |
| ---------- | ----------------------- | ----------------------------------------------- |
| `version`  | `number`                | The highest version both ends list.             |
| `features` | `ReadonlyArray<string>` | What the client says it can do.                 |
| `proof`    | `P`                     | The app's proof, decoded with the app's schema. |

## `Answer<A>`

What `Transport.answer` takes when the two ends share a version.

| Field     | Type       | Meaning                     |
| --------- | ---------- | --------------------------- |
| `version` | `number`   | The picked version.         |
| `ping`    | `Duration` | The ping interval, above 0. |
| `answer`  | `A`        | The app's own answer.       |
