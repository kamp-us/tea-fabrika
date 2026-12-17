// D24: the code blocks of the README and of every page under docs/, word for word, so the package's compiler checks
// that they compile. Each place is typed as `Diagnostic.Place`, so a kind written wrong, or a place written without
// its type, does not compile. Package.test.ts reads the docs and this file and checks that every block is here, apart
// from import lines, which sit together at the top. Change a block in one and the same block in the other.
// A block that several pages share is here once, at the top level. A page's own blocks sit in a function named for
// the page, so their names stay apart and the tutorial's runs do not run here; the one test block runs as a test.
// D24 plant: drop `: Diagnostic.Place` from one example below, and tsc refuses `formatPlace` on it.
/* oxlint-disable anti-slop-effect/no-manual-tagged-construction -- the docs show a caller writing a place as plain data, and each example is checked as written */
import { expect, expectTypeOf, it } from "@effect/vitest";
import * as Diagnostic from "@kalfa/diagnostics/Diagnostic";
import * as Diagnostics from "@kalfa/diagnostics/Diagnostics";
import * as Hidden from "@kalfa/diagnostics/Hidden";
import * as TestDiagnostics from "@kalfa/diagnostics/TestDiagnostics";
import { Console, Effect, Layer, Option, Redacted, Ref, Schema } from "effect";

// README.md and reference/Diagnostic.md.
export const UnknownSetting = Diagnostic.make("config/unknown-setting", {
  explain:
    "A settings file names a setting that no app declares. Check the spelling against the settings reference.",
});

// reference/Diagnostics.md.
// Effect<void, never, Diagnostics.Diagnostics>
const found = Diagnostics.report(UnknownSetting, {
  severity: "error",
  message: "The setting `service.prot` is not declared.",
  place: { _tag: "repo", path: ".config/settings.toml", line: 4 },
  hint: "Did you mean `service.port`?",
});

// reference/Diagnostic.md.
// A file in the repo: a path from the repo root, with a line and a column when known. The whole repo is ".".
const repo: Diagnostic.Place = { _tag: "repo", path: "docs/setup.md", line: 12 };

// A file under the home folder: starts with "~/" or "$NAME/". A login name is never printed.
const home: Diagnostic.Place = { _tag: "home", path: "~/.demo/demo.toml", line: 3, column: 1 };
const variableHome: Diagnostic.Place = { _tag: "home", path: "$DEMO_HOME/demo.toml", line: 2 };

// An environment variable, by name. No line and no column.
const environment: Diagnostic.Place = { _tag: "environment", name: "DEMO_INSTANCE_PORT" };

// A command-line flag, by name as typed, with its hyphens. No line and no column.
const flag: Diagnostic.Place = { _tag: "flag", name: "--instance.port" };

Diagnostic.formatPlace(repo); // "docs/setup.md:12"
Diagnostic.formatPlace(home); // "~/.demo/demo.toml:3:1"
Diagnostic.formatPlace(variableHome); // "$DEMO_HOME/demo.toml:2"
Diagnostic.formatPlace(environment); // "environment variable DEMO_INSTANCE_PORT"
Diagnostic.formatPlace(flag); // "flag --instance.port"

// how-to/test-reports.md and reference/TestDiagnostics.md.
const program = found.pipe(
  Effect.andThen(TestDiagnostics.reported),
  Effect.provide(TestDiagnostics.layer),
);
// [{ code: "config/unknown-setting", severity: "error", message: "...", place: { ... }, hint: "..." }]

// how-to/carry-a-diagnostic.md.
export class UnknownSettingError extends Schema.TaggedError<
  UnknownSettingError,
  { readonly brand: unique symbol }
>()("UnknownSettingError", {
  setting: Schema.String,
  line: Schema.Int,
}) {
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

// how-to/hide-a-cause.md and reference/Hidden.md.
export class StoreFailed extends Schema.TaggedError<
  StoreFailed,
  { readonly brand: unique symbol }
>()("StoreFailed", {
  cause: Hidden.Cause,
}) {}

// The cause is made with `Redacted.make`; `Schema.toCodecJson` of the error writes its `cause` as "<redacted>".
const failed = new StoreFailed({ cause: Redacted.make(new Error("bad value")) });

// tutorials/first-diagnostic.md.
const tutorial = () => {
  const MissingTitle = Diagnostic.make("notes/missing-title", {
    explain: "A note's first line is not a `# ` heading. Every note needs a title there.",
  });

  console.log(MissingTitle.code);

  const checkNote = Diagnostics.report(MissingTitle, {
    severity: "warning",
    message: "The note has no title.",
    place: { _tag: "repo", path: "notes/today.md", line: 1 },
    hint: "Add a `# ` heading on the first line.",
  });

  const collected = checkNote.pipe(
    Effect.andThen(TestDiagnostics.reported),
    Effect.provide(TestDiagnostics.layer),
  );

  console.log(Effect.runSync(collected));

  const printLine = Layer.succeed(Diagnostics.Diagnostics, {
    report: (diagnostic: Diagnostic.Reported) =>
      Effect.sync(() => {
        const where = Diagnostic.formatPlace(diagnostic.place);

        console.log(`${where}: ${diagnostic.severity} ${diagnostic.code}: ${diagnostic.message}`);
        console.log(`  hint: ${diagnostic.hint}`);
      }),
  });

  Effect.runSync(checkNote.pipe(Effect.provide(printLine)));
};

// how-to/hide-a-cause.md.
const hideACause = () => {
  const written = Schema.encodeSync(Schema.toCodecJson(StoreFailed))(failed);
  // { _tag: "StoreFailed", cause: "<redacted>" }

  const original = Redacted.value(failed.cause);

  class LookupFailed extends Schema.TaggedError<LookupFailed, { readonly brand: unique symbol }>()(
    "LookupFailed",
    {
      cause: Schema.optional(Hidden.Cause),
    },
  ) {}

  const withoutCause = Schema.encodeSync(Schema.toCodecJson(LookupFailed))(new LookupFailed({}));
  // { _tag: "LookupFailed" }

  return { written, original, withoutCause };
};

// how-to/show-a-diagnostic.md.
const showADiagnostic = () => {
  const printDiagnostic = (diagnostic: Diagnostic.Reported) =>
    Console.error(
      `${Diagnostic.formatPlace(diagnostic.place)}: ${diagnostic.severity} ${diagnostic.code}: ${diagnostic.message}\n  hint: ${diagnostic.hint}`,
    );

  const printing = Layer.succeed(Diagnostics.Diagnostics, { report: printDiagnostic });

  const exitCode = <A, E>(program: Effect.Effect<A, E, Diagnostics.Diagnostics>) =>
    Effect.gen(function* () {
      const errors = yield* Ref.make(0);

      yield* program.pipe(
        Effect.provideService(Diagnostics.Diagnostics, {
          report: (diagnostic: Diagnostic.Reported) =>
            printDiagnostic(diagnostic).pipe(
              Effect.andThen(
                Ref.update(errors, (count) => count + (diagnostic.severity === "error" ? 1 : 0)),
              ),
            ),
        }),
      );

      return (yield* Ref.get(errors)) === 0 ? 0 : 1;
    });

  const longText = (declared: ReadonlyArray<Diagnostic.Declared>, code: string) =>
    declared.find((each) => each.code === code)?.explain;

  return { printing, exitCode, longText };
};

// how-to/carry-a-diagnostic.md.
const carryADiagnostic = () => {
  const handled = <A, R>(program: Effect.Effect<A, unknown, R>) =>
    program.pipe(
      Effect.catch((failure) =>
        Option.match(Diagnostic.fromError(failure), {
          onNone: () => Effect.fail(failure),
          onSome: (carried) => Diagnostics.report(carried.declared, carried.fields),
        }),
      ),
    );

  return handled;
};

// how-to/test-reports.md: the guide's own test, run as one.
it.effect("reports the unknown setting as an error", () =>
  Effect.gen(function* () {
    yield* found;

    const [first] = yield* TestDiagnostics.reported;

    expect(first?.code).toBe("config/unknown-setting");
    expect(first?.severity).toBe("error");
  }).pipe(Effect.provide(TestDiagnostics.layer)),
);

it("D24 type: the docs' examples compile", () => {
  // These compile-time laws need tsc, which the lead runs after the build.
  expectTypeOf(failed.cause).toEqualTypeOf<Redacted.Redacted<unknown>>();
  expectTypeOf(program).toBeObject();
  // `Option.match` gives a union of its two branches, so the check is `toExtend`, not equality.
  expectTypeOf(reportCarried).returns.toExtend<
    Effect.Effect<void, never, Diagnostics.Diagnostics>
  >();
  expectTypeOf(Diagnostic.formatPlace).toEqualTypeOf<(place: Diagnostic.Place) => string>();
  expectTypeOf(tutorial).returns.toBeVoid();
  expectTypeOf(hideACause).returns.toHaveProperty("written");
  expectTypeOf(showADiagnostic().exitCode(found)).toExtend<Effect.Effect<0 | 1>>();
  expectTypeOf(showADiagnostic().printing).toExtend<Layer.Layer<Diagnostics.Diagnostics>>();
  expectTypeOf(carryADiagnostic()(found)).toExtend<
    Effect.Effect<void, unknown, Diagnostics.Diagnostics>
  >();
});
