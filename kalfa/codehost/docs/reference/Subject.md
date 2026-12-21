# `Subject`

`Subject` is a module of `@kalfa/codehost`'s root: `import { Subject } from "@kalfa/codehost"`. It holds what a
listener's watch reads, saved as data, and `Subject.read`, which reads it once and gives its answer as JSON.

## `Subject.Subject`

A schema for one of three reads. Its JSON form is plain data, the same as the Fabrika pack listener's own subject, so a
listener can save it and send it to another process.

| Case            | Fields                                    | The read it names                              |
| --------------- | ----------------------------------------- | ---------------------------------------------- |
| `changeRequest` | `repository`, `number` (a change number)  | `Read.changeRequest` of that change request id |
| `reviews`       | `repository`, `number` (a change number)  | `Read.reviews` of that change request id       |
| `checks`        | `repository`, `commit` (a full commit id) | `Read.checks` of that repository commit        |

A key the schema does not know is refused when decoded with `{ onExcessProperty: "error" }`.

## `Subject.read(subject)`

`Effect<Schema.Json, ReadError, CodeHost>`. Asks the subject's read once with [`CodeHost`](CodeHost.md)'s `get` and
encodes the answer with that read's own answer schema, as JSON:

| Case            | Answer, encoded by                                               |
| --------------- | ---------------------------------------------------------------- |
| `changeRequest` | `Schema.toCodecJson(Schema.Option(ChangeRequest.ChangeRequest))` |
| `reviews`       | `Schema.toCodecJson(Review.ReviewList)`                          |
| `checks`        | `Schema.toCodecJson(Check.CheckSet)`                             |

- It fails exactly as the read fails, with the same error ([errors](errors.md)): `TooMany` included.
- It keeps nothing: each call reads the host again, so a change made with plain Git on the local host shows at the next
  call.
- Two equal answers give equivalent JSON by `Schema.toEquivalence(Schema.Json)`, so a caller can compare answers
  without knowing their kind.

Laws SJ1 and SJ2 in `src/Subject.test.ts` hold these on the memory host and the local host.
