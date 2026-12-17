// Ticket 3504, kalfa/cli (new work): E1 of the approved plan, for `entry` (internal/entry.ts):
// what `bin.ts` reads before anything runs. It is a pure function of the arguments, the environment and the current folder.
//
// What the code does, as this law holds it to (the plan's "The shape"):
// - A leading `--skip-infer` is the host's: it sets `skip` and is taken out of the arguments. One after the first argument is
//   a subcommand's own and stays.
// - `KALFA_SKIP_INFER` set to anything but the empty text sets `skip` too.
// - `KALFA_HERE` is the run folder, resolved against the current folder, unless it is missing or empty: then the run folder is
//   the current folder.
import { posix } from "node:path";

import { expect, it } from "@effect/vitest";
import { Schema } from "effect";

import { entry } from "./internal/entry.ts";

const check = { arbitrary: { seed: 119120, runs: 100 } };

const Word = Schema.String.check(Schema.isPattern(/^[a-z]{1,6}$/u));

const Here = Schema.Union([
  Schema.Literal("missing"),
  Schema.Literal("empty"),
  Schema.Struct({ relative: Word }),
  Schema.Struct({ absolute: Word }),
]);

const Skip = Schema.Literals(["missing", "empty", "one"]);

const Argv = Schema.Struct({
  words: Schema.Array(Word).check(Schema.isMaxLength(4)),
  leading: Schema.Boolean,
  later: Schema.Int.check(Schema.isBetween({ minimum: 0, maximum: 4 })),
  withLater: Schema.Boolean,
});

// E1. Plant: strip `--skip-infer` anywhere in the arguments: red when a later one stays.
it.prop(
  "E1: a leading --skip-infer sets skip and leaves args, one after the first argument stays in args, KALFA_SKIP_INFER non-empty sets skip, and KALFA_HERE is resolved against the current folder",
  { argv: Argv, here: Here, skip: Skip, cwd: Word },
  ({ argv, here, skip, cwd }) => {
    const written = [...(argv.leading ? ["--skip-infer"] : []), ...argv.words];

    // A later flag comes after at least one other argument, so it is never the leading one.
    if (argv.withLater && written.length > 0) {
      written.splice(1 + (argv.later % written.length), 0, "--skip-infer");
    }

    const rest = argv.leading ? written.slice(1) : written;

    const env: Record<string, string | undefined> = {
      ...(skip === "missing" ? {} : { KALFA_SKIP_INFER: skip === "empty" ? "" : "1" }),
      ...(here === "missing"
        ? {}
        : {
            KALFA_HERE:
              here === "empty" ? "" : "relative" in here ? here.relative : `/${here.absolute}`,
          }),
    };

    const folder = `/work/${cwd}`;
    const got = entry(written, env, folder);

    expect(got.args).toEqual(rest);
    expect(got.skip).toBe(argv.leading || skip === "one");

    const wanted =
      here === "missing" || here === "empty"
        ? folder
        : "relative" in here
          ? posix.resolve(folder, here.relative)
          : `/${here.absolute}`;

    expect(got.here).toBe(wanted);
  },
  check,
);
