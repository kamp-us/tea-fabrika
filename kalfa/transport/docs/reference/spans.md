# Spans

Every span is made with Effect's own calls. No span holds a frame, a value, a note, a close reason, a challenge, a
proof or an answer.

## The root entry

| Span                          | Made by                          | Attributes on success                                                             |
| ----------------------------- | -------------------------------- | --------------------------------------------------------------------------------- |
| `transport.socket`            | `Transport.socket`               | none                                                                              |
| `transport.connect`           | `Transport.connect`              | `kalfa.transport.version`, `kalfa.transport.versions`, `kalfa.transport.features` |
| `transport.connect.challenge` | `connect`, reading the challenge | none                                                                              |
| `transport.connect.hello`     | `connect`, sending the hello     | none                                                                              |
| `transport.connect.answer`    | `connect`, reading the answer    | none                                                                              |
| `transport.accept`            | `Transport.accept`               | `kalfa.transport.version`, `kalfa.transport.versions`, `kalfa.transport.features` |
| `transport.challenge`         | `Transport.challenge`            | none                                                                              |
| `transport.answer`            | `Transport.answer`               | none                                                                              |

- `connect` makes a child for each step it reaches, and a failure ends the step where it happened.
- The hello carries the trace of its own span. The gateway's challenge and answer carry none.

## The gateway

| Span                | Made by                                               |
| ------------------- | ----------------------------------------------------- |
| `transport.upgrade` | `Hibernation.layer`'s `upgrade`, and the stand-in's   |
| `transport.serve`   | each `open`, `frame`, `closed` and refusal of `serve` |
| `transport.push`    | each `push`, as a child of the caller's span          |

`transport.serve` attributes:

| Attribute                      | On                        | Value                                                      |
| ------------------------------ | ------------------------- | ---------------------------------------------------------- |
| `kalfa.transport.event`        | every one                 | `open`, `frame`, `closed` or `refused`                     |
| `kalfa.transport.connection`   | `open`, `frame`, `closed` | the `ConnectionId`                                         |
| `kalfa.transport.frames`       | `closed`                  | how many frames the connection carried                     |
| `kalfa.transport.close.code`   | `closed`                  | the code the connection ended with                         |
| `kalfa.transport.close.origin` | `closed`                  | who started the end: `app`, `client`, `failure` or `error` |

- A frame's span is a child of the frame's own trace.
- A connection upgraded with `traceFrames: false` runs its frames with the tracer off. `open`, `closed` and the
  refusals still make their spans, and `closed` still counts the frames.
- A refusal span ends with a failure and names nothing of the socket.
- Events on a span: `transport.close.after` when the platform's close event comes after a close the gateway started,
  and `transport.send.dropped` when a `send` reached a socket that could no longer send.

`transport.push` attributes:

| Attribute                      | Value                                                                |
| ------------------------------ | -------------------------------------------------------------------- |
| `kalfa.transport.push.to`      | who it went to: `tag` or `connection`                                |
| `kalfa.transport.push.found`   | how many sockets the platform listed                                 |
| `kalfa.transport.push.sent`    | how many got the frame                                               |
| `kalfa.transport.push.skipped` | how many it skipped: not the gateway's, closing, or not the id named |
| `kalfa.transport.push.dropped` | how many sends threw                                                 |

- The pushed frame carries this span's trace.
- No tag, id or value is written to it, since a tag may hold a person's key. A push whose value the schema refuses ends
  with a failure, before the counts.
