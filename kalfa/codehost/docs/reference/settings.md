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
