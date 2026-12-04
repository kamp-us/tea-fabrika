# How to carry a diagnostic on an error

Use this when code fails with a typed error and the command that handles it should report a diagnostic without knowing
the error's type. The error holds a carried diagnostic under the key `diagnostic`.

## Give the error a `diagnostic` getter

Declare the code once with `Diagnostic.make`, here `UnknownSetting`. Then return `Diagnostic.carry` from a getter on
the error class:

```ts
import * as Diagnostic from "@kalfa/diagnostics/Diagnostic";
import * as Diagnostics from "@kalfa/diagnostics/Diagnostics";
import { Effect, Option, Schema } from "effect";

export class UnknownSettingError extends Schema.TaggedError<UnknownSettingError, { readonly brand: unique symbol }>()(
  "UnknownSettingError",
  {
    setting: Schema.String,
    line: Schema.Int,
  },
) {
  get diagnostic(): Diagnostic.Carried {
    return Diagnostic.carry(UnknownSetting, {
      message: `The setting \`${this.setting}\` is not declared.`,
      place: Diagnostic.Place.cases.repo.make({ path: ".config/settings.toml", line: this.line }),
      hint: "Check the spelling against the settings reference.",
    });
  }
}

// Where the error is handled: report what it carries through `report`, or nothing.
const reportCarried = (error: UnknownSettingError) =>
  Option.match(Diagnostic.fromError(error), {
    onNone: () => Effect.void,
    onSome: (carried) => Diagnostics.report(carried.declared, carried.fields),
  });
```

`carry` takes no severity: a carried diagnostic is always an error. It checks nothing, so a blank message or a bad
place is caught when the handler reports it, and `report` dies then. Report each of your errors in your own tests to
catch that early.

## Build the place with its maker if your lint asks

If your lint refuses a `_tag` written by hand (as `anti-slop-effect/no-manual-tagged-construction` does), build each
place with its kind's maker, `Diagnostic.Place.cases.<kind>.make`, as the getter above does. The maker checks the place
and throws on a bad one.

## Report it where the error is handled

`Diagnostic.fromError` takes any value. Use it on whatever the program failed with:

```ts
const handled = <A, R>(program: Effect.Effect<A, unknown, R>) =>
  program.pipe(
    Effect.catch((failure) =>
      Option.match(Diagnostic.fromError(failure), {
        onNone: () => Effect.fail(failure),
        onSome: (carried) => Diagnostics.report(carried.declared, carried.fields),
      }),
    ),
  );
```

An error that carries nothing fails on, unchanged. `fromError` does not follow a `cause`: an error that wraps another
gives its own `diagnostic`.

See [`Diagnostic.carry` and `Diagnostic.fromError` in the reference](../reference/Diagnostic.md#carry).
