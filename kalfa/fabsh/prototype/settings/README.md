# Can a default use the existing argument type?

```fab
use @config
args --reviewMaxAge = @config.reviewMaxAge
```

This is a proposed fragment. Run `node kalfa/fabsh/prototype/settings/try.mjs` from this checkout.
Read [land.fab](./land.fab) for the whole example. The [earlier watcher](https://github.com/kamp-us/tea-fabrika/blob/50c63c00e78966b572d730409ed860c87a3fd542/kalfa/program/prototype/flow-run/calls/ordinary/scope/native/per-run-watch/fab/land.fab)
required a duration. The [earlier reader](https://github.com/kamp-us/tea-fabrika/blob/4de738fbc6ab08e22b4f69b7d6ae718da5ccc3ac/kalfa/fabsh/prototype/parser/reader.mjs)
refused `=` where it expected a type.

The [modified reader](./reader.mjs) recognizes a separate `=` token only in an argument declaration.
That leaves text like a URL containing an equals sign alone. The [driver](./try.mjs) looks for
`build --reviewMaxAge $reviewMaxAge` in the actual parsed call. In this fixture the consumer
requires a Duration. Both the inferred form above and the longer declaration below work.

```fab
args --reviewMaxAge build.reviewMaxAge = @config.reviewMaxAge
```

The right side describes one request. The actor can be supplied by a parent. The trial refuses a
paid action with exactly the right return type. It checks the presence of an explicit `use`, a
zero-input read, the declared answer and a separate permission to publish this kind of value.
It has no live settings to read. A quoted string remains text. The operation reference fails
as a value on an ordinary call. There is no general way to run a command inside an argument.

The script reader is real prototype code. The checker is a fixture for one name, one consumer,
one literal and one example contract. It cannot prove that an actor tells the truth or that
an answer belongs to this request. There is no execution, authorization, storage or general
type inference here. The [settings discussion](https://github.com/kamp-us/tea-fabrika/issues/3775)
owns the choice of spelling, permitted values and first-build scope.
