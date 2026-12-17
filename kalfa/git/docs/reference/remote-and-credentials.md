# `Remote` and `Credentials`

What a [`fetch`](repository.md#fetch) reads from, and the service it asks for a credential.

## `@kalfa/git/Remote`

| Export                                        | Is                                                                                                                                                                                                             |
| --------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `Name`                                        | Schema for a remote's name in this repository's config, such as `origin`. With `refs/remotes/` in front and `/x` after it, it is a `RefName`, and it does not start with `-`. Branded `@kalfa/git/RemoteName`. |
| `Url`                                         | Schema for a remote's URL, as below. Branded `@kalfa/git/RemoteUrl`.                                                                                                                                           |
| `Remote`                                      | Schema for `{ _tag: "Named", name }` or `{ _tag: "Url", url }`.                                                                                                                                                |
| `named(name)`                                 | The remote with this name in the config.                                                                                                                                                                       |
| `url(url)`                                    | The remote at this URL, with no name.                                                                                                                                                                          |
| `NoSuchRemote`, `BadRemoteUrl`, `FetchFailed` | See [errors](errors.md#from-the-other-entry-points).                                                                                                                                                           |

### What `Url` takes

- `https://host[:port]/path`, `file:///abs/path` or an absolute path.
- `http://` only to `127.0.0.1` and `[::1]`, written so, with or without a port, for a local mirror or a test server.
  `localhost` and every other name are refused.
- No user, password, query or fragment, and no space, backslash or control character.
- The host must be the text the URL parser reads, but for capital letters A to Z, which it lowers. So a capital letter is
  accepted, a default port must not be written out, and an international name is written as `xn--`. No character the
  parser drops, maps or decodes can hide a host.
- A file URL's path does not start with two slashes, and neither does an absolute path.
- `ssh://`, `git@host:path`, `ext::`, `fd::` and relative paths are refused.

## `@kalfa/git/Credentials`

| Export         | Is                                                                                                                                                                                       |
| -------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `Credentials`  | The service a fetch asks once, with the URL git will use: `{ ask: (url: Url) => Effect<Option<Credential>, NoCredential> }`. `Option.none()` means no credential is needed.              |
| `Credential`   | Schema class `{ username, password }`. `password` is `Redacted`, so it prints as `<redacted>`, and its JSON form refuses to hold it. Each is one line: no CR, LF, NUL or lone surrogate. |
| `NoCredential` | Tagged error `{ url }`: the service could not give a credential.                                                                                                                         |
| `none`         | `Layer<Credentials>` that gives no credential, for a local path, a memory remote or a public remote.                                                                                     |

A program picks the layer that provides `Credentials` at its top. The `/process` adapter hands a credential to git for
that one transfer only, and never on a command line, in the environment, a file, a span, a log or a failure: see
[the git adapter](../explanation/git-adapter.md#how-a-fetch-runs).
