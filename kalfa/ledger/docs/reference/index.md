# Reference

The facts of the package, for looking up while you work. Each page mirrors one entry point or one module of the root. To
learn the package, start with the [tutorial](../tutorials/first-entries.md); for a task, see the
[how-to guides](../how-to/index.md).

## The root, `@kalfa/ledger`

```ts
import {
  EntryId,
  Ledger,
  LedgerAdmission,
  LedgerMiddleware,
  RemoteLedger,
  Revision,
} from "@kalfa/ledger";
```

| Page                                        | Covers                                                                                                                                                             |
| ------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| [`Ledger`](./Ledger.md)                     | `RemoteLedger`, `Ledger`, `AppendOptions`, `ReadOptions`, `StepReadOptions`, `Page`, `Head`, `Transaction`, `Step`, the rules of each call, and `followByWaiting`. |
| [Values](./values.md)                       | `EntryId`, `EntryName`, `child`, `Revision`, `Position`, `Metadata`, `NewEntry`, `Entry`, `Placed`, `Settings`, `defaults`.                                        |
| [Errors](./errors.md)                       | The five refusals, `EmptyTypes`, the three failures, and the unions `Refusal` and `Failure`.                                                                       |
| [`LedgerMiddleware`](./LedgerMiddleware.md) | Stamps: `Service`, `layer`, `wrap`, `wrapRemote`, `stamp`, and their types.                                                                                        |
| [`LedgerAdmission`](./LedgerAdmission.md)   | Admissions: `LedgerAdmission`, `Admit`, `Incoming`, `AnyAdmission`, and the rules of step 11.                                                                      |

## The other entry points

| Import                     | Page                                                  | Holds                                                                                                                    |
| -------------------------- | ----------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------ |
| `@kalfa/ledger/memory`     | [The memory ledger](./memory.md)                      | `layer`: a new, empty Ledger kept in the process.                                                                        |
| `@kalfa/ledger/sqlite`     | [The SQLite ledger](./sqlite.md)                      | `layer` on a synchronous SQLite, the `Database` it reaches and its two adapters.                                         |
| `@kalfa/ledger/cloudflare` | [The Ledger on Cloudflare](./cloudflare.md)           | `LedgerObject`, `layer`, `serve`, `stub`, `Reader`, `Waker`, `ParkedWaits` and their types, and the class's connections. |
| `@kalfa/ledger/transport`  | [The remote ledger over a connection](./transport.md) | `layer`, `serve`, `Logs`, `Log`, `SignIn`, `Signed`, `VERSIONS`, `PING`.                                                 |

## The rules every entry point shares

- [One append, step by step](./append-order.md): the twelve steps of an append, and which refusal wins.
- [Spans](./spans.md): each span the providers and the stub make, and their attributes.

## Not for outside use

`internal/` and the test files are private: they are not entry points. `@kalfa/ledger/package.json` is exported for tools
that read the manifest.

## Words

The words the package uses, such as stream, revision, position, head, stamp and admission, are in
[the glossary](https://github.com/kamp-us/tea-fabrika/blob/main/kalfa/ledger/GLOSSARY.md).
