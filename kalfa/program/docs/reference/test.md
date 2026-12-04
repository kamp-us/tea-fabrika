# The test entry point

The laws every journal passes, and one step of a program run alone.

```ts
import { step, suite } from "@kalfa/program/test";
```

It imports Vitest and `@effect/vitest`, the package's two optional peers, so only tests import it.

## `step`

```ts
step(program, message, { states?, args? }): Effect<Stepped<E>, never, R>
```

- Runs one step of a program alone, from the state values the test names, with no stream and no journal.
- `states` is a list of `[state, value]` pairs, each value held to its state's type. A state left out starts from its
  `defaultValue`.
- `args` is required exactly when the program declares args.
- The values and the message go through their JSON form as a real step's do, so a value its schema cannot save is a
  defect here too.
- It never fails. A typed error, a defect or a step that interrupts itself is in `exit`, and nothing the step wrote is kept
  then.
- It needs what the step uses, without the states.
- It takes a program, not a supervised one.

`Stepped<E>`:

| Field | Type | What it is |
| --- | --- | --- |
| `exit` | `Exit<void, E>` | How the step ended. |
| `read(state)` | `<N, A>(State<N, A>) => A` | The value after the step: its write when it ended well, else the value it was given, else the state's first value. |

`Given` is one `[State.Any, unknown]` pair.

## `suite`

```ts
suite(name, { journal }, options?): void
```

- The laws every journal passes, as one Vitest `describe` block. A journal's own test file calls it.
- `journal` is a function that builds a fresh `Layer<Journal, E>` for each run (`Subject<E>`).
- `options.runs` is how many drawn runs each law checks, 100 by default (`SuiteOptions`). A slow journal may lower it.

The laws: a cut step runs again and a confirmed one never does; a defect leaves its step unconfirmed; a saved value that
no longer fits is a defect at its first read; places do not mix; a recovered step's span says so and it reads its first
delivery id and metadata; an init that did not end well runs again; and a tool's kept answer, a typed error among them,
names its tool and parameters and is given back and not done again.

## Not for outside use

The readiness bar for npm ships only `@kalfa/github`'s `/test`
([its line 6](https://github.com/kamp-us/tea-fabrika/issues/3181#issuecomment-7402706696)), so this entry point is not
meant for outside use. The package's own readiness ticket is
[#3207](https://github.com/kamp-us/tea-fabrika/issues/3207).
