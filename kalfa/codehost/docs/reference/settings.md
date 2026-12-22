# `Settings`

`Settings` is a module of `@kalfa/codehost`'s root. It holds the package's three settings, made with `@kalfa/config`.
Join `Settings.all` into your app's settings group; the group checks each value when the app starts.

| Setting                | Export       | Value                             | Default    | Means                                                                                                                        |
| ---------------------- | ------------ | --------------------------------- | ---------- | ---------------------------------------------------------------------------------------------------------------------------- |
| `codehost.list.most`   | `listMost`   | `Most`, a whole number from 1     | `500`      | The most items one list read accepts. A longer list fails `TooMany`. An issue read gives a page of at most this many.        |
| `codehost.grant.lasts` | `grantLasts` | `Lasts`, duration text above zero | `"1 hour"` | How long an access grant lasts at most, counted from before the host is asked. The host's own expiry wins when it is sooner. |
| `codehost.grant.wider` | `grantWider` | `boolean`                         | `false`    | Whether a grant may open actions outside what the host gives for the ask. It never allows another repository.                |

| Export          | Is                                                                                                              |
| --------------- | --------------------------------------------------------------------------------------------------------------- |
| `all`           | The three settings, to join into a group.                                                                       |
| `Values`        | `{ most }`: what `CodeHost.make`, `MemoryHost.layer`, `CodeHostGitHub.layer` and `CodeHostGitHub.granted` take. |
| `GrantValues`   | `{ lasts, wider }`: what `AccessGrant.make`, `MemoryHost.grants` and `CodeHostGitHub.grants` take.              |
| `Most`, `Lasts` | The Schemas of the values.                                                                                      |

Outside a settings group, build `Values` by hand: `{ most: Settings.Most.make(500) }`.

## `RefRuleSettings`

`RefRuleSettings` is another module of the root. It holds one setting that a project writes its [ref rules](values.md#refrule)
in. It is not in `Settings.all`, since only an app that puts rules on a host needs it.

```toml
[codehost.rules.main]
qualified = [12]
needs = []
```

| Export   | Is                                                                                                                                            |
| -------- | --------------------------------------------------------------------------------------------------------------------------------------------- |
| `rules`  | `codehost.rules`: a table for each target branch, at least one. It has no default, and only the project's own file may set it.                |
| `Branch` | The Schema of one table: `qualified`, the account ids whose review a change to CI needs, and `needs`, a list of `Need`. Both are required.    |
| `toRule` | `(branch, { checks, ci }) => RefRule`: these checks, one review of every `ci` path by a person of `qualified`, then the branch's own `needs`. |

The file never names the checks or the CI paths. The app passes them from the settings that own them, so no list is
written twice.
