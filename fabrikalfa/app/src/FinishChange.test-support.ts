import { fileURLToPath } from "node:url";

import { source } from "@kalfa/fabrika";
// The decided `finish_change` script on a real project file. A stand-in for each of its three programs writes down every request it gets, and
// says an event when the law tells it to.
import * as ci from "@kalfa/fabrika/ci";
import * as deliver from "@kalfa/fabrika/deliver";
import * as review from "@kalfa/fabrika/review";
import { assemble } from "@kalfa/os/build";
import { ProgramVersion } from "@kalfa/os/version";
import { Context, Effect, FileSystem, Schema } from "effect";

import type { Target } from "./CI.test-support.ts";
import { type Life, stage, standIn } from "./ScriptStage.test-support.ts";

const SCRIPT = "/packs/fabrika/work/finish_change";
const real = {
  ci: ci.declaration,
  review: review.declaration,
  deliver: deliver.declaration,
} as const;
/** The programs of the script, in the order it starts them. */
const steps = ["ci", "review", "deliver"] as const;
export type Step = (typeof steps)[number];

/** `c1` to `c7` are commits of the change, each newer than the one before. `m1` is the merge. */
export const commits = {
  c1: "1".repeat(40),
  c2: "2".repeat(40),
  c3: "3".repeat(40),
  c4: "4".repeat(40),
  c5: "5".repeat(40),
  c6: "6".repeat(40),
  c7: "7".repeat(40),
  m1: "a".repeat(40),
} as const;
export type Commit = keyof typeof commits;
const About = Schema.Struct({ commit: Schema.Literals(Object.values(commits)) });
const nameOf = (body: unknown) => {
  const { commit } = Schema.decodeUnknownSync(About)(body);
  return Object.entries(commits).find(([, id]) => id === commit)![0];
};

export const desk = Effect.fnUntraced(function* (file: string) {
  /** One entry for each request, by its id. A request that comes again after a restart is the same one, as it is for a real host. */
  const calls = new Map<string, string>();
  const script = yield* (yield* FileSystem.FileSystem).readFile(
    fileURLToPath(new URL("work/finish_change.fab", source)),
  );
  const pack = yield* assemble("fabrika", [
    ...steps.map((step, n) => {
      const version = ProgramVersion.make(String(n + 1).repeat(64));
      const program = standIn(real[step], (id, input, body) => {
        calls.set(id, `${step}.${input} ${nameOf(body)}`);
        return undefined;
      });
      const load = Effect.succeed({ ...program, version });
      return { path: step + ".fab.ts", version, load };
    }),
    { path: "work/finish_change.fab", bytes: script },
  ]);
  const { open } = yield* stage(
    file,
    pack,
    [SCRIPT],
    () =>
      Effect.succeed({
        programs: new Map(),
        services: () => Effect.succeed(Context.empty()),
      }),
    // `reserve`, which other laws put behind the name, is not in this pack.
    { room: "/packs/fabrika", line: "ci" },
  );
  let sent = 0;
  return {
    open,
    /** Every request that a program got, in order. */
    calls: () => [...calls.values()],
    start: (life: Life) =>
      life.start(SCRIPT, "finish_change --by @scribe --reviewMaxAge 5min as checks", "start"),
    /** Somebody asks the running script for something. */
    ask: (life: Life, job: typeof Target.Type, input: string, data: Schema.Json) =>
      life.send(job, "sent-" + ++sent, { _tag: input, data }),
    /** One of its programs says an event. */
    say: Effect.fnUntraced(function* (
      life: Life,
      job: typeof Target.Type,
      step: Step,
      event: string,
      data: Schema.Json,
    ) {
      const program = yield* life.stepOf(job, steps.indexOf(step));
      yield* life.send(program, "sent-" + ++sent, { _tag: "say_" + event, data });
    }),
  };
});
