import { expect } from "@effect/vitest";
import { type Sender } from "@kalfa/identity";
import * as Identity from "@kalfa/identity/ledger";
import type { PauseRequest } from "@kalfa/kernel";
import { type Entry, Ledger, Position, Revision, type Transaction } from "@kalfa/ledger";
import { Process, Program } from "@kalfa/program";
import { ProcessLedger } from "@kalfa/program/ledger";
import {
  Exit,
  Scope,
  type Array,
  Context,
  Deferred,
  Effect,
  Option,
  Result,
  Schedule,
  Schema,
} from "effect";
import { TestClock } from "effect/testing";

import { job, line } from "./Confirmation.test-support.ts";
import { SendDoor, Tree } from "./index.ts";
import { delivery, started } from "./node.test-support.ts";
import { lab, nameOf } from "./Pause.test-support.ts";
import { memoryContent } from "./PostContent.ts";
import { projectPosts } from "./Posts.ts";
import { id, read, wrap } from "./Send.test-support.ts";
import { commands } from "./Send.ts";
import { stamped } from "./Writers.ts";

export const formats = ["text", "jsonl"] as const;
type Draw = Parameters<typeof lab>[0];
type To = PauseRequest["to"];
export type Chain = Array.NonEmptyReadonlyArray<Sender>;
/** What one action of the fixture must leave in the file, and the saved entry that settled it. */
export type Item = { text: string; position: number; at: number; accepted: number };

const jsonLine = Schema.fromJsonString(Schema.Record(Schema.String, Schema.Json));
/** Read either format back to the same rows, without the code that wrote it. */
export const rowsOf = ({ format, body }: { format: string; body: string }) =>
  body
    .split("\n")
    .slice(format === "text" ? 1 : 0, -1)
    .map((row) => {
      if (format === "jsonl") return Schema.decodeUnknownSync(jsonLine)(row);
      const [, occurrence, at, _tag, , text] =
        /^(\S+) · (\d+) · (\w+)( · .*?)?: (.*)$/u.exec(row) ?? [];
      return { occurrence, at: Number(at), _tag, text: JSON.parse('"' + text + '"') as string };
    });

/** The file must hold exactly these rows, in the order the entries were saved. */
export function check(
  files: readonly { format: string; body: string; through: string }[],
  items: readonly Item[],
) {
  const expected = items.toSorted((a, b) => a.position - b.position || a.accepted - b.accepted);
  for (const file of files) {
    const rows = rowsOf(file);
    expect(rows.map(({ text, at }) => ({ text, at }))).toEqual(
      expected.map(({ text, at }) => ({ text, at })),
    );
    expect(new Set(rows.map((row) => row.occurrence)).size).toBe(expected.length);
    const last = rows.at(-1);
    expect(file.through).toBe(last ? last.occurrence + " at " + last.at : "empty history");
  }
}

/** The same saved history as a reader saw it once `through` was written, and nothing after. */
export const until = (ledger: Ledger["Service"], cut: () => number, whole?: string) =>
  wrap(ledger, (tx) => {
    const through = cut();
    const seen = (row: Entry) => row.position <= through || row.stream === whole;
    // Positions grow with revisions, so the last row a reader saw is found by halving, with one row read at each step.
    const head = (name: string) => {
      let last: Entry | undefined;
      let low = 0;
      for (let high: number = tx.head(name).revision; low < high;) {
        const middle = Math.ceil((low + high) / 2);
        const [row] = tx.read(name, Revision.make(middle - 1), { limit: 1 }).entries;
        if (row && seen(row)) [last, low] = [row, middle];
        else high = middle - 1;
      }
      return last
        ? { revision: last.revision, position: last.position }
        : { revision: Revision.make(0), position: Position.make(0) };
    };
    const page: Transaction["read"] = (name, after, options) => {
      const found = tx.read(name, after, options);
      const next = Option.filter(found.next, (at) => at < head(name).revision);
      return { entries: found.entries.filter(seen), next };
    };
    return {
      ...tx,
      read: page,
      head,
      get: (name, key) => Option.filter(tx.get(name, key), (row) => row.position <= through),
    };
  });

const Answer = Schema.Struct({
  record: Schema.Struct({
    msg: Schema.Struct({ _tag: Schema.String, cmd: Schema.Struct({ id: Schema.String }) }),
  }),
});
/** The saved end of a step: of this delivery, or of any. */
export const answer = Effect.fnUntraced(function* (
  ledger: Ledger["Service"],
  job: Pick<To, "name" | "id">,
  type: "step_ok" | "step_err",
  delivery?: string,
) {
  const find = (rows: readonly Entry[]) =>
    rows.find(({ body }) => {
      if (!Schema.is(Answer)(body)) return false;
      const { _tag, cmd } = body.record.msg;
      return _tag === type && (delivery === undefined || cmd.id === delivery);
    });
  const rows = yield* Effect.repeat(
    Effect.andThen(Effect.yieldNow, read(ledger, "journal/" + job.name + "#" + job.id)),
    { until: (all) => !!find(all), times: 5000 },
  );
  return find(rows);
});

const Input = Schema.Struct({
  act: Schema.Literals(["ok", "fail", "die", "crash", "block", "finish"]),
  note: Schema.String,
});
export const secret = "body-sentinel";
const target = nameOf("worker");
/** A program that answers once, as the ticket programs do. It is told how its step ends. */
export const asker = nameOf("asker");
const Told = Schema.Struct({
  how: Schema.Literals(["answer", "denied", "invalid", "unavailable", "other"]),
  waited: Schema.optionalKey(Schema.Int),
});
const asks = Program.make("pack/look_up", {
  args: {},
  outputs: {},
  startup: { actions: [] },
  needs: [],
  inputs: { ask: Told.annotate({ actions: [] }) },
  events: { found: Schema.Struct({}).annotate({ final: true }) },
});
const askerProgram = Program.implement(asks, {
  inputs: {
    ask: ({ how, waited }) =>
      Effect.gen(function* () {
        if (how === "answer") return yield* Program.emit(asks, "found", {});
        if (how === "other") return yield* Effect.fail(secret);
        return yield* new Program.Refused({ reason: how, ...(waited ? { waited } : {}) });
      }),
  },
});

export const rig = Effect.fnUntraced(function* (
  draw: Draw,
  /** What the first registry writes through. */
  through = (ledger: Ledger["Service"]) => ledger,
) {
  let deaths = 0;
  let busy = yield* Deferred.make<void>();
  const worker = Program.supervise(
    Program.make("worker").pipe(
      Program.inputs(Input, function* ({ act }) {
        if (act === "fail") return yield* Effect.fail("typed refusal");
        if (act === "die" && deaths++ % 2 === 0) return yield* Effect.die("restart");
        if (act === "crash") return yield* Effect.die("crash");
        if (act === "finish") yield* Process.finish;
        if (act === "block") {
          yield* Deferred.succeed(busy, undefined);
          yield* Effect.never;
        }
      }),
    ),
    { restart: Schedule.recurs(1) },
  );
  const relay = Program.make("relay").pipe(
    Program.inputs(Schema.String, (note) => Process.send(target, { act: "ok", note })),
  );
  const lookUp = Result.getOrThrow(
    Program.bind({ declaration: asks, implementation: askerProgram }),
  );
  const programs = [worker, relay, lookUp];
  const f = yield* lab(draw, programs);
  yield* f.add("public", f.room, f.name, "own");
  yield* f.setup(f.room);
  for (const relation of ["reader", "writer", "user"]) yield* f.grant(f.room, relation);
  const first = yield* Scope.make();
  yield* Effect.addFinalizer(() => Scope.close(first, Exit.void));
  const { open } = yield* f.connect([f.guest], through(f.ledger));
  const registry = yield* Scope.provide(open, first);
  const host = yield* f.connect([f.host]);
  const content = memoryContent();
  const origin = { _tag: "project", project: f.project, root: f.root } as const;
  const home = { project: f.project, place: f.computer };

  const reader = Effect.fnUntraced(function* (chain: Chain = [f.guest], source = f.ledger) {
    const { runner } = yield* stamped(Context.make(Ledger, source), chain);
    const { sendDoor } = yield* f.bind(chain, source);
    // The real door replays every signed member and grant. Its answer for one saved prefix of both
    // cannot change, so each prefix is replayed once. The export's own check still replays them all.
    const answers = new Map<string, ReturnType<typeof sendDoor>>();
    const kept = SendDoor.of((tx) => {
      const key = [Identity.STREAM, Tree.stream].map((name) => tx.head(name).revision).join();
      const answer = answers.get(key) ?? sendDoor(tx);
      answers.set(key, answer);
      return answer;
    });
    const posts = projectPosts(runner, f.computer, origin, chain, content).client;
    const run = <A, E, R>(effect: Effect.Effect<A, E, R>) =>
      Effect.provideService(effect, SendDoor, kept);
    type Formats = readonly (typeof formats)[number][];
    // Each check of a grant replays signed history, so one opened room serves many files.
    const pins = new Map<string, Effect.Success<ReturnType<typeof posts.open>>>();
    const files = (path = f.path, includeMine = true, only: Formats = formats) =>
      Effect.gen(function* () {
        const pin = pins.get(path) ?? (yield* posts.open(path));
        pins.set(path, pin);
        return yield* Effect.forEach(only, (format) =>
          posts.exportRoom(pin, { format, includeMine }),
        );
      }).pipe(run);
    const prompt = commands(
      runner,
      home,
      chain,
      programs,
      id(),
      undefined,
      undefined,
      () => worker,
    );
    /** What `ps` answers this reader. */
    const jobs = Effect.gen(function* () {
      return (yield* prompt.inspect({ read: yield* posts.open(f.path) })).jobs;
    }).pipe(run);
    /** What this reader's send results say. */
    const results = Effect.map(run(prompt.find()), (rows) =>
      rows.flatMap(({ outcome }) => outcome?._tag ?? []),
    );
    /** What this reader is told of their own inputs. */
    const notices = Effect.gen(function* () {
      const all = yield* prompt.notices(yield* posts.open(f.path));
      return all.map(({ text }) => text).filter((text) => text.startsWith("Your input"));
    }).pipe(run);
    /** Every notice this reader gets, in full. */
    const told = Effect.gen(function* () {
      return yield* prompt.notices(yield* posts.open(f.path));
    }).pipe(run);
    return { posts, run, files, jobs, results, notices, told };
  });
  /** A send as another issuer. It can repeat a label that the main prompt already used. */
  const sender = Effect.fnUntraced(function* (chain: Chain, issuer = id()) {
    const { runner } = yield* f.connect(chain);
    const { sendDoor } = yield* f.bind(chain);
    const p = commands(runner, home, chain, programs, issuer);
    return {
      issuer,
      send: Effect.fnUntraced(function* (
        to: To,
        key: string,
        act = "ok",
        input: Schema.Json = { act, note: secret },
      ) {
        const answer = yield* p
          .submit(to, delivery(key), input)
          .pipe(Effect.provideService(SendDoor, sendDoor));
        if (answer._tag !== "accepted") return yield* Effect.die(key + " was " + answer._tag);
        return answer;
      }),
    };
  });
  type Accepted = { entry: string; position: number };
  const place = (text: string, accepted: Accepted, row: Entry | undefined): Item => {
    if (!row) throw new Error("the fixture did not save " + text);
    return { text, position: row.position, at: row.arrivedAt, accepted: accepted.position };
  };
  /** Wait for the saved answer to this delivery and take the row's own position and time. */
  const settled = Effect.fnUntraced(function* (
    to: To,
    key: string,
    accepted: Accepted,
    type: "step_ok" | "step_err" = "step_ok",
  ) {
    const row = yield* answer(f.ledger, to, type, accepted.entry);
    const words = type === "step_ok" ? " was answered." : " was refused.";
    return place("Your input " + key + words, accepted, row);
  });
  // A new request for each start. The same one would answer with the job it started before.
  const begin = Effect.fnUntraced(function* (
    room = f.room,
    name = target,
    role: "flow" | "root" = "flow",
  ) {
    const program = name === target ? worker : name === asker ? lookUp : relay;
    const caller = { name: "root", pid: Process.Pid.make("root") };
    const { id: job } = started(
      yield* registry.start({ program, name, room, role }, { id: id(), caller, root: f.root }),
    );
    return { name, id: job, room, computer: f.computer };
  });
  const end = Effect.fnUntraced(function* (to: To, how: "stop" | "kill" | "normal") {
    if (how !== "normal") {
      const ask = job(to, how, id());
      expect((yield* host.submit(line(ask), "prompt", ask))._tag).toBe("ending");
    }
    // The shutdown timer can start after the control returns.
    yield* Effect.repeat(
      Effect.andThen(TestClock.adjust("1 second"), read(f.ledger, "processes/" + to.name)),
      { until: (rows) => rows.at(-1)?.type === "released", times: 500 },
    );
    return (yield* read(f.ledger, "processes/" + to.name)).findLast((row) => row.type === "exited");
  });
  return {
    ...f,
    operator: host,
    /** The host goes away and comes back on the same saved history. */
    reopen: Effect.andThen(Scope.close(first, Exit.void), f.open),
    reader,
    sender,
    settled,
    /** The events of a look-up job, as every member of its room reads them. */
    published: (to: To) =>
      f.ledger
        .transaction((tx) => ({
          view: ProcessLedger.publications(tx, {
            name: to.name,
            id: to.id!,
            owner: f.root,
            program: lookUp,
            // The rig starts jobs without a version.
            version: undefined as never,
          }),
        }))
        .pipe(
          Effect.flatMap(({ view }) => view),
          Effect.map(
            Option.map(({ events, outputs }) => ({ events: events.map((e) => e.event), outputs })),
          ),
        ),
    place,
    begin,
    end,
    /** A new job blocks on its own signal. */
    fresh: Effect.gen(function* () {
      busy = yield* Deferred.make<void>();
    }),
    blocked: Effect.suspend(() => Deferred.await(busy)),
  };
});
