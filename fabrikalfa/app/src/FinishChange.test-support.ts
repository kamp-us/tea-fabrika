import { fileURLToPath } from "node:url";

import { source } from "@kalfa/fabrika";
// The decided `finish_change` script on a real project file. A stand-in for each of its three programs writes down every request it gets, and
// says an event when the law tells it to.
import * as ci from "@kalfa/fabrika/ci";
import * as deliver from "@kalfa/fabrika/deliver";
import * as review from "@kalfa/fabrika/review";
import { assemble } from "@kalfa/os/build";
import type { PayingHost } from "@kalfa/os/node";
import { ProgramVersion } from "@kalfa/os/version";
import { ProcessLedger } from "@kalfa/program/ledger";
import { Context, Effect, FileSystem, Schema } from "effect";

import { read as rowsOf, type Target } from "./CI.test-support.ts";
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

/** The receipt of one saved message: who sent it, its id in the inbox of its program, and its place in the project file. */
const Receipt = Schema.Struct({
  body: Schema.Struct({
    send: ProcessLedger.Addressed.fields.send,
    decision: Schema.TaggedStruct("accepted", { entry: Schema.String, position: Schema.Int }),
  }),
});
/** The two messages that `finish_change` saves in one step when a commit passes. Two programs take them, and either can wake first. */
const pair = ["deliver.observe", "review.check"];
interface Call {
  readonly words: string;
  /** Only for one of the pair: the job that sent it and its commit, and its place in the project file. */
  readonly saved?: { readonly of: string; readonly position: number };
}
/** Whether these two are one job's pair about one commit, and the second was saved first. */
const isLate = ({ saved: one }: Call, { saved: next }: Call) =>
  one !== undefined && next !== undefined && one.of === next.of && next.position < one.position;
/**
 * Every request that the programs of a project took. One entry for each, by its id: a request that comes again after a restart is the same one,
 * as it is for a real host.
 */
export const taken = () => {
  let ledger: PayingHost["ledger"];
  const calls = new Map<string, Call>();
  const savedOf = (id: string, commit: string | undefined) => {
    const found = Effect.runSync(rowsOf(ledger, "os/sends"))
      .filter(Schema.is(Receipt))
      .filter(({ body }) => body.decision.entry === id);
    // An id is unique in one inbox only, and a guess here could hide a wrong order.
    if (found.length !== 1) throw new Error(`${found.length} saved messages have the id ${id}`);
    const { send, decision } = found[0]!.body;
    return { of: `${send.issuer} ${commit}`, position: decision.position };
  };
  return {
    /** For the stage, which calls it before any program runs, in each life of the project. It brings no service of its own. */
    services: (host: PayingHost) =>
      Effect.sync(() => {
        ledger = host.ledger;
        return Context.empty();
      }),
    /** Writes down one request, as its program takes it. Its words start with the program and input, and then the commit if it has one. */
    add: (id: string, words: string) => {
      const [what, commit] = words.split(" ");
      calls.set(id, { words, ...(pair.includes(what!) && { saved: savedOf(id, commit) }) });
    },
    /** All of them as they were taken, but a pair that stands together goes as it was saved. */
    words: () => {
      const all = [...calls.values()];
      for (let n = 1; n < all.length; n++) {
        const [one, next] = [all[n - 1]!, all[n]!];
        if (isLate(one, next)) all.splice(n - 1, 2, next, one);
      }
      return all.map(({ words }) => words);
    },
  };
};

export const desk = Effect.fnUntraced(function* (file: string) {
  const calls = taken();
  const script = yield* (yield* FileSystem.FileSystem).readFile(
    fileURLToPath(new URL("work/finish_change.fab", source)),
  );
  const pack = yield* assemble("fabrika", [
    ...steps.map((step, n) => {
      const version = ProgramVersion.make(String(n + 1).repeat(64));
      const program = standIn(real[step], (id, input, body) => {
        calls.add(id, `${step}.${input} ${nameOf(body)}`);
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
        services: calls.services,
      }),
    // `reserve`, which other laws put behind the name, is not in this pack.
    { room: "/packs/fabrika", line: "ci" },
  );
  let sent = 0;
  return {
    open,
    /** Every request that a program got, as `taken` puts them. */
    calls: calls.words,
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
