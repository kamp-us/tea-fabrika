# Reference

The reference describes every export of the package's five entry points: its name, its shape and the rules it holds.
It is for looking things up while you work. To learn the package, start with the
[tutorial](../tutorials/first-values.md); for a task, see the [how-to guides](../how-to/index.md).

## The entry points

| Import                               | Page                                   | Exports                                                                                                                                               |
| ------------------------------------ | -------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------- |
| `@kalfa/transport`                   | [`Transport`](./Transport.md)          | The namespace `Transport`: `encode`, `decode`, `encodeTraced`, `decodeTraced`, `socket`, `connect`, `challenge`, `accept`, `answer`                   |
| `@kalfa/transport`                   | [`Format`](./Format.md)                | `Format`, `Format.layerJsonRpc`, `TraceState`, and the wire shape of a frame                                                                          |
| `@kalfa/transport`                   | [Types](./types.md)                    | The types `Frame`, `Traced`, `Connected`, `Hello`, `Answer`                                                                                           |
| `@kalfa/transport`                   | [Errors](./errors.md)                  | `FormatError`, `NoSharedVersion`, `Stalled`                                                                                                           |
| `@kalfa/transport`                   | [`Transport`](./Transport.md#the-ping) | `ConnectWait`, and `Transport.pingFrames`                                                                                                             |
| `@kalfa/transport/Settings`          | [The ping](./Transport.md#settings)    | `pingInterval`, `connectWait`, `all`, `durations`, `PingInterval`, `ConnectWaitText`, and the type `Values`                                           |
| `@kalfa/transport/memory`            | [The memory pair](./memory.md)         | `pair`                                                                                                                                                |
| `@kalfa/transport/cloudflare`        | [The gateway](./cloudflare.md)         | `Gateway`, `serve`, `Hibernation`, `CloseCode`, `CloseReason`, `ConnectionId`, `NoteError`, `Tag`, `Target`, and the types `Connection`, `HeldSocket` |
| `@kalfa/transport/cloudflare/memory` | [The stand-in](./cloudflare-memory.md) | `make`, and the type `MemoryGateway`                                                                                                                  |

The package has no other entry point. `@kalfa/transport/package.json` is exported for tools that read the manifest.
`internal/` and the test files are private.

## The rules every entry point shares

- [Errors and close codes](./errors.md): `FormatError`, `NoSharedVersion`, `Stalled` and `NoteError`, the socket's own
  `SocketError`, and every close code the package sends.
- [Spans](./spans.md): each span the package makes and its attributes.

## Words

The words the package uses, such as connection, note, gateway and hello, are in [the glossary](https://github.com/kamp-us/tea-fabrika/blob/main/kalfa/transport/GLOSSARY.md).
