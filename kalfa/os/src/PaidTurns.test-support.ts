import { expect } from "@effect/vitest";
import { Change, type Sender, Signed } from "@kalfa/identity";
import { EntryId, Ledger } from "@kalfa/ledger";
import { Process } from "@kalfa/program";
import { type Array, Effect, Result, Schema } from "effect";

import { PaidTurns, type TurnHosts } from "./index.ts";
import type { Binding } from "./PaidTurns.ts";
import { lab as paused, nameOf } from "./Pause.test-support.ts";
import { id, read, wrap } from "./Send.test-support.ts";
import { draws } from "./Tree.test-support.ts";

export { draws };
const version = "a".repeat(64);
/** How many turns with no cost in dollars a job may run before its person has to look. */
export const TEN = 10;
export const uuid = () => crypto.randomUUID();
export const ids = (reference: string = uuid(), attempt: string = uuid()) => ({
  reference,
  turn: "turn:" + reference,
  attempt,
});
export type Ids = ReturnType<typeof ids>;
/** The facts a yes sends back. */
export type Shown = Pick<
  NonNullable<Effect.Success<ReturnType<ReturnType<typeof PaidTurns.make>["facts"]>>>,
  "mixed" | "missing" | "unpriced"
>;

/** Two jobs, a step each, and a script the first job calls with a step of its own. With `own`, the project was opened with
 * one command key: the one of its first member. */
export const lab = Effect.fnUntraced(function* (draw: Parameters<typeof paused>[0], own = false) {
  const f = yield* paused(draw);
  yield* f.add("public", f.room, f.name, "own");
  yield* f.setup(f.room);
  f.book.set({ project: "allow" });
  for (const who of [f.them, f.me])
    for (const relation of ["reader", "user"]) yield* f.grant(f.room, relation, who);
  const agent = yield* f.summon;
  const lose = (owner: Extract<Sender, { _tag: "command" }>) =>
    Signed.make(Change.Revoked.make({ project: f.project, key: owner.key }), f.other).pipe(
      Effect.flatMap((change) => f.members.submit(change)),
    );
  yield* f.grant(f.room, "agentUser", "agent:" + encodeURIComponent(agent.id));
  const start = Effect.fnUntraced(function* (
    name: string,
    parent?: { readonly name: string; readonly id: typeof Process.Id.Type },
  ) {
    const process = nameOf(name);
    const key = id();
    const pid = Process.Pid.make(uuid());
    const life = {
      id: key,
      process,
      place: f.computer,
      journal: name + "#" + key,
      program: "work",
      parent: { process: parent?.name ?? "root", pid: "root", id: parent?.id ?? f.root },
    };
    const fact = (body: Schema.Json & { _tag: string }) =>
      f.runner.append("processes/" + name, EntryId.make(uuid()), { type: body._tag, body });
    yield* fact({
      ...life,
      _tag: "starting",
      room: f.room,
      version,
      shutdown: 1,
      request: JSON.stringify([parent?.id ?? JSON.stringify(["root", f.root]), key]),
    });
    yield* fact({ ...life, _tag: "started", pid });
    return {
      name: process,
      id: key,
      close: fact({ _tag: "closing", process: name, id: key }),
      release: fact({ _tag: "released", process: name, id: key }),
      fall: Effect.andThen(
        fact({ _tag: "exited", pid, down: true, reason: { _tag: "defect", class: "Stop" } }),
        fact({ _tag: "ended", pid }),
      ),
    };
  });
  type Life = Effect.Success<ReturnType<typeof start>>;
  const job = yield* start("job");
  const step = yield* start("step", job);
  const called = yield* start("called", job);
  const inner = yield* start("inner", called);
  const next = yield* start("next");
  const last = yield* start("last", next);
  /** What the app would read. The tests move it by hand. */
  const work = {
    holder: job.id as typeof Process.Id.Type | null,
    version: 1,
    about: "brief 1",
    budget: 20 as number | undefined,
    fail: undefined as unknown,
  };
  const hosts: TurnHosts = {
    current: (_tx, asked) =>
      work.fail
        ? Result.fail(work.fail)
        : Result.succeed({
            // A second kind of work is free to whoever asks, so a job can ask for two at once.
            reservation:
              asked.work === "work"
                ? work.holder && { holder: work.holder, version: work.version }
                : { holder: asked.job, version: 1 },
            about: work.about,
            same: asked.about === work.about,
          }),
    budget: () => Result.succeed(work.budget),
  };
  const scope = { project: f.project, computer: f.computer, root: f.root };
  const turns = PaidTurns.make({ ...scope, ...(own ? { own: f.host.key } : {}) }, hosts);
  const on = <A, E, R>(run: Effect.Effect<A, E, R>) => Effect.provideService(run, Ledger, f.runner);
  const pausing = (action: "pause" | "resume") =>
    Effect.suspend(() =>
      f.control({ name: job.name, id: job.id, room: f.room, computer: f.computer }, action),
    ).pipe(Effect.tap((answer) => Effect.sync(() => expect(answer._tag).toBe("accepted"))));
  let serial = 0;
  const binding = (
    at: Pick<Life, "name" | "id"> = step,
    senders: Array.NonEmptyReadonlyArray<Sender> = [f.guest],
  ): Binding => ({
    project: f.project,
    computer: f.computer,
    room: f.room,
    senders,
    name: at.name,
    id: at.id,
    program: "work",
    version,
    request: EntryId.make("send-" + ++serial),
  });
  const request = (reference: string) => ({
    reference,
    agent,
    work: "work",
    reservation: 1,
    about: "brief 1",
  });
  const ask = Effect.fnUntraced(function* (
    more: Partial<ReturnType<typeof request>> = {},
    from = binding(),
  ) {
    const mine = ids();
    yield* on(turns.ask(from, { ...request(mine.reference), ...more }));
    return mine;
  });
  /** The payer's own computer. */
  const admit = (input: unknown, owner: Sender = f.guest) => on(turns.admit(owner, input));
  const record = (input: unknown, owner: Sender = f.guest) => on(turns.record(owner, input));
  const cost = (
    of: Ids,
    amount: number | null,
    count = 0,
    currency = "USD",
    seen?: object,
    owner?: Sender,
  ) =>
    record(
      {
        _tag: "cost",
        ...of,
        count,
        cost: amount === null ? null : { amount, currency },
        ...(seen ? { seen } : {}),
      },
      owner,
    );
  const end = (of: Ids, _tag = "ended", owner?: Sender) =>
    record({ _tag, ...of, ...(_tag === "ended" ? { reason: "end_turn" } : {}) }, owner);
  /** One turn from the request to its cost. */
  const run = Effect.fnUntraced(function* (
    amount: number | null,
    currency?: string,
    more?: Parameters<typeof ask>[0],
    from?: Binding,
  ) {
    const mine = yield* ask(more, from);
    const answer = yield* admit(mine);
    if (answer._tag !== "yes") return yield* Effect.die(answer);
    yield* end(mine);
    yield* cost(mine, amount, 0, currency);
    return mine;
  });
  const rows = read(f.runner, "os/turns");
  const amounts = read(f.runner, "os/budgets");
  const status = (reference: string, by = binding()) => on(turns.status(by, reference));
  /** What these people are told of one job's budget. */
  const told = (of = job.id, senders: Binding["senders"] = [f.guest]) =>
    on(turns.facts(senders, of));
  /** The same, of a job that asked for a turn in a room its reader may read. */
  const facts = (of = job.id) =>
    Effect.flatMap(told(of), (known) =>
      known ? Effect.succeed(known) : Effect.die("no facts of " + of),
    );
  /** `shown` is what the person was shown: by default all there is now. */
  const raise = Effect.fnUntraced(function* (
    amount: number,
    from: EntryId,
    by = binding(),
    to = job.id,
    shown?: Shown,
  ) {
    const { mixed, missing, unpriced } = shown ?? (yield* facts(to));
    const sent = { mixed: mixed.at, missing, unpriced: unpriced.at };
    return yield* on(turns.raise(by, { job: to, from, amount, ...sent }));
  });
  /** The same project, where the start file started this job, so nobody stands behind it. */
  const filed = (name: string) => {
    const identity = { _tag: "project", project: f.project, program: "root" };
    return wrap(f.runner, (tx) => ({
      ...tx,
      read: (stream, ...rest) => {
        const page = tx.read(stream, ...rest);
        if (stream !== "processes/" + name) return page;
        const entries = page.entries.map((row) => ({
          ...row,
          metadata: { ...row.metadata, identity },
        }));
        return { ...page, entries };
      },
    }));
  };
  const shown = (of = job.id) => f.ledger.transaction((tx) => PaidTurns.outside(of, tx));
  return {
    ...f,
    agent,
    lose,
    begin: start,
    pause: pausing("pause"),
    resume: pausing("resume"),
    job,
    step,
    called,
    inner,
    next,
    last,
    work,
    hosts,
    turns,
    on,
    binding,
    request,
    ask,
    admit,
    record,
    cost,
    end,
    run,
    rows,
    amounts,
    status,
    told,
    facts,
    raise,
    filed,
    shown,
  };
});
export type Lab = Effect.Success<ReturnType<typeof lab>>;
