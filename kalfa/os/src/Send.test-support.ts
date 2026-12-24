import { type Sender } from "@kalfa/identity";
import { type Entry, EntryId, Ledger, Revision, type Transaction } from "@kalfa/ledger";
import * as Permissions from "@kalfa/permissions/ledger";
import { Process, Program } from "@kalfa/program";
import type { ProcessLedger } from "@kalfa/program/ledger";
import { type Array, Context, Effect, Option, Result, Schema, Stream } from "effect";

import { SendDoor, Tree } from "./index.ts";
import { delivery } from "./node.test-support.ts";
import { memoryContent } from "./PostContent.ts";
import { projectPosts } from "./Posts.ts";
import { commands } from "./Send.ts";
import { fixture } from "./Tree.test-support.ts";
import { stamped } from "./Writers.ts";

export const id = () => Process.Id.make(crypto.randomUUID());
const text = Program.make("text").pipe(Program.inputs(Schema.Json, () => Effect.void));
export const read = (ledger: Ledger["Service"], stream = "os/sends") =>
  Stream.runCollect(ledger.read(stream, Revision.make(0)));
export const wrap = (ledger: Ledger["Service"], change: (tx: Transaction) => Transaction) =>
  Ledger.of({
    ...ledger,
    transaction: (step) => ledger.transaction((tx) => step(change(tx))),
  });
/**
 * Counts the rows each transaction takes from the Ledger, and how often it asks how far a stream goes. `steps` holds how often each transaction
 * read each stream, one map for each. It hands on all the Ledger gives.
 */
export const counted = (ledger: Ledger["Service"]) => {
  const steps: Map<string, number>[] = [];
  const cost = { rows: 0, heads: 0, reads: new Map<string, number>(), steps };
  return {
    cost,
    ledger: Ledger.of({
      ...ledger,
      transaction: (step) =>
        ledger.transaction((tx, ...rest) => {
          const reads = new Map<string, number>();
          steps.push(reads);
          return step(
            {
              ...tx,
              read: (...args) => {
                const page = tx.read(...args);
                for (const all of [cost.reads, reads])
                  all.set(args[0], (all.get(args[0]) ?? 0) + 1);
                cost.rows += page.entries.length;
                return page;
              },
              get: (...args) => {
                const row = tx.get(...args);
                cost.rows += Option.isSome(row) ? 1 : 0;
                return row;
              },
              head: (stream) => {
                cost.heads++;
                return tx.head(stream);
              },
            },
            ...rest,
          );
        }),
    }),
  };
};

/** How often each of these transactions read the tree and the grants. */
export const accessReads = ({ steps }: Pick<ReturnType<typeof counted>["cost"], "steps">) =>
  steps.map((reads) => [Tree.stream, Permissions.STREAM].map((at) => reads.get(at) ?? 0));
/** Whoever asks for the work of a start file's program: the project itself, and no person. */
export const byFile = (project: string): Program.Metadata => ({
  identity: { _tag: "project", project, program: "root" },
  writer: { _tag: "runner" },
});
const TimerStep = Schema.Struct({
  _tag: Schema.Literal("step"),
  id: Schema.String.check(Schema.isStartingWith("timer:")),
  states: Schema.JsonObject,
  source: Schema.Json,
});
/**
 * A saved row in which the steps that a process's timers woke name another asker: `nobody`, as an older build saved them, or somebody whom no
 * program of this test's host can ask as. `asker` keeps the saved one where it answers undefined.
 */
export const reasked = (
  row: Entry,
  asker: (step: typeof TimerStep.Type) => Program.Metadata | "nobody" | undefined,
): Entry => ({
  ...row,
  body: JSON.parse(JSON.stringify(row.body), (_key, value) => {
    const other = Schema.is(TimerStep)(value) ? asker(value) : undefined;
    if (other === undefined) return value;
    const { source: _source, ...rest } = value;
    return other === "nobody" ? rest : { ...rest, source: other };
  }),
});

export const lab = Effect.fnUntraced(function* (
  draw: { id: number; word: number; order: boolean },
  programs: readonly Program.Any[] = [text],
  mayStop?: ProcessLedger.MayStop,
  hosted = false,
) {
  const f = yield* fixture(draw, programs, mayStop, undefined, hosted);
  const { project, computer: place, ledger, guest, bind } = f;
  const root = id();
  const content = memoryContent();
  const name = Process.Name.make("t" + draw.id);
  const local = delivery("send" + draw.word);
  const install = Effect.fnUntraced(function* (
    senders: Array.NonEmptyReadonlyArray<Sender> = [guest],
    source = ledger,
    home = place,
    scope = project,
    standIn = false,
    pageRows?: number,
  ) {
    const { runner, client } = yield* stamped(Context.make(Ledger, source), senders);
    const check = standIn
      ? SendDoor.of(() => {
          return Result.succeed({
            project: scope,
            computer: home,
            senders,
            gate: { check: () => Result.void },
          });
        })
      : (yield* bind(senders, source, scope, home)).sendDoor;
    const p = commands(
      runner,
      { project: scope, place: home },
      senders,
      programs,
      root,
      undefined,
      undefined,
      undefined,
      (options) =>
        projectPosts(
          runner,
          home,
          { _tag: "project", project: scope, root },
          senders,
          content,
          options,
          undefined,
          undefined,
          pageRows,
        ).client,
    );
    const run = <A, E, R>(effect: Effect.Effect<A, E, SendDoor | R>) =>
      Effect.provideService(effect, SendDoor, check);
    return { p, run, runner, client, check };
  });
  const built = yield* install();
  const fact = (body: Schema.Json & { readonly _tag: string }) =>
    built.runner.append("processes/" + name, EntryId.make(crypto.randomUUID()), {
      type: body._tag,
      body,
    });
  const start = Effect.fnUntraced(function* (room = "public", program = "text", version?: string) {
    const registration = id();
    const pid = Process.Pid.make(crypto.randomUUID());
    const life = {
      id: registration,
      process: name,
      journal: name + "#" + registration,
      program,
      place,
    };
    yield* fact({
      ...life,
      ...(version === undefined ? {} : { version }),
      _tag: "starting",
      room,
      shutdown: 5,
      request: JSON.stringify(["app", registration]),
    });
    yield* fact({ ...life, _tag: "started", pid });
    return { to: { name, room, id: registration, computer: place }, pid };
  });
  return {
    ...f,
    ...built,
    postContent: content,
    programs,
    root,
    install,
    name,
    local,
    fact,
    start,
    inbox: "inbox/" + name,
  };
});
