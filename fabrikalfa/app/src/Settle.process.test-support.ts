// A project that is killed with no time to do anything after (SIGKILL), at one moment between a saved row and the end of the script that asked for
// it. Node runs this file directly, outside Vitest: it opens the project's file with the ticket host alone, starts one job and kills itself.
// `dies` starts that process on a copy of a project's file, and tells what the project says once it is opened again.
import { copyFileSync } from "node:fs";
import { DatabaseSync, StatementSync } from "node:sqlite";

import { NodeServices } from "@effect/platform-node";
import { AssignTicket } from "@kalfa/fabrika/tickets/assign_ticket";
import { RecordEvidence } from "@kalfa/fabrika/tickets/record_evidence";
import { Reserve } from "@kalfa/fabrika/work/reserve";
import type { CommitId } from "@kalfa/git/CommitId";
import { Sender } from "@kalfa/identity";
import { Context, Effect, FileSystem, Layer, Schema } from "effect";
import { Digest } from "effect/crypto";
import { ChildProcess, ChildProcessSpawner } from "effect/process";

import { project, put, Target } from "./CI.test-support.ts";
import { eventually, reopened } from "./Settle.test-support.ts";
import { briefOf, stepOf } from "./Tickets.test-support.ts";

/** Each saved row: the stream that holds it, the step that asks for it by its place in its script, and how the two end. */
export const rows = {
  take: { stream: "reservations/", step: "work/reserve", slot: 0, ends: ["held", "held"] },
  if_empty: {
    stream: "tracker/",
    step: "tickets/assign_ticket",
    slot: 1,
    ends: ["assigned", "held"],
  },
  meet: {
    stream: "tracker/",
    step: "tickets/record_evidence",
    slot: 1,
    ends: ["closed", "closed"],
  },
} as const;
export type Row = keyof typeof rows;

/** One write of a transaction: its stream, its type and its body. */
type Written = readonly [stream: string, type: string, body: string];
type Moment = (write: Written, step: string) => boolean;
const journal =
  (of: "step" | "script", type: string, id: RegExp): Moment =>
  ([stream, is, body], step) =>
    stream.startsWith(of === "step" ? `journal/${step}#` : "journal/steps/") &&
    is === type &&
    id.test(body);
const result = /\[\\"answer\\",\d+,0\]/;
/**
 * The moments, in their order. Each is right after the first commit that holds such a write once the row is saved, but `answered`, which is when
 * the host has given its answer and nothing has saved it.
 */
const moments = {
  /** The row is saved, and the host has not answered. */
  saved: undefined,
  /** The host has answered, and the step has not saved the answer. */
  answered: undefined,
  /** The step has saved the answer, and not yet what it makes of it. `record_evidence` has no such moment: its answer is saved with its result. */
  kept: journal("step", "message", /\[\\"answer\\",\d+,\\"part\\"/),
  /** The step has saved its result. */
  resolved: journal("step", "message", result),
  /** The step has told its ending. */
  told: journal("step", "applied", result),
  /** The step is over, and its script does not know. */
  over: ([stream, type], step) => stream === `processes/${step}` && type === "exited",
  /** The script has been sent word. */
  sent: ([stream, type]) => stream === "os/sends" && type === "decision",
  /** The script has read the word. */
  heard: journal("script", "message", /generated/),
  /** The script has saved its own result. */
  concluded: journal("script", "message", result),
  /** The script has told its ending, and is not over. */
  ended: journal("script", "applied", result),
} satisfies Record<string, Moment | undefined>;
export type Point = keyof typeof moments;
export const points = Object.keys(moments) as readonly Point[];
export const pointsOf = (row: Row) => points.filter((point) => row !== "meet" || point !== "kept");

const Start = Schema.Struct({
  start: Schema.Tuple([Schema.Literals(["hold", "work/settle"]), Schema.String]),
  input: Schema.Struct({ _tag: Schema.String, data: Schema.Json }),
});
const Asked = Schema.fromJsonString(
  Schema.Struct({
    ...Start.fields,
    file: Schema.String,
    sender: Sender,
    row: Schema.Literals(["take", "if_empty", "meet"]),
    point: Schema.String,
  }),
);
const Started = Schema.fromJsonString(Target);

/** What to start for a row, on a project whose ticket 1 has two lines. `meet` needs the merge that settled the first. */
export const starts = {
  take: { start: ["hold", "as mine"], input: { _tag: "take", data: { brief: filed() } } },
  if_empty: { start: ["hold", "as mine"], input: { _tag: "name", data: { brief: filed() } } },
  meet: (commit: CommitId) =>
    ({
      start: ["work/settle", "--ticket 1 --criterion 2 --opening 1 as mine"],
      input: { _tag: "landed", data: { commit } },
    }) as const,
} as const;
function filed() {
  const ticket = { title: "Help link", body: "", criteria: ["code", "screenshot"] };
  return { ...briefOf(ticket, 1, "a"), author: { _tag: "human", id: "member" } };
}

/** Kills a project at this point on a copy of the file, and opens it twice more. */
export const dies = Effect.fnUntraced(function* (
  base: { readonly file: string; readonly caller: Sender },
  row: Row,
  point: Point,
  what: { readonly start: readonly [string, string]; readonly input: unknown },
) {
  const fs = yield* FileSystem.FileSystem;
  const file = (yield* fs.makeTempDirectoryScoped()) + "/project.db";
  copyFileSync(base.file, file);
  const asked = Schema.decodeUnknownSync(Schema.toType(Schema.Struct({ ...Start.fields })))(what);
  const child = yield* (yield* ChildProcessSpawner.ChildProcessSpawner).spawn(
    ChildProcess.make(
      process.execPath,
      [
        import.meta.filename,
        Schema.encodeSync(Asked)({ ...asked, file, sender: base.caller, row, point }),
      ],
      { stdin: "ignore", stdout: "ignore", stderr: "inherit" },
    ),
  );
  const status = yield* Effect.exit(child.exitCode);
  const { stream, step, slot } = rows[row];
  const target = Schema.decodeUnknownSync(Started)(yield* fs.readFileString(file + ".started"));
  const again = yield* reopened(file, base.caller);
  const saved = Effect.map(again.rows(stream + project), (all) =>
    all.filter(({ type }) => type === row),
  );
  const atDeath = yield* saved;
  /** What one more life of the project says: how the step and its script ended, each time either told an ending. */
  const life = Effect.scoped(
    Effect.gen(function* () {
      const app = yield* again.open(base.caller);
      const at = yield* stepOf(app.ledger, target, slot);
      yield* eventually(
        "the script's ending",
        Effect.map(app.endings(target, asked.start[0]), (all) => all.length || undefined),
      );
      // Anything told twice would come by now.
      yield* Effect.sleep("500 millis");
      return {
        step: yield* app.endings(at, step),
        script: yield* app.endings(target, asked.start[0]),
      };
    }),
  );
  const first = yield* life;
  const second = yield* life;
  return { isKilled: status._tag === "Failure", atDeath, first, second, after: yield* saved };
}, Effect.scoped);

if (import.meta.main) {
  const { file, sender, row, point, start, input } = Schema.decodeUnknownSync(Asked)(
    process.argv[2],
  );
  const kill = () => process.kill(process.pid, "SIGKILL");
  let step = "";
  let isSaved = false;
  let written: Written[] = [];
  const { all } = StatementSync.prototype;
  StatementSync.prototype.all = function (this: StatementSync, ...given: unknown[]) {
    if (this.sourceSQL.startsWith("INSERT INTO ledger_entries"))
      written.push([String(given[1]), String(given[5]), String(given[6])]);
    return Reflect.apply(all, this, given);
  } as typeof all;
  const { exec } = DatabaseSync.prototype;
  DatabaseSync.prototype.exec = function (this: DatabaseSync, sql) {
    exec.call(this, sql);
    if (sql.startsWith("BEGIN")) written = [];
    if (sql !== "COMMIT") return;
    const moment: Moment | undefined = moments[point as Point];
    if (isSaved && moment && written.some((write) => moment(write, step))) kill();
    isSaved ||= written.some(([at, type]) => at === rows[row].stream + project && type === row);
    if (isSaved && point === "saved") kill();
  };
  /** The same service, which kills the project as soon as it has its answer about the saved row. */
  const deadly = <
    I,
    S extends { readonly call: (input: never) => Effect.Effect<unknown, unknown> },
  >(
    given: Context.Context<never>,
    tag: Context.Key<I, S>,
  ) => {
    // SAFETY: the project has the hosts of these three programs, and a host without one fails here.
    const real = Context.getUnsafe(given, tag as never) as S;
    const call = (input: never) =>
      Effect.tap(real.call(input), () =>
        Effect.sync(() => {
          if (isSaved && point === "answered") kill();
        }),
      );
    return Context.add(given, tag, { ...real, call } as S);
  };
  await Effect.runPromise(
    Effect.gen(function* () {
      const again = yield* reopened(file, sender);
      const life = yield* again.open(sender, {
        services: (given) => deadly(deadly(deadly(given, Reserve), AssignTicket), RecordEvidence),
      });
      const { to, target } = yield* life.start(...start);
      step = (yield* stepOf(life.ledger, target, rows[row].slot)).name;
      put(file + ".started", Schema.encodeSync(Started)(target));
      yield* life.send(to, "input", input._tag, input.data);
      // Longer than any script here takes to end, so who is still here was never killed.
      yield* Effect.sleep("40 seconds");
    }).pipe(Effect.scoped, Effect.provide(Layer.merge(NodeServices.layer, Digest.layerWebCrypto))),
  );
}
