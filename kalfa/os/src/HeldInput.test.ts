import { expect, it } from "@effect/vitest";
import { Ledger, type Transaction } from "@kalfa/ledger";
import { InboxLedger, ProcessLedger } from "@kalfa/program/ledger";
import { Arbitrary, Context, Effect, Result, Schema } from "effect";
import { TestClock } from "effect/testing";

import { picture, requests } from "./Follow.test-support.ts";
import { Script, SendDoor } from "./index.ts";
import { delivery } from "./node.test-support.ts";
import { memoryContent } from "./PostContent.ts";
import { history } from "./Posts.test-support.ts";
import { projectPosts } from "./Posts.ts";
import { lab, line } from "./PromptBinding.test-support.ts";
import { read, wrap } from "./Send.test-support.ts";
import { commands, digest } from "./Send.ts";
import { depth, draws } from "./Tree.test-support.ts";
import { stamped } from "./Writers.ts";

const By = Schema.Literals(["guest", "owner"]);
const Senders = Schema.Array(By).check(Schema.isMinLength(1), Schema.isMaxLength(3));
const Restart = Schema.Literals(["never", "while it waits", "afterwards"]);
type Draw = {
  readonly id: number;
  readonly word: number;
  readonly order: boolean;
  readonly senders: typeof Senders.Type;
  readonly restart: typeof Restart.Type;
  /** Another folder takes the path of the job's program before anyone looks. */
  readonly moved?: boolean;
  /** A second job holds an input beside it, and one more input comes once nothing is held. */
  readonly beside?: boolean;
};
const Row = Schema.fromJsonString(
  Schema.Struct({ _tag: Schema.String, text: Schema.String, author: Schema.String }),
);
/** The inputs a job holds in its last saved wait. */
const Wait = Schema.Struct({
  record: Schema.Struct({
    state: Schema.Struct({
      states: Schema.Struct({
        "binding-wait": Schema.Struct({
          waiting: Schema.Boolean,
          held: Schema.Array(Schema.Unknown),
        }),
      }),
    }),
  }),
});
const waits = Schema.is(Wait);
/** A script's turn that sends one input on. */
const Sent = Schema.Struct({
  record: Schema.Struct({
    msg: Schema.Struct({
      cmd: Schema.Struct({ id: Schema.String }),
      value: Schema.Struct({
        writes: Schema.Struct({
          script: Schema.Struct({
            choice: Schema.Struct({
              trigger: Schema.Struct({ _tag: Schema.Literal("input"), turn: Schema.String }),
            }),
          }),
        }),
      }),
    }),
  }),
});
const sent = Schema.is(Sent);
const log = ({ name, id }: { readonly name: string; readonly id: string }) =>
  "journal/" + name + "#" + id;
/** Let the job's own work go on, without moving its clock. */
const pause = Effect.promise(() => new Promise<void>((done) => setTimeout(done, 5)));

/**
 * One job, started at the prompt with a service, gets the drawn inputs: while the service is `away`, which then comes
 * back, or while it is there. Answers how to look at the job as the guest who started it.
 */
const world = Effect.fnUntraced(function* (
  { senders, restart, moved = false, beside = false, ...draw }: Draw,
  away: boolean,
) {
  const f = yield* lab(draw);
  const until = <A, E, R>(
    check: Effect.Effect<A, E, R>,
    done: (a: A) => boolean,
    between: Effect.Effect<void> = pause,
  ) =>
    Effect.gen(function* () {
      for (let tries = 0; tries < 2000; tries++) {
        const value = yield* check;
        if (done(value)) return value;
        yield* between;
      }
      return yield* Effect.die(new Error("the job did not move"));
    });
  const svc = yield* f.serve("svc");
  const prompt = yield* f.prompt({ chosen: svc });
  expect(yield* prompt.line(line(f.role, "chosen"))).toMatchObject({ _tag: "accepted" });
  const to = yield* f.job(1);
  const step = Script.childName(to.id, 0);
  const ready = (job: typeof to) =>
    until(read(f.ledger, ProcessLedger.streamOf(Script.childName(job.id, 0))), (rows) =>
      rows.some((row) => row.type === "started"),
    );
  yield* ready(to);
  let other: typeof to | undefined;
  if (beside) {
    const text = line(f.role, "chosen").replace(/job$/u, "other");
    expect(yield* prompt.line(text)).toMatchObject({ _tag: "accepted" });
    other = yield* f.job(2);
    yield* ready(other);
  }
  const raw = Context.make(Ledger, f.ledger);
  const { runner } = yield* stamped(raw, [f.guest]);
  const second = yield* stamped(raw, [f.second]);
  const { sendDoor } = yield* f.bind([f.second], f.ledger);
  const place = { project: f.project, place: f.computer };
  const go = { _tag: "go", data: {} };
  const submit = (by: typeof By.Type, key: string, job = to) =>
    by === "guest"
      ? f.run(f.p.submit(job, delivery(key), go))
      : commands(second.runner, place, [f.second], f.rooms.programs, f.root, undefined, f.rooms)
          .submit(job, delivery(key), go)
          .pipe(Effect.provideService(SendDoor, sendDoor));
  const origin = { _tag: "project", project: f.project, root: f.root } as const;
  const content = memoryContent();
  const { open, next: after } = requests(to);
  const inspectOn = (p: Pick<typeof f.p, "inspect">) =>
    Effect.gen(function* () {
      return yield* p.inspect({ read: yield* client().posts.open("/public") });
    }).pipe(f.run);
  const inspect = Effect.suspend(() => inspectOn(f.p));
  const client = () => ({
    posts: projectPosts(runner, f.computer, origin, [f.guest], content, {}, f.rooms).client,
  });
  const file = Effect.gen(function* () {
    const { posts } = client();
    const choice = { format: "jsonl", includeMine: false } as const;
    return yield* posts.exportRoom(yield* posts.open("/public"), choice);
  }).pipe(f.run);

  const opened = picture(yield* f.run(f.p.follow(open)));
  const nextOn = (p: Pick<typeof f.p, "follow">) => f.run(p.follow(after(opened.through)));
  const next = Effect.suspend(() => nextOn(f.p));
  const taken = (count: number, between = pause, job = to) =>
    until(
      read(f.ledger, InboxLedger.streamOf(Script.childName(job.id, 0))),
      (rows) => rows.filter((row) => row.type === "addressed").length >= count,
      between,
    );
  const holds = (job: typeof to, count: number) =>
    until(read(f.ledger, log(job)), (rows) => {
      const last = rows.map((row) => row.body).findLast(waits)?.record.state.states["binding-wait"];
      return !!last?.waiting && last.held.length >= count;
    });
  if (away) yield* f.stop(svc.to.name);
  for (const [i, by] of senders.entries()) {
    yield* submit(by, "input" + i);
    yield* away ? holds(to, i + 1) : taken(i + 1);
  }
  if (other) {
    yield* submit("guest", "other0", other);
    if (away) yield* holds(other, 1);
  }
  if (restart === "while it waits") yield* f.reopen();
  const serving = away ? yield* f.serve("svc") : svc;
  const later = Effect.andThen(TestClock.adjust("1 second"), pause);
  yield* taken(senders.length, later);
  if (other) {
    yield* taken(1, later, other);
    yield* submit("guest", "late");
    yield* taken(senders.length + 1, later);
  }
  if (restart === "afterwards") yield* f.reopen();
  if (moved) {
    const tree = yield* f.browser([f.guest]);
    const folder = (yield* tree.open("/packs/sample")).read.room;
    const parent = (yield* tree.open("/packs")).read.room;
    yield* f.edit({ _tag: "renamed", parent, room: folder, name: "old" });
    yield* f.add(parent, "sample2", "sample", "own");
    yield* f.setup("sample2");
  }
  // Every reader looks once both runners are done, so no write comes between two looks.
  let last = -1;
  yield* until(
    Effect.map(history(f.ledger), (rows) => rows.length),
    (now) => now === last || ((last = now), false),
    Effect.promise(() => new Promise<void>((done) => setTimeout(done, 200))),
  );
  const entries = (yield* read(f.ledger, InboxLedger.streamOf(to.name)))
    .filter((row) => JSON.stringify(row.body).includes('"go"'))
    .map((row) => row.id);
  /** The turns that sent an input on, by the input each names. */
  const turns = Effect.fnUntraced(function* (job: typeof to) {
    const rows = (yield* read(f.ledger, log(job))).map((row) => row.body).filter(sent);
    return new Map(
      rows.map(({ record: { msg } }) => [msg.value.writes.script.choice.trigger.turn, msg.cmd.id]),
    );
  });
  /** The same readers over a ledger whose rows they find changed. */
  const over = (change: (tx: Transaction) => Transaction) => {
    const p = commands(
      wrap(runner, change),
      place,
      [f.guest],
      f.rooms.programs,
      f.root,
      undefined,
      f.rooms,
    );
    return { inspect: inspectOn(p), next: nextOn(p) };
  };
  return { to, other, svc: serving.to, entries, turns, next, inspect, over, file };
});

/** What each reader says of the job, without the ids and times that differ between two jobs. */
const told = Effect.fnUntraced(function* (w: Effect.Success<ReturnType<typeof world>>) {
  const { to } = w;
  const { jobs, team } = yield* w.inspect;
  const { steps, changes } = picture(yield* w.next);
  const names = new Map<string | undefined, string>(steps.map(({ id, name }) => [id, name]));
  const inputs = yield* Effect.forEach(w.entries, (entry) => digest(["input", to.id, entry]));
  const routes = changes.flatMap((change) => (change._tag === "route" ? [change] : []));
  for (const { source, destination, branch, reason } of routes)
    expect([names.get(source), names.get(destination), branch, reason]).toEqual([
      "job",
      "p",
      "input",
      "input",
    ]);
  const stages = ["chosen", "accepted", "taken"];
  return {
    steps: steps.map(({ name, worked, activity, outputs }) => ({
      name,
      worked,
      activity,
      outputs,
    })),
    changes: changes.map(({ _tag }) => _tag).sort(),
    routes: routes
      .map(({ cause, stage }) => ({ input: inputs.indexOf(cause), stage }))
      .sort((a, b) => a.input - b.input || stages.indexOf(a.stage) - stages.indexOf(b.stage)),
    jobs: jobs
      .filter(({ id }) => id === to.id)
      .map(({ name, state, next, pending, children, waits }) => ({
        name,
        state,
        next,
        pending,
        waits,
        children: children.map((c) => [c.name, c.state]),
      })),
    sent: team.flatMap(({ operation, job, work }) =>
      operation === "go" && job === to.id ? [work._tag] : [],
    ),
    file: (yield* w.file).body
      .split("\n")
      .slice(0, -1)
      .map((row) => Schema.decodeUnknownSync(Row)(row)),
  };
});

// Q1. Plants: expect the current turn for every input a script sends on (what main did); or let the timer's turn stand for the held input.
it.effect.prop(
  "Q1 property: a job that held inputs while its service was away reads in a follow, in My requests and in an export as one whose service never left, for one sender or two, also after a restart",
  {
    ...draws,
    senders: Arbitrary.schema(Senders),
    restart: Arbitrary.schema(Restart),
    moved: Arbitrary.schema(Schema.Boolean),
  },
  (draw) =>
    Effect.gen(function* () {
      const [there, held] = yield* Effect.forEach([false, true], (away) =>
        Effect.scoped(Effect.flatMap(world(draw, away), told)),
      );
      expect(held).toEqual(there);
      const { senders } = draw;
      expect(held!.steps).toMatchObject([
        { name: "job", worked: true, activity: "idle" },
        { name: "p", worked: true, activity: "idle" },
      ]);
      // Each input has its own way to the step, in the order they were sent.
      expect(held!.routes).toEqual(
        senders.flatMap((_, i) =>
          ["chosen", "accepted", "taken"].map((stage) => ({ input: i, stage })),
        ),
      );
      expect(held!.jobs).toMatchObject([
        { name: "job", state: "idle", next: "send input", pending: 0 },
      ]);
      expect(held!.sent).toEqual(senders.flatMap((by) => (by === "guest" ? ["taken"] : [])));
      expect(held!.file).toHaveLength(2);
    }),
  { ...depth, timeout: 240_000 },
);

/** The ledger with one job's own history damaged: a row of it says something else, or is gone. */
const damaged =
  (stream: string, how: "changed" | "gone") =>
  (tx: Transaction): Transaction => ({
    ...tx,
    read: (name, after, options) => {
      const page = tx.read(name, after, options);
      if (name !== stream) return page;
      return {
        ...page,
        entries: page.entries.flatMap((row) =>
          row.revision !== 2 ? [row] : how === "gone" ? [] : [{ ...row, body: {} }],
        ),
      };
    },
  });

// Q2. Plants: let one job that cannot be read fail the whole list (what main did); or drop the reader's own lines with it.
it.effect.prop(
  "Q2 property: a job whose own history cannot be read leaves My requests with every other job and every line the reader sent, and is not described itself",
  {
    ...draws,
    how: Arbitrary.schema(Schema.Literals(["changed", "gone"])),
    which: Arbitrary.schema(Schema.Literals(["job", "svc"])),
  },
  ({ how, which, ...draw }) =>
    Effect.gen(function* () {
      const w = yield* world({ ...draw, senders: ["guest"], restart: "never" }, false);
      const whole = yield* w.inspect;
      const [bad, good] = which === "job" ? [w.to, w.svc] : [w.svc, w.to];
      expect(whole.jobs.map(({ id }) => id).sort()).toEqual([bad.id, good.id].sort());
      const some = yield* w.over(damaged(log(bad), how)).inspect;
      expect(some.jobs).toEqual(whole.jobs.filter(({ id }) => id === good.id));
      const lines = (all: typeof whole.team) => all.map(({ send, receipt }) => ({ send, receipt }));
      expect(whole.team.length).toBeGreaterThan(1);
      expect(lines(some.team)).toEqual(lines(whole.team));
    }).pipe(Effect.scoped),
  { ...depth, timeout: 240_000 },
);

/** The job's journal, as if its saved routes for these inputs named another turn or input. */
const rerouted =
  (stream: string, changes: Readonly<Record<string, object>>) =>
  (tx: Transaction): Transaction => ({
    ...tx,
    read: (name, after, options) => {
      const page = tx.read(name, after, options);
      if (name !== stream) return page;
      const entries = page.entries.map((row) => ({
        ...row,
        body: JSON.parse(JSON.stringify(row.body), (key, value) =>
          key === "trigger" && value._tag === "input" && Object.hasOwn(changes, value.turn)
            ? { ...value, ...changes[value.turn] }
            : value,
        ) as Schema.Json,
      }));
      return { ...page, entries };
    },
  });

// Q3. Plants: accept any turn for an input; look for it but not that it was sent on before; or accept one the job took later.
it.effect.prop(
  "Q3 property: a saved route that names an input the job never took, another job's input or timer, its own timer, another name, an input already sent on or one it took later is not read, also after a restart, and My requests keeps the other jobs",
  { ...draws, by: Arbitrary.schema(By), restart: Arbitrary.schema(Restart) },
  ({ by, restart, ...draw }) =>
    Effect.gen(function* () {
      const w = yield* world({ ...draw, senders: [by, "guest"], restart, beside: true }, true);
      const own = (yield* w.turns(w.to)).get("input0")!;
      const theirs = (yield* w.turns(w.other!)).get("other0")!;
      expect([own, theirs]).toEqual([
        expect.stringMatching(/^timer:/u),
        expect.stringMatching(/^timer:/u),
      ]);
      expect(theirs).not.toBe(own);
      const whole = yield* w.inspect;
      const same = w.over(rerouted(log(w.to), { input0: { turn: "input0" } }));
      expect(yield* same.inspect).toEqual(whole);
      const cases = {
        "never taken": { input0: { turn: "nothing" } },
        "another job's input": { input0: { turn: "other0" } },
        "another job's timer": { input0: { turn: theirs } },
        "its own timer": { input0: { turn: own } },
        "another name": { input0: { input: "other" } },
        "sent on twice": { input1: { turn: "input0" } },
        "taken later": { input0: { turn: "late" }, late: { turn: "input0" } },
      };
      const read: string[] = [];
      for (const [name, changes] of Object.entries(cases)) {
        const { inspect, next } = w.over(rerouted(log(w.to), changes));
        const reply = yield* Effect.result(next);
        if (Result.isSuccess(reply) || reply.failure.reason !== "unavailable") read.push(name);
        const { jobs, team } = yield* inspect;
        expect(jobs, name).toEqual(whole.jobs.filter(({ id }) => id !== w.to.id));
        expect(team, name).toHaveLength(whole.team.length);
      }
      expect(read).toEqual([]);
      expect(picture(yield* w.next).steps).toHaveLength(2);
    }).pipe(Effect.scoped),
  { ...depth, timeout: 240_000 },
);
