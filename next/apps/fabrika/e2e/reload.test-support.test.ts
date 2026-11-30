// The laws for reload.visual L17's fixture and its wait on dev (reload.test-support.ts). L17 runs a
// copy of dev.ts from a folder inside the repo. Node resolves the copy's bare imports from that
// folder's node_modules, then from each parent's. When the root lost its packages (PR 2546), the
// copy died at load on `@kalfa/config`, and the wait sat out its whole deadline saying nothing.
// R1 holds that the copy never needs the root's packages. R2 to R4 hold that the wait ends when
// dev's stdout ends, and names how dev ended and its stderr. None of these laws starts a process;
// R1 builds the real fixture, which writes only a scoped folder that is given back when it ends.
import { NodeServices } from "@effect/platform-node";
import { describe, expect, it } from "@effect/vitest";
import { runsFor } from "@kampus/vitest";
import {
  Arbitrary,
  Array as Arr,
  Cause,
  Effect,
  Exit,
  Fiber,
  FileSystem,
  Option,
  Path,
  Queue,
  Schema,
  String as Str,
  pipe,
} from "effect";
import { TestClock } from "effect/testing";
import { parseSync } from "oxc-parser";

import { APP, DevExited, DevSilent, fixture, heard } from "./reload.test-support.ts";

const SEED = 119120;

const options = { arbitrary: { seed: SEED, runs: runsFor({ fast: 30, full: 200 }) } };

/** The package a bare specifier names: its first segment, or its first two for a scoped name. */
const packageOf = (specifier: string) =>
  pipe(specifier, Str.split("/"), Arr.take(Str.startsWith("@")(specifier) ? 2 : 1), Arr.join("/"));

const isBare = (specifier: string) =>
  !Str.startsWith(".")(specifier) && !Str.startsWith("/")(specifier) && !Str.startsWith("node:")(specifier);

describe("the fixture's copy of dev.ts", () => {
  it.effect(
    "pinned: R1 (PR 2546): every bare import of dev.ts is held by the fixture's own node_modules, as the app resolves it",
    () =>
      Effect.gen(function* () {
        const fs = yield* FileSystem.FileSystem;
        const path = yield* Path.Path;
        const source = yield* fs.readFileString(path.join(APP, "dev.ts"));
        const { module } = parseSync("dev.ts", source);
        const specifiers = [
          ...Arr.map(module.staticImports, (entry) => entry.moduleRequest.value),
          ...Arr.flatMap(module.staticExports, (entry) =>
            Arr.flatMap(entry.entries, (one) => (one.moduleRequest === null ? [] : [one.moduleRequest.value])),
          ),
        ];
        const packages = pipe(specifiers, Arr.filter(isBare), Arr.map(packageOf), Arr.dedupe);
        expect(packages, "dev.ts imports @kalfa/config, the package the root walk once hid").toContain("@kalfa/config");

        // The real fixture, made in its scoped folder and given back when the law ends.
        const found = yield* Effect.scoped(
          Effect.gen(function* () {
            const { home } = yield* fixture;

            return yield* Effect.forEach(packages, (name) =>
              Effect.gen(function* () {
                const held = path.join(home, "node_modules", name);
                const real = yield* fs.realPath(path.join(APP, "node_modules", name));
                const linked = (yield* fs.exists(held)) ? yield* fs.realPath(held) : null;

                return { name, same: linked === real };
              }),
            );
          }),
        );

        expect(Arr.filter(found, ({ same }) => !same)).toEqual([]);
      }).pipe(Effect.provide(NodeServices.layer)),
  );
});

const ACCEPT = "wanted:";

const accept = Str.startsWith(ACCEPT);

/** A line dev prints that the law does not wait for. No line holds a newline: they come split. */
const other = Arbitrary.schema(Schema.String.check(Schema.isMaxLength(40))).pipe(
  Arbitrary.filter((line) => !accept(line) && !Str.includes("\n")(line)),
);

const wanted = other.pipe(Arbitrary.map((rest) => `${ACCEPT}${rest}`));

const between = (minimum: number, maximum: number) =>
  Arbitrary.schema(Schema.Int.check(Schema.isBetween({ minimum, maximum })));

/** One of two classes, drawn evenly, so the rarer one is never left to chance. */
const either = <A>(left: Arbitrary.Arbitrary<A>, right: Arbitrary.Arbitrary<A>) =>
  Arbitrary.schema(Schema.Boolean).pipe(Arbitrary.flatMap((pick) => (pick ? left : right)));

/** Lines of stderr, up to 40, or more than the 20 a failure keeps. */
const errors = either(
  Arbitrary.array(other, { maxLength: 40 }),
  Arbitrary.array(other, { minLength: 21, maxLength: 60 }),
);

/** How dev's run ended: an exit code from 0 to 255, or no code and why, as when a signal killed it. */
const ending = either<DevExited["end"]>(
  between(0, 255).pipe(Arbitrary.map((code) => ({ _tag: "Code", code }))),
  Arbitrary.schema(Schema.String).pipe(Arbitrary.map((cause) => ({ _tag: "NoCode", cause }))),
);

/** dev's exit, as the child process gives it: its code, or the failure that names why it has none. */
const exitOf = (end: DevExited["end"]) => (end._tag === "Code" ? Effect.succeed(end.code) : Effect.fail(end.cause));

const deadline = between(1, 120_000);

/** The text dev writes to stderr, one newline after each line. */
const stderrText = (lines: ReadonlyArray<string>) =>
  Arr.join(
    Arr.map(lines, (line) => `${line}\n`),
    "",
  );

/** What a failure names: stderr's last 20 lines, in order. */
const tailOf = (lines: ReadonlyArray<string>) => Arr.join(Arr.takeRight(lines, 20), "\n");

/** Lines on dev's stdout, then its end or not, as the stdout reader leaves them on the queue. */
const stdout = Effect.fnUntraced(function* (lines: ReadonlyArray<string>, ended: boolean) {
  const queue = yield* Queue.unbounded<string, Cause.Done>();
  yield* Queue.offerAll(queue, lines);

  if (ended) {
    yield* Queue.end(queue);
  }

  return queue;
});

/** How the wait has settled once the clock moved by `ms`, or none when it still waits. */
const settledAfter = Effect.fnUntraced(function* <A, E>(fiber: Fiber.Fiber<A, E>, ms: number) {
  yield* TestClock.adjust(ms);

  return Option.fromUndefinedOr(fiber.pollUnsafe());
});

describe("the wait for one of dev's lines", () => {
  it.effect.prop(
    "R2: stdout ends before a wanted line: DevExited at once, with how dev ended and stderr's tail",
    {
      lines: Arbitrary.array(other, { maxLength: 5 }),
      end: ending,
      errors,
      ms: deadline,
    },
    ({ lines, end, errors, ms }) =>
      Effect.gen(function* () {
        const queue = yield* stdout(lines, true);
        const fiber = yield* Effect.forkChild(
          heard(queue, exitOf(end), { text: Effect.succeed(stderrText(errors)), closed: Effect.void }, ms)(accept),
        );
        const settled = yield* settledAfter(fiber, 0);
        yield* Fiber.interrupt(fiber);

        expect(settled).toEqual(Option.some(Exit.fail(DevExited.make({ end, stderr: tailOf(errors) }))));
      }),
    options,
  );

  it.effect.prop(
    "R3: a wanted line dev printed before its stdout ended is the answer, never DevExited",
    {
      before: Arbitrary.array(other, { maxLength: 5 }),
      line: wanted,
      after: Arbitrary.array(either(other, wanted), { maxLength: 3 }),
      end: ending,
      errors,
      ms: deadline,
    },
    ({ before, line, after, end, errors, ms }) =>
      Effect.gen(function* () {
        const queue = yield* stdout([...before, line, ...after], true);
        const fiber = yield* Effect.forkChild(
          heard(queue, exitOf(end), { text: Effect.succeed(stderrText(errors)), closed: Effect.void }, ms)(accept),
        );
        const settled = yield* settledAfter(fiber, ms - 1);
        yield* Fiber.interrupt(fiber);

        expect(settled).toEqual(Option.some(Exit.succeed(line)));
      }),
    options,
  );

  it.effect.prop(
    "R4: dev still runs and prints no wanted line: DevSilent at the deadline, with stderr's tail",
    {
      lines: Arbitrary.array(other, { maxLength: 5 }),
      errors,
      ms: deadline,
    },
    ({ lines, errors, ms }) =>
      Effect.gen(function* () {
        const queue = yield* stdout(lines, false);
        const fiber = yield* Effect.forkChild(
          heard(queue, Effect.never, { text: Effect.succeed(stderrText(errors)), closed: Effect.void }, ms)(accept),
        );
        const early = yield* settledAfter(fiber, ms - 1);
        const late = yield* settledAfter(fiber, 1);
        yield* Fiber.interrupt(fiber);

        expect({ early, late }).toEqual({
          early: Option.none(),
          late: Option.some(Exit.fail(DevSilent.make({ stderr: tailOf(errors) }))),
        });
      }),
    options,
  );
});
