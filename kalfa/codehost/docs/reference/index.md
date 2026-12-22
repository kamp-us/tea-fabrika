# Reference

The facts of the package, for looking up while you work. Each page mirrors one entry point or one part of the root. To
learn the package, start with the [tutorial](../tutorials/first-read.md); for a task, see the
[how-to guides](../how-to/index.md).

## The root, `@kalfa/codehost`

The root exports namespaces: `import { CodeHost, Read, Write } from "@kalfa/codehost"`.

| Page                            | Covers                                                                                                                                      |
| ------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------- |
| [`CodeHost`](CodeHost.md)       | The reading service, the writer services, one for each kind of write, `RepositoryVariables` and `make`.                                     |
| [`Read`](Read.md)               | Every read: what it answers, what it fails, what the core checks. `Reads`, for adapters.                                                    |
| [Writes](Write.md)              | `Write`, every kind of write, the host commit and comment rules, `ChangeRequests` and `Check.postCheck`.                                    |
| [Values](values.md)             | `RepositoryPath`, `HostAccount`, `Author`, `ChangeRequest`, `Issue`, `Comment`, `HostCommit`, `Check`, `Review`, `RefRule`, `HostSettings`. |
| [`Subject`](Subject.md)         | What a listener's watch reads, as data, and `Subject.read`, which reads it once as JSON.                                                    |
| [`AccessGrant`](AccessGrant.md) | The ask, the rule a grant keeps, what is given, and the parts an adapter fills.                                                             |
| [Errors](errors.md)             | Every error, `HostRefused`'s reasons, the hidden cause, and the unions.                                                                     |
| [`Settings`](settings.md)       | The three settings and the values the layers take.                                                                                          |

## The other entry points

| Import                           | Page                                 | Holds                                                                                                                  |
| -------------------------------- | ------------------------------------ | ---------------------------------------------------------------------------------------------------------------------- |
| `@kalfa/codehost/memory`         | [The memory host](memory.md)         | A host as a plain value, its controls and layers, for tests.                                                           |
| `@kalfa/codehost/github`         | [GitHub](github.md)                  | The layers over `@kalfa/github`, every route each call sends, and how GitHub's answers map.                            |
| `@kalfa/codehost/github/webhook` | [GitHub webhooks](github-webhook.md) | The events a watch wakes on, and what one checked delivery describes.                                                  |
| `@kalfa/codehost/local`          | [The local host](local.md)           | The layer over Git repositories and one SQLite file, its patch sets, its ref rules, its merge queue and its stand-ins. |

## The rules every entry point shares

- [Spans](spans.md): each call's span and its attributes.

## Not for outside use

`internal/` and the test files are private: they are not entry points. `@kalfa/codehost/package.json` is exported for
tools that read the manifest.
