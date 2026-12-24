import { expect, it } from "@effect/vitest";
import { type Entry, EntryId, Ledger, Position, Revision, type Transaction } from "@kalfa/ledger";
import * as Permissions from "@kalfa/permissions/ledger";
import { Process, Program } from "@kalfa/program";
import { ProcessLedger } from "@kalfa/program/ledger";
import { Context, Deferred, Effect, Option, Result, Schedule, Schema } from "effect";

import { setup as mentions } from "./Mentions.test-support.ts";
import { delivery } from "./node.test-support.ts";
import { version } from "./Pack.test-support.ts";
import { nameOf } from "./Pause.test-support.ts";
import { memoryContent } from "./PostContent.ts";
import { projectPosts } from "./Posts.ts";
import { Input } from "./programs/Flow.ts";
import { noWayBack } from "./Requests.ts";
import { setup as rooms } from "./RoomFlow.test-support.ts";
import { id, read, wrap } from "./Send.test-support.ts";
import { commands } from "./Send.ts";
import {
  answer,
  asker,
  type Chain,
  check,
  formats,
  type Item,
  rig,
  rowsOf,
  secret,
  until,
} from "./SendExport.test-support.ts";
import { depth, draws } from "./Tree.test-support.ts";
import { stamped } from "./Writers.ts";

type Rig = Effect.Success<ReturnType<typeof rig>>;
const refused = (key: string) => "Your input " + key + " was refused.";
const interrupted = (key: string) =>
  "Your input " + key + " was interrupted. Its result is unknown.";
const untouched = (key: string) => "Your input " + key + " was never taken.";

// One registration, from its first input to its end. Each settled send leaves one item,
// placed at the entry this fixture saw saved for it.
const story = Effect.fnUntraced(function* (
  f: Rig,
  how: "stop" | "kill" | "normal",
  chain: Chain = [f.guest],
) {
  yield* f.fresh;
  const items: Item[] = [];
  const waits: number[] = [];
  const to = yield* f.begin();
  const mine = yield* f.sender(chain);
  const second = yield* f.sender(chain);
  // The keys sort against the order they are sent in.
  const quiet = yield* mine.send(to, "z");
  items.push(yield* f.settled(to, "z", quiet));
  const wrong = yield* mine.send(to, "y", "fail");
  items.push({
    ...(yield* f.settled(to, "y", wrong, "step_err")),
    text: refused("y"),
  });
  const again = yield* mine.send(to, "x", "die");
  items.push(yield* f.settled(to, "x", again));
  for (const row of yield* read(f.ledger, "processes/" + to.name))
    if (row.type === "owed" || (row.type === "exited" && row.position > again.position))
      waits.push(row.position);
  expect(waits.length).toBeGreaterThanOrEqual(2);

  yield* f.operator.control(to, "pause");
  const blocked = yield* mine.send(to, "w");
  yield* f.grant(f.room, "user", undefined, "Delete");
  yield* f.operator.control(to, "resume");
  const [denial] = (yield* Effect.repeat(
    Effect.andThen(Effect.yieldNow, read(f.ledger, "os/refusals")),
    { until: (rows) => rows.some((r) => r.position > blocked.position), times: 5000 },
  )).filter((r) => r.position > blocked.position);
  items.push(f.place(refused("w"), blocked, denial));
  yield* f.grant(f.room, "user");

  yield* f.operator.control(to, "pause");
  const last = yield* mine.send(to, "v", how === "normal" ? "finish" : "block");
  // Two issuers use one label, and the last two results share one ending.
  const waiting = [yield* second.send(to, "v"), yield* mine.send(to, "a")];
  yield* f.operator.control(to, "resume");
  if (how !== "normal") yield* f.blocked;
  const ending = yield* f.end(to, how);
  if (how === "normal") items.push(yield* f.settled(to, "v", last));
  else items.push(f.place(interrupted("v"), last, ending));
  items.push(f.place(untouched("v"), waiting[0]!, ending));
  items.push(f.place(untouched("a"), waiting[1]!, ending));
  return { to, items, waits, issuers: [mine.issuer, second.issuer] };
});

/** A post between two results keeps its own place in the same order. */
const post = Effect.fnUntraced(function* (f: Rig, key: string, words: string, chain?: Chain) {
  const { posts, run } = yield* f.reader(chain);
  const pin = yield* run(posts.open(f.path));
  yield* run(posts.submit(pin, delivery(key), words));
  const row = (yield* read(f.ledger, "os/rooms/" + f.room)).at(-1)!;
  const { sentAt } = Schema.decodeUnknownSync(Schema.Struct({ sentAt: Schema.Int }))(row.body);
  const item: Item = { text: words, position: row.position, at: sentAt, accepted: 0 };
  return item;
});

const ends = ["normal", "stop", "kill"] as const;

for (const [how, format] of ends.flatMap((how) => formats.map((format) => [how, format] as const)))
  it.effect.prop(
    "F10 E2 every cut of a job that ends by " + how + " exports its results so far as " + format,
    draws,
    (draw) =>
      Effect.gen(function* () {
        const f = yield* rig(draw);
        const items: Item[] = [];
        const cuts = new Set<number>();
        const first = yield* story(f, how);
        items.push(...first.items, yield* post(f, "between", "between words"));
        // The next job owns the same name. Its results never answer for the first.
        yield* f.fresh;
        const next = yield* f.begin();
        const { send } = yield* f.sender([f.guest]);
        const ok = yield* send(next, "z");
        items.push(yield* f.settled(next, "z", ok));
        const open = yield* send(next, "open", "block");
        yield* f.blocked;
        const queued = yield* send(next, "queued");
        // These words come after both inputs and before their results.
        items.push(yield* post(f, "last", "last words"));
        const ending = yield* f.end(next, how === "kill" ? "stop" : "kill");
        items.push(f.place(interrupted("open"), open, ending));
        items.push(f.place(untouched("queued"), queued, ending));
        for (const p of [...items.map((i) => i.position), ...first.waits]) cuts.add(p - 1).add(p);
        let cut = Infinity;
        const reader = yield* f.reader(
          [f.guest],
          until(f.ledger, () => cut),
        );
        const posts = items.filter((i) => i.accepted === 0);
        for (cut of [...cuts, Infinity]) {
          // A cut inside one post has saved its words but not its decision yet.
          if (posts.some((p) => p.position === cut)) continue;
          check(
            yield* reader.files(f.path, true, [format]),
            items.filter((i) => i.position <= cut),
          );
          check(
            yield* reader.files(f.path, false, [format]),
            posts.filter((i) => i.position <= cut),
          );
        }
      }).pipe(Effect.scoped),
    depth,
  );

type Change = (tx: Transaction) => Transaction;
/** Change saved rows on every read path alike, so only the link itself can give the fault away. */
const edit =
  (stream: string, change: (row: Entry) => Entry | undefined): Change =>
  (tx) => ({
    ...tx,
    get: (name, key) =>
      name === stream
        ? Option.flatMap(tx.get(name, key), (row) => Option.fromUndefinedOr(change(row)))
        : tx.get(name, key),
    read: (name, after, options) => {
      const page = tx.read(name, after, options);
      if (name !== stream) return page;
      return { ...page, entries: page.entries.flatMap((row) => change(row) ?? []) };
    },
  });
const json = Schema.decodeUnknownSync(Schema.JsonObject);

/** A room whose shared flow answers with `receive`, and the files its first sender reads. */
const shared = Effect.fnUntraced(function* (
  draw: Parameters<typeof rooms>[0],
  receive: () => Effect.Effect<void>,
) {
  const flow = {
    version: version(7),
    program: Program.supervise(
      Program.make("/bin/flow").pipe(Program.inputs(Input, () => Effect.suspend(receive))),
      { restart: Schedule.recurs(1) },
    ),
  };
  const f = yield* rooms(draw, Effect.void, flow);
  type Host = Effect.Success<ReturnType<typeof f.memory>>;
  const files = Effect.fnUntraced(function* (host: Host, source = f.ledger) {
    const { runner } = yield* stamped(Context.make(Ledger, source), f.chain);
    const origin = { _tag: "project", project: f.project, root: f.root } as const;
    const { client } = projectPosts(
      runner,
      f.computer,
      origin,
      f.chain,
      memoryContent(),
      f.options,
      host.rooms,
    );
    const pin = yield* host.run(client.open(f.path));
    return yield* Effect.forEach(formats, (format) =>
      host.run(client.exportRoom(pin, { format, includeMine: true })),
    );
  });
  const send = Effect.fnUntraced(function* (host: Host) {
    expect((yield* (yield* host.prompt()).line(f.first))._tag).toBe("accepted");
    const [receipt] = yield* host.run(host.p.find());
    const { send, to } = receipt!;
    if (!to.id) return yield* Effect.die("missing job");
    return {
      local: send.local,
      to: { ...to, id: to.id },
      stream: ProcessLedger.streamOf(to.name),
    };
  });
  // The notices a prompt shows use the same decision as the file.
  const outcomes = (host: Host) =>
    Effect.map(host.run(host.p.find()), (rows) => rows.map((row) => row.outcome?._tag));
  const facts = (stream: string, type: string) =>
    Effect.repeat(read(f.ledger, stream), {
      until: (rows) => rows.some((r) => r.type === type),
    });
  return { ...f, files, send, outcomes, facts };
});

it.effect.prop(
  "F10 a held room job has no final result until a stop ends it, across reopen",
  draws,
  (draw) =>
    Effect.gen(function* () {
      const f = yield* shared(draw, () => Effect.die("receiver failed"));
      const { local, to, stream } = yield* Effect.scoped(
        Effect.gen(function* () {
          const host = yield* f.memory();
          const sent = yield* f.send(host);
          yield* f.facts(sent.stream, "ended");
          check(yield* f.files(host), []);
          expect(yield* f.outcomes(host)).toEqual([undefined]);
          return sent;
        }),
      );
      const host = yield* f.memory();
      check(yield* f.files(host), []);
      expect(yield* f.outcomes(host)).toEqual([undefined]);
      const caller = { name: "root", pid: Process.Pid.make("root") };
      yield* host.registry.terminateChild(to.name, { root: f.root, id: "stop", caller });
      const rows = yield* f.facts(stream, "released");
      const held = rows.findIndex((r) => r.type === "ended");
      const last = rows.slice(held).find((r) => r.type === "closing" || r.type === "released")!;
      const item = { text: interrupted(local), accepted: 1 };
      check(yield* f.files(host), [{ ...item, position: last.position, at: last.arrivedAt }]);
      expect(yield* f.outcomes(host)).toEqual(["interrupted"]);
    }).pipe(Effect.scoped),
  depth,
);

it.effect.prop(
  "F10 a held room job stopped by its own host ends at its release, for ps, the file and the room",
  draws,
  (draw) =>
    Effect.gen(function* () {
      const f = yield* shared(draw, () => Effect.die("receiver failed"));
      const host = yield* f.memory();
      const { local, to, stream } = yield* f.send(host);
      const held = (yield* f.facts(stream, "ended")).at(-1)!.position;
      const caller = { name: "root", pid: Process.Pid.make("root") };
      yield* host.registry.terminateChild(to.name, { root: f.root, id: "stop", caller });
      const rows = yield* f.facts(stream, "released");
      const released = rows.at(-1)!;
      // This host still knew the job, so nothing says that it was closing.
      expect(rows.filter((r) => r.position >= held).map((r) => r.type)).toEqual([
        "ended",
        "released",
      ]);
      const text = interrupted(local);
      for (const cut of [held, released.position - 1, released.position]) {
        const source = until(f.ledger, () => cut);
        const { runner } = yield* stamped(Context.make(Ledger, source), f.chain);
        const p = commands(
          runner,
          { project: f.project, place: f.computer },
          f.chain,
          host.rooms.programs,
          f.root,
          undefined,
          host.rooms,
        );
        const over = cut === released.position;
        const item = { text, accepted: 1, position: cut, at: released.arrivedAt };
        check(yield* f.files(host, source), over ? [item] : []);
        const { tree } = yield* f.bind(f.chain);
        const pin = (yield* tree.open(f.path)).read;
        const told = (yield* host.run(p.notices(pin))).map((notice) => notice.text);
        expect(told.filter((line) => line.startsWith("Your input"))).toEqual(over ? [text] : []);
        // The room's own flow is no job of its own to ps. The request it never placed stays unknown.
        const { jobs, team } = yield* host.run(p.inspect({ read: pin }));
        expect(jobs).toEqual([]);
        expect(team).toMatchObject([
          { send: { local }, receipt: { _tag: "placed" }, work: { _tag: "unknown" } },
        ]);
      }
    }).pipe(Effect.scoped),
  depth,
);

it.effect.prop(
  "F10 a held room job that resumes and answers exports that one answer",
  draws,
  (draw) =>
    Effect.gen(function* () {
      let lives = 0;
      const f = yield* shared(draw, () => (lives++ ? Effect.void : Effect.die("receiver failed")));
      const host = yield* f.memory();
      const { local, to, stream } = yield* f.send(host);
      const saved = yield* answer(f.ledger, to, "step_ok", local);
      const owed = (yield* read(f.ledger, stream)).find((r) => r.type === "owed")!;
      // No public call resumes a held job yet. This is a real crash, restart and answer. Only the
      // fact between the two lives is changed, from an owed restart to a held job.
      const held = (row: Entry) =>
        row.type === "owed"
          ? { ...row, type: "ended", body: { ...json(row.body), _tag: "ended" } }
          : row;
      const history = wrap(f.ledger, edit(stream, held));
      check(
        yield* f.files(
          host,
          until(history, () => owed.position),
        ),
        [],
      );
      const item = { text: "Your input " + local + " was answered.", accepted: 1 };
      check(yield* f.files(host, history), [
        { ...item, position: saved!.position, at: saved!.arrivedAt },
      ]);
    }).pipe(Effect.scoped),
  depth,
);

it.effect.prop(
  "F10 an ordinary job that runs out of restarts has ended, so its results are final at once",
  draws,
  (draw) =>
    Effect.gen(function* () {
      const f = yield* rig(draw);
      const to = yield* f.begin();
      const { send } = yield* f.sender([f.guest]);
      yield* f.operator.control(to, "pause");
      const taken = yield* send(to, "taken", "crash");
      const waiting = yield* send(to, "waiting");
      yield* f.operator.control(to, "resume");
      const rows = yield* Effect.repeat(read(f.ledger, "processes/" + to.name), {
        until: (all) => all.some((r) => r.type === "released"),
      });
      const ended = rows.find((r) => r.type === "ended")!;
      const items = [
        f.place(interrupted("taken"), taken, ended),
        f.place(untouched("waiting"), waiting, ended),
      ];
      let cut = ended.position - 1;
      const reader = yield* f.reader(
        [f.guest],
        until(f.ledger, () => cut),
      );
      check(yield* reader.files(), []);
      for (cut of [ended.position, Infinity]) check(yield* reader.files(), items);
    }).pipe(Effect.scoped),
  depth,
);

it.effect.prop(
  "F10 a held project service has no final result until a stop ends it",
  draws,
  (draw) =>
    Effect.gen(function* () {
      const f = yield* rig(draw);
      const to = yield* f.begin(f.room, nameOf("worker"), "root");
      const { send } = yield* f.sender([f.guest]);
      yield* f.operator.control(to, "pause");
      const taken = yield* send(to, "taken", "crash");
      const waiting = yield* send(to, "waiting");
      yield* f.operator.control(to, "resume");
      const stream = "processes/" + to.name;
      yield* Effect.repeat(Effect.andThen(Effect.yieldNow, read(f.ledger, stream)), {
        until: (all) => all.some((r) => r.type === "ended"),
        times: 5000,
      });
      const reader = yield* f.reader();
      check(yield* reader.files(), []);
      yield* f.end(to, draw.order ? "stop" : "kill");
      const rows = yield* read(f.ledger, stream);
      const held = rows.findIndex((r) => r.type === "ended");
      const last = rows.slice(held).find((r) => r.type === "closing" || r.type === "released");
      check(yield* reader.files(), [
        f.place(interrupted("taken"), taken, last),
        f.place(untouched("waiting"), waiting, last),
      ]);
    }).pipe(Effect.scoped),
  depth,
);

// The host dies before it saves what follows a crash: a restart, or the end of them.
for (const [role, lost] of [
  ["flow", "ended"],
  ["flow", "owed"],
  ["root", "ended"],
  ["root", "owed"],
] as const)
  it.effect.prop(
    "F10 a stopped " + role + " job whose " + lost + " entry was lost exports its results",
    draws,
    (draw) =>
      Effect.gen(function* () {
        const cut = yield* Deferred.make<void>();
        const f = yield* rig(draw, (ledger: Ledger["Service"]) =>
          Ledger.of({
            ...ledger,
            append: (stream, key, row, options) =>
              stream === "processes/worker" && row.type === lost
                ? Effect.andThen(Deferred.succeed(cut, undefined), Effect.never)
                : ledger.append(stream, key, row, options),
          }),
        );
        const to = yield* f.begin(f.room, nameOf("worker"), role);
        const { send } = yield* f.sender([f.guest]);
        yield* f.operator.control(to, "pause");
        const taken = yield* send(to, "taken", "crash");
        const waiting = yield* send(to, "waiting");
        yield* f.operator.control(to, "resume");
        yield* Deferred.await(cut);
        yield* f.reopen;
        const reader = yield* f.reader();
        check(yield* reader.files(), []);
        yield* f.end(to, "stop");
        const rows = yield* read(f.ledger, "processes/" + to.name);
        expect(rows.map((r) => r.type)).not.toContain("ended");
        const last = rows.find((r) => r.type === "released");
        check(yield* reader.files(), [
          f.place(interrupted("taken"), taken, last),
          f.place(untouched("waiting"), waiting, last),
        ]);
      }).pipe(Effect.scoped),
    depth,
  );

/** The same history, had one stream saved only these rows. An entry that was never written leaves
 * no gap in the stream's own numbers. */
const saved = (ledger: Ledger["Service"], stream: string, rows: readonly Entry[]) => {
  const entries = rows.map((row, i) => ({ ...row, revision: Revision.make(i + 1) }));
  return wrap(ledger, (tx) => ({
    ...tx,
    get: (name, key) =>
      name === stream
        ? Option.fromUndefinedOr(entries.find((row) => row.id === key))
        : tx.get(name, key),
    read: (name, after, options) =>
      name === stream
        ? { entries: entries.slice(after), next: Option.none() }
        : tx.read(name, after, options),
    head: (name) => {
      const last = entries.at(-1);
      if (name !== stream) return tx.head(name);
      return {
        revision: last?.revision ?? Revision.make(0),
        position: last?.position ?? Position.make(0),
      };
    },
  }));
};

// The rig's registry starts jobs without a version, and ps lists only jobs that have one.
const versioned = (row: Entry) =>
  row.type === "starting" ? { ...row, body: { ...json(row.body), version: "v" } } : row;

for (const role of ["flow", "root"] as const)
  it.effect.prop(
    "F10 every reader agrees when any one entry of a stopped " + role + " job is missing",
    draws,
    (draw) =>
      Effect.gen(function* () {
        const f = yield* rig(draw);
        const to = yield* f.begin(f.room, nameOf("worker"), role);
        const { send } = yield* f.sender([f.guest]);
        const stream = "processes/" + to.name;
        yield* f.operator.control(to, "pause");
        yield* send(to, "taken", role === "root" ? "crash" : "block");
        yield* send(to, "waiting");
        yield* f.operator.control(to, "resume");
        yield* role === "flow"
          ? f.blocked
          : Effect.repeat(Effect.andThen(Effect.yieldNow, read(f.ledger, stream)), {
              until: (all) => all.some((r) => r.type === "ended"),
              times: 5000,
            });
        yield* f.end(to, "stop");
        const rows = yield* read(f.ledger, stream);
        // A local stop is saved in one step with its "stopping" entry, so that one is never lost.
        for (const missing of [undefined, ...rows.filter((row) => row.type !== "stopping")]) {
          const kept = rows.filter((row) => row !== missing);
          const has = (type: string) => kept.some((row) => row.type === type);
          const reader = yield* f.reader([f.guest], saved(f.ledger, stream, kept));
          const ps = yield* f.reader([f.guest], saved(f.ledger, stream, kept.map(versioned)));
          const label = "without " + missing?.type + " " + missing?.revision;
          if (!has("starting") || !has("started")) {
            // Nothing proves that this job ever ran, so there is no file and no claim about it. A send
            // is accepted only after both entries, so no reader meets this in a sound history.
            expect((yield* Effect.exit(reader.files()))._tag, label).toBe("Failure");
            expect((yield* Effect.exit(ps.jobs))._tag, label).toBe("Failure");
            expect(yield* reader.results, label).toEqual([]);
            continue;
          }
          // An ordinary job is over at its exit. The held one is over only when it is released.
          const over = has("released") || (role === "flow" && has("exited"));
          const texts = over ? [interrupted("taken"), untouched("waiting")] : [];
          for (const file of yield* reader.files())
            expect(
              rowsOf(file).map((row) => row.text),
              label,
            ).toEqual(texts);
          expect(yield* reader.notices, label).toEqual(texts);
          expect(yield* reader.results, label).toEqual(over ? ["interrupted", "untouched"] : []);
          const [job] = yield* ps.jobs;
          // A stopped flow's inputs are over at its exit. The flow itself is over once it is released.
          if (over && !has("released"))
            expect([job?.state, job?.next], label).toEqual(["stopping", "wait"]);
          else expect(job?.state === "ended", label).toBe(over);
        }
      }).pipe(Effect.scoped),
    depth,
  );

it.effect.prop(
  "F10 a late closing and release settle the old job of a name, and never the next one",
  draws,
  (draw) =>
    Effect.gen(function* () {
      const f = yield* rig(draw);
      const { send } = yield* f.sender([f.guest]);
      // Each job has an answered, a refused, a running and a waiting input.
      const job = Effect.fnUntraced(function* (key: string) {
        yield* f.fresh;
        const to = yield* f.begin();
        const ok = yield* send(to, key + "-ok");
        const wrong = yield* send(to, key + "-wrong", "fail");
        const open = yield* send(to, key + "-open", "block");
        yield* f.blocked;
        const waiting = yield* send(to, key + "-waiting");
        const items = [
          yield* f.settled(to, key + "-ok", ok),
          yield* f.settled(to, key + "-wrong", wrong, "step_err"),
        ];
        return { to, items, open, waiting };
      });
      const old = yield* job("old");
      yield* f.end(old.to, "stop");
      const next = yield* job("next");
      // Both jobs are real. The local registry never lets a name go before its release, so the takeover
      // and the place of the old job's last two entries are written by hand.
      const stream = "processes/" + next.to.name;
      const rows = yield* read(f.ledger, stream);
      const split = rows.findLastIndex((row) => row.type === "starting");
      const pick = (type: string) => rows.slice(0, split).find((row) => row.type === type)!;
      const { pid } = json(pick("started").body);
      const before = [
        pick("starting"),
        pick("started"),
        pick("stopping"),
        { ...pick("closing"), type: "taken_over", body: { _tag: "taken_over", pid: pid! } },
      ];
      const after = rows.slice(split);
      // Each entry in turn: before the next job, just after its start, once it is ready, and last.
      const spots = [undefined, ...after.map((row) => row.position), 1_000_000];
      const place = (type: "closing" | "released", spot: number) => {
        const row =
          type === "closing" ? { ...pick(type), position: pick("exited").position } : pick(type);
        const near = spots[spot];
        const gap = type === "closing" ? 1 : 2;
        return near === undefined ? row : { ...row, position: Position.make(near + gap) };
      };
      for (const closing of spots.keys())
        for (const released of spots.keys()) {
          if (released < closing) continue;
          const end = place("released", released);
          const history = [...before, ...after, place("closing", closing), end].sort(
            (a, b) => a.position - b.position,
          );
          const reader = yield* f.reader([f.guest], saved(f.ledger, stream, history));
          const items = [
            ...old.items,
            f.place(interrupted("old-open"), old.open, end),
            f.place(untouched("old-waiting"), old.waiting, end),
            ...next.items,
          ].sort((a, b) => a.position - b.position || a.accepted - b.accepted);
          check(yield* reader.files(), items);
          // Notices also prove the operator's stop, which a job that was really taken over never had.
          expect(yield* reader.results).toEqual([
            "answered",
            "refused",
            "interrupted",
            "untouched",
            "answered",
            "refused",
          ]);
        }
    }).pipe(Effect.scoped),
  depth,
);

it.effect.prop(
  "F10 a take or a refusal saved after the release leaves the settled rows alone",
  draws,
  (draw) =>
    Effect.gen(function* () {
      const f = yield* rig(draw);
      const { send } = yield* f.sender([f.guest]);
      const to = yield* f.begin();
      const open = yield* send(to, "open", "block");
      yield* f.blocked;
      const waiting = yield* send(to, "waiting");
      yield* f.end(to, "stop");
      const stream = "processes/" + to.name;
      const rows = yield* read(f.ledger, stream);
      const [starting, started, stopping] = rows;
      const released = rows.at(-1);
      const takes = yield* read(f.ledger, "os/takes");
      const mine = (yield* read(f.ledger, "os/sends")).at(-1);
      const [taking] = takes;
      if (!starting || !started || !stopping || !released || !mine || !taking)
        return yield* Effect.die("missing row");
      // The local registry saves no release after a takeover. The takeover, the end's place, and the
      // new place's take or refusal are written by hand.
      const over = {
        ...stopping,
        type: "taken_over",
        body: { _tag: "taken_over", pid: json(started.body).pid! },
      };
      const { send: key, to: target, decision } = json(mine.body);
      const { entry, revision } = json(decision!);
      const body = { send: key!, to: target!, entry: entry!, revision: revision! };
      for (const late of [false, true]) {
        const end = { ...released, position: Position.make(1_000_000) };
        const position = Position.make(end.position + (late ? 1 : -1));
        const base = saved(f.ledger, stream, [starting, started, over, end]);
        const row = { ...taking, id: mine.id, position, body };
        const refusal = {
          ...row,
          stream: "os/refusals",
          type: "refused",
          body: { ...body, reason: "denied" },
        };
        const views = [
          { view: base, tag: "untouched", text: untouched("waiting"), at: end },
          {
            view: saved(base, "os/takes", [...takes, row]),
            tag: late ? "untouched" : "interrupted",
            text: late ? untouched("waiting") : interrupted("waiting"),
            at: end,
          },
          {
            view: saved(base, "os/refusals", [refusal]),
            tag: late ? "untouched" : "refused",
            text: late ? untouched("waiting") : refused("waiting"),
            at: late ? end : refusal,
          },
        ] as const;
        for (const { view, tag, text, at } of views) {
          const reader = yield* f.reader([f.guest], view);
          const items = [f.place(interrupted("open"), open, end), f.place(text, waiting, at)].sort(
            (a, b) => a.position - b.position || a.accepted - b.accepted,
          );
          check(yield* reader.files(), items);
          expect(yield* reader.results).toEqual(["interrupted", tag]);
        }
      }
    }).pipe(Effect.scoped),
  depth,
);

// Plants: call a refusal beside a take broken history, or one with no take, and the file is unavailable. Let the saved step win, and it reads as answered.
it.effect.prop(
  "E28 a message a script took and then set aside reads as refused, whether its step was saved before or after that",
  draws,
  (draw) =>
    Effect.gen(function* () {
      const f = yield* rig(draw);
      const { send } = yield* f.sender([f.guest]);
      const to = yield* f.begin();
      const one = yield* send(to, "one");
      const step = yield* f.settled(to, "one", one);
      const two = yield* send(to, "two");
      const next = yield* f.settled(to, "two", two);
      const take = (yield* read(f.ledger, "os/takes"))[0]!;
      // This job's program is no script, so the refusal is written by hand. A held message is set aside after its step.
      const none = saved(f.ledger, "os/takes", []);
      for (const [at, history] of [
        [take.position + 1, f.ledger],
        [next.position + 1, f.ledger],
        // An earlier version saved no take. The job's own journal says that it took the message.
        [step.position, none],
        [next.position + 1, none],
      ] as const) {
        const refusal = {
          ...take,
          stream: "os/refusals",
          type: "refused",
          position: Position.make(at),
          body: { ...json(take.body), reason: "denied" },
        };
        const reader = yield* f.reader([f.guest], saved(history, "os/refusals", [refusal]));
        check(yield* reader.files(), [f.place(refused("one"), one, refusal), next]);
        expect(yield* reader.results).toEqual(["refused", "answered"]);
      }
      // A refusal from before the job took the message is not a script's, so nothing of this sender's is shown.
      const receipt = (yield* read(f.ledger, "os/sends"))[0]!;
      const early = {
        ...take,
        stream: "os/refusals",
        type: "refused",
        position: Position.make(receipt.position + 1),
        body: { ...json(take.body), reason: "denied" },
      };
      for (const history of [f.ledger, none]) {
        const reader = yield* f.reader([f.guest], saved(history, "os/refusals", [early]));
        yield* Effect.flip(reader.files());
      }
      expect(step.text).toBe("Your input one was answered.");
    }).pipe(Effect.scoped),
  depth,
);

// Plants: show the reason to every reader; put it in the public event; leave the program's folder in its name; say that a refused step was answered.
it.effect.prop(
  "E29 only the sender reads why a step that answers once was refused, at the prompt and in their own export",
  { ...draws, waited: Schema.Literals([0, 400, 1_000, 60_000, 90_000, 120_000]) },
  ({ waited, ...draw }) =>
    Effect.gen(function* () {
      const f = yield* rig(draw);
      const time = {
        0: "",
        400: " for 1 second",
        1000: " for 1 second",
        60000: " for 1 minute",
        90000: " for 90 seconds",
      };
      const words = {
        answer: "Your input answer was answered.",
        denied: "look_up was refused: you may not do this here.",
        invalid: "look_up was refused: the project could not use the values it was given.",
        unavailable:
          "look_up gave up: the project's record could not be reached" +
          ({ ...time, 120000: " for 2 minutes" } as const)[waited] +
          ". Start it again later.",
        // Last, since the member who stops this job is told of the stop.
        other: refused("other"),
      };
      const mine = yield* f.sender([f.guest]);
      const reader = yield* f.reader([f.guest]);
      const other = yield* f.reader([f.host]);
      const expected: Item[] = [];
      const others: unknown[] = [];
      const room: unknown[] = [];
      for (const [how, text] of Object.entries(words)) {
        const to = yield* f.begin(f.room, asker);
        const sent = yield* mine.send(to, how, "", {
          _tag: "ask",
          data: { how, ...(waited ? { waited } : {}) },
        });
        // Any other typed error leaves the job open, so it is stopped here.
        const open = how === "other";
        const row = yield* answer(f.ledger, to, open ? "step_err" : "step_ok", sent.entry);
        expected.push(f.place(text, sent, row));
        yield* f.end(to, open ? "stop" : "normal");
        if (!open) others.push({ files: yield* other.files(), told: yield* other.told });
        if (how !== "answer" && !open) room.push(Option.getOrThrow(yield* f.published(to)));
      }
      // The room's record, which a follow and an export read, is the same for each reason.
      const bare = { _tag: "ended", reason: { _tag: "defect", class: "Refused" } };
      expect(room).toEqual(room.map(() => ({ events: [bare], outputs: {} })));
      expect(room).toHaveLength(3);
      for (const seen of others) expect(seen).toEqual(others[0]);
      check(yield* reader.files(), expected);
      const told = (yield* reader.told).map(({ text }) => text);
      // The file above has the answer too. The prompt tells only what did not go well.
      const { answer: well, ...rest } = words;
      expect(told.filter((text) => /look_up|Your input/u.test(text))).toEqual(Object.values(rest));
      expect(told).not.toContain(well);
      expect(JSON.stringify(others)).not.toMatch(/look_up|reached|refused/u);
      expect(JSON.stringify(yield* reader.told)).not.toContain(secret);
    }).pipe(Effect.scoped),
  depth,
);

it.effect.prop(
  "S7 ps never calls a job that was taken over ended, and never asks it for input",
  draws,
  (draw) =>
    Effect.gen(function* () {
      const f = yield* rig(draw);
      const { send } = yield* f.sender([f.guest]);
      const old = yield* f.begin();
      yield* f.settled(old, "old", yield* send(old, "old"));
      yield* f.end(old, "stop");
      const next = yield* f.begin();
      yield* f.settled(next, "next", yield* send(next, "next"));
      // Both jobs are real. The takeover is written by hand in place of the old job's stop.
      const stream = "processes/" + old.name;
      const rows = (yield* read(f.ledger, stream)).map(versioned);
      const split = rows.findLastIndex((row) => row.type === "starting");
      const [starting, started, stopping] = rows;
      if (!starting || !started || !stopping) return yield* Effect.die("missing start");
      const over = {
        ...stopping,
        type: "taken_over",
        body: { _tag: "taken_over", pid: json(started.body).pid! },
      };
      const released = rows.slice(0, split).find((row) => row.type === "released")!;
      const late = { ...released, position: Position.make(1_000_000) };
      const taken = [starting, started, over];
      const after = rows.slice(split);
      const cases = [
        [...taken, ...after],
        [...taken, released, ...after],
        [...taken, ...after, late],
      ];
      for (const history of cases) {
        const reader = yield* f.reader([f.guest], saved(f.ledger, stream, history));
        const jobs = (yield* reader.jobs).map(({ id: job, state, next: ask }) => ({
          job,
          state,
          ask,
        }));
        const label = history.map((row) => row.type).join(" ");
        expect(jobs, label).toContainEqual({ job: old.id, state: "idle", ask: "wait" });
        expect(jobs, label).toContainEqual({ job: next.id, state: "idle", ask: "send input" });
      }
    }).pipe(Effect.scoped),
  depth,
);

it.effect.prop(
  "S7 ps never asks for input to a held job",
  draws,
  (draw) =>
    Effect.gen(function* () {
      const f = yield* rig(draw);
      const to = yield* f.begin(f.room, nameOf("worker"), "root");
      const { send } = yield* f.sender([f.guest]);
      const stream = "processes/" + to.name;
      const ready = (yield* read(f.ledger, stream)).find((r) => r.type === "started")!;
      yield* send(to, "taken", "crash");
      yield* Effect.repeat(Effect.andThen(Effect.yieldNow, read(f.ledger, stream)), {
        until: (all) => all.some((r) => r.type === "ended"),
        times: 5000,
      });
      const next = Effect.fnUntraced(function* (source = f.ledger) {
        const view = wrap(source, edit(stream, versioned));
        const [job, ...others] = yield* (yield* f.reader([f.guest], view)).jobs;
        expect(others).toEqual([]);
        expect(job?.id).toBe(to.id);
        return job?.next;
      });
      expect(yield* next()).toBe(noWayBack);
      // A job can also break outside an input. This is the same real failure, with every row that
      // the input saved hidden, so that nothing is taken or waiting.
      const quiet = until(f.ledger, () => ready.position, stream);
      expect(yield* next(quiet)).toBe(noWayBack);
      const live = until(f.ledger, () => ready.position);
      expect(yield* next(live)).toBe("send input");
    }).pipe(Effect.scoped),
  depth,
);

it.effect.prop(
  "E3 E4 each result reaches its own sender in its own room and no other file changes",
  draws,
  (draw) =>
    Effect.gen(function* () {
      const f = yield* rig(draw);
      const agent = yield* f.summon;
      const device = yield* f.neighbor;
      const crew: Chain = [agent, f.guest];
      const room = yield* post(f, "opening", "opening words");
      for (const relation of ["agentReader", "agentWriter", "agentUser"])
        yield* f.grant(f.room, relation, "agent:" + encodeURIComponent(agent.id));
      const readers = {
        host: yield* f.reader([f.host]),
        agent: yield* f.reader(crew),
        guest: yield* f.reader([f.guest]),
        device: yield* f.reader([device]),
      };
      const all = Effect.fnUntraced(function* (path = f.path) {
        return {
          host: yield* readers.host.files(path),
          agent: yield* readers.agent.files(path),
          guest: yield* readers.guest.files(path),
          device: yield* readers.device.files(path),
          room: yield* readers.guest.files(path, false),
        };
      });
      const before = yield* all();
      check(before.guest, [room]);
      const { items, to, issuers } = yield* story(f, draw.order ? "kill" : "stop");
      const own = yield* all();
      const mine = [room, ...items];
      check(own.guest, mine);
      // Another device of the same person reads the same file.
      expect(own.device).toEqual(own.guest);
      for (const other of ["host", "agent", "room"] as const)
        expect(own[other]).toEqual(before[other]);

      // The agent and the other person repeat the sender's own labels on the same name.
      yield* f.fresh;
      const next = yield* f.begin();
      const theirs = { host: [room], agent: [room] };
      for (const [who, chain] of [
        ["host", [f.host]],
        ["agent", crew],
      ] as const) {
        const { send } = yield* f.sender(chain);
        const accepted = yield* send(next, "z");
        theirs[who].push(yield* f.settled(next, "z", accepted));
      }
      const each = yield* all();
      check(each.host, theirs.host);
      check(each.agent, theirs.agent);
      expect(each.guest).toEqual(own.guest);

      // A program sends for the person who asked it to. Only that issuer reads it as itself.
      const public_ = yield* all("/public");
      const relay = yield* f.begin("public", nameOf("relay"));
      const asked = yield* f.send(relay, "ask", secret);
      if (asked._tag !== "accepted") return yield* Effect.die("relay refused");
      const ask = yield* f.settled(relay, "ask", asked);
      const passed = (yield* read(f.ledger)).at(-1)!;
      const receipt = Schema.decodeUnknownSync(Receipt)(passed.body);
      expect(receipt.send.issuer).toBe(relay.id);
      const relayed = yield* f.settled(next, receipt.send.local, receipt.decision);
      const after = yield* all();
      check(after.guest, [...mine, relayed]);
      const through = readers.guest.files();
      check(yield* through.pipe(Effect.provideService(ProcessLedger.Recipient, relay.id)), [
        room,
        relayed,
      ]);
      expect(yield* through.pipe(Effect.provideService(ProcessLedger.Recipient, id()))).toEqual(
        before.guest,
      );
      // The two rooms never share a row.
      const outside = yield* all("/public");
      check(outside.guest, [ask]);
      for (const other of ["host", "agent", "room"] as const)
        expect(outside[other]).toEqual(public_[other]);
      for (const files of [after, outside])
        for (const file of Object.values(files).flat()) {
          for (const hidden of [
            secret,
            to.id,
            next.id,
            relay.id,
            "worker",
            "typed refusal",
            ...issuers,
            f.root,
          ])
            expect(file.body).not.toContain(hidden);
          for (const row of rowsOf(file).filter((r) => r._tag === "reply"))
            expect(Object.keys(row).toSorted()).toEqual(["_tag", "at", "occurrence", "text"]);
        }
    }).pipe(Effect.scoped),
  depth,
);

const Receipt = Schema.Struct({
  send: ProcessLedger.Addressed.fields.send,
  decision: Schema.Struct({ entry: EntryId, position: Position }),
});

// Plants: keep one row for one id; leave a good result out of the file; put private replies in every file.
it.effect.prop(
  "E4 a file with private replies holds each settled send once, also two that share an id and went well, and a file without them holds none",
  draws,
  (draw) =>
    Effect.gen(function* () {
      const f = yield* rig(draw);
      const to = yield* f.begin();
      const reader = yield* f.reader([f.guest]);
      const other = yield* f.reader([f.host]);
      const [room, script, theirs] = [
        yield* f.sender([f.guest]),
        yield* f.sender([f.guest]),
        yield* f.sender([f.host]),
      ];
      // As the start of a script does: the line goes to the room, and the room passes it on under the same id.
      const shared = [yield* room.send(to, "start"), yield* script.send(to, "start")];
      const items: Item[] = [];
      for (const sent of shared) items.push(yield* f.settled(to, "start", sent));
      const wrong = yield* room.send(to, "wrong", "fail");
      items.push(yield* f.settled(to, "wrong", wrong, "step_err"));
      const apart = yield* theirs.send(to, "start");
      const own = yield* f.settled(to, "start", apart);
      check(yield* reader.files(), items);
      check(yield* other.files(), [own]);
      for (const one of [reader, other]) check(yield* one.files(f.path, false), []);
      // The same sends at the prompt: the one that failed is all there is to say.
      expect(yield* reader.notices).toEqual([refused("wrong")]);
      expect(yield* other.notices).toEqual([]);
    }).pipe(Effect.scoped),
  depth,
);

it.effect.prop(
  "E4 a settled mention keeps its one reply and gains no second row from its send",
  draws,
  (draw) =>
    Effect.gen(function* () {
      const f = yield* mentions(draw);
      yield* f.start("open");
      const { request } = yield* f.post("@open hello");
      const files = f.run(
        Effect.gen(function* () {
          const pin = yield* f.client.open("/public");
          return yield* Effect.forEach(formats, (format) =>
            f.client.exportRoom(pin, { format, includeMine: true }),
          );
        }),
      );
      yield* f.settle(request);
      const sent = (yield* read(f.ledger)).map((row) =>
        Schema.decodeUnknownSync(
          Schema.Struct({ decision: Schema.Struct({ _tag: Schema.String }) }),
        )(row.body),
      );
      expect(sent).toMatchObject([{ decision: { _tag: "accepted" } }]);
      for (const file of yield* files) {
        const rows = rowsOf(file);
        expect(rows.map((row) => row._tag)).toEqual(["post", "reply"]);
        expect(rows[1]!.text).toContain("@open");
        expect(file.body).not.toContain("Your input");
      }
    }).pipe(Effect.scoped),
  depth,
);

/** Run `change` once, after the file is built and before the release check. */
const between = (ledger: Ledger["Service"], change: Effect.Effect<unknown, unknown>) => {
  let checks = 0;
  return Ledger.of({
    ...ledger,
    transaction: (step) =>
      Effect.suspend(() => (checks++ === 1 ? Effect.orDie(change) : Effect.void)).pipe(
        Effect.andThen(ledger.transaction(step)),
      ),
  });
};

for (const format of formats)
  it.effect.prop(
    "E5 E6 a " + format + " file with results releases only for the same uninterrupted reader",
    draws,
    (draw) =>
      Effect.gen(function* () {
        const f = yield* rig(draw);
        const role = "role:" + f.room + "/team";
        const team = (relation: string, subject: string, type: Permissions.Change["type"]) =>
          f.fact(role, relation, subject, type);
        yield* team("owner", f.me, "First");
        yield* f.grant(f.room, "readRole", role);
        yield* f.fresh;
        const to = yield* f.begin();
        const { send } = yield* f.sender([f.guest]);
        const first = yield* send(to, "first");
        const items = [yield* post(f, "stays", "stays"), yield* f.settled(to, "first", first)];
        const open = yield* send(to, "open", "block");
        yield* f.blocked;
        const file = Effect.fnUntraced(function* (change: Effect.Effect<unknown, unknown>) {
          const steady = yield* f.reader();
          const pin = yield* steady.run(steady.posts.open(f.path));
          const { posts, run } = yield* f.reader([f.guest], between(f.ledger, change));
          return yield* run(posts.exportRoom(pin, { format, includeMine: true }));
        });
        const original = yield* file(Effect.void);
        check([original], items);
        const revoke = f.grant(f.room, "reader", undefined, "Delete");
        const restore = f.grant(f.room, "reader");
        // Another grant keeps the person reading, so the access never stopped.
        expect(
          yield* file(
            team("member", f.them, "Write").pipe(
              Effect.andThen(revoke),
              Effect.andThen(restore),
              Effect.andThen(team("member", f.them, "Delete")),
            ),
          ),
        ).toEqual(original);
        // An earlier send settles after the point. It waits for the next file.
        let ending: Entry | undefined;
        expect(
          yield* file(
            Effect.gen(function* () {
              ending = yield* f.end(to, draw.order ? "stop" : "kill");
              yield* f.fresh;
              yield* send(yield* f.begin(), "after");
            }),
          ),
        ).toEqual(original);
        items.push(f.place(interrupted("open"), open, ending));
        const next = yield* file(Effect.void);
        expect(rowsOf(next).slice(0, items.length)).toMatchObject(
          items.toSorted((a, b) => a.position - b.position).map(({ text, at }) => ({ text, at })),
        );
        const { posts, run } = yield* f.reader();
        const denied = Effect.fnUntraced(function* (change: Effect.Effect<unknown, unknown>) {
          const error = yield* Effect.flip(file(change));
          expect(JSON.stringify(error)).not.toMatch(/Your input|sentinel/u);
        });
        yield* denied(Effect.andThen(revoke, restore));
        yield* denied(revoke);
        yield* restore;
        yield* denied(run(posts.remove(f.room, { issuer: f.root, local: delivery("stays") })));
        yield* denied(f.revoke);
      }).pipe(Effect.scoped),
    depth,
  );

const links = {
  "receipt or inbox": /^(receipt|inbox)/u,
  "take or refusal": /^(take|refusal)/u,
  "journal or registration": /^(journal|facts)/u,
};
for (const [link, group] of Object.entries(links))
  it.effect.prop(
    "E3 a broken " + link + " stops its sender's file and leaves other readers alone",
    draws,
    (draw) =>
      Effect.gen(function* () {
        const f = yield* rig(draw);
        const { items, to } = yield* story(f, "kill");
        const { posts, run, files } = yield* f.reader();
        check(yield* files(), items);
        const other = yield* f.reader([f.host]);
        const baseline = yield* other.files();
        const receipts = yield* read(f.ledger);
        const pin = yield* run(posts.open(f.path));
        const takes = yield* read(f.ledger, "os/takes");
        const taken = takes[0]!;
        const lost = takes.at(-1)!;
        const denial = (yield* read(f.ledger, "os/refusals"))[0]!;
        const inbox = "inbox/" + to.name;
        const journal = "journal/" + to.name + "#" + to.id;
        const facts = "processes/" + to.name;
        // The shortest draw takes the last receipt: with no take or result, the fewest links vouch for it.
        const receipt = receipts.at(-1 - (draw.id % receipts.length))!;
        const accepted = Schema.decodeUnknownSync(Receipt)(receipt.body).decision;
        const patch = (stream: string, key: string, change: (row: Entry) => Entry | undefined) =>
          edit(stream, (row) => (row.id === key ? change(row) : row));
        const body = (row: Entry, fields: Schema.JsonObject) => ({
          ...row,
          body: { ...json(row.body), ...fields },
        });
        // Neither the sender nor the person whose file is compared below.
        const nobody = { ...f.host, actsFor: "nobody" };
        const stranger = { _tag: "stamped", senders: [nobody] };
        const restamp = (row: Entry) => ({
          ...row,
          metadata: { ...row.metadata, identity: stranger },
        });
        const client = (row: Entry) => ({
          ...row,
          metadata: { ...row.metadata, writer: { _tag: "client" } },
        });
        const later = (row: Entry) => ({ ...row, position: Position.make(row.position + 1) });
        const tail = (stream: string): Change => {
          return (tx) => ({
            ...tx,
            read: (name, after, options) => {
              const page = tx.read(name, after, options);
              if (name !== stream) return page;
              const last = tx.head(stream).revision;
              return { ...page, entries: page.entries.filter((row) => row.revision !== last) };
            },
          });
        };
        // As if the stream had stopped after `kept` rows, so not even its head hints at a loss.
        const stop =
          (stream: string, kept: number): Change =>
          (tx) => {
            const page: Transaction["read"] = (name, after, options) => {
              const found = tx.read(name, after, options);
              if (name !== stream) return found;
              return {
                entries: found.entries.filter((row) => row.revision <= kept),
                next: Option.filter(found.next, (at) => at < kept),
              };
            };
            const last = kept ? page(stream, Revision.make(kept - 1)).entries[0] : undefined;
            const end = {
              revision: Revision.make(kept),
              position: last?.position ?? Position.make(0),
            };
            return {
              ...tx,
              read: page,
              head: (name) => (name === stream ? end : tx.head(name)),
              get: (name, key) =>
                Option.filter(tx.get(name, key), (row) => name !== stream || row.revision <= kept),
            };
          };
        const both =
          (...changes: Change[]): Change =>
          (tx) =>
            changes.reduce((now, change) => change(now), tx);
        const place = (at: (row: Entry) => number): Change =>
          both(
            edit(facts, (row) => ({ ...row, position: Position.make(at(row)) })),
            (tx) => ({
              ...tx,
              head: (name) => {
                const head = tx.head(name);
                if (name !== facts) return head;
                const [last] = tx.read(facts, Revision.make(head.revision - 1)).entries;
                return { ...head, position: last!.position };
              },
            }),
          );
        const [first] = yield* read(f.ledger, facts);
        const faults: Record<string, Change> = {
          "receipt type": patch("os/sends", receipt.id, (row) => ({ ...row, type: "other" })),
          "receipt stamp": patch("os/sends", receipt.id, restamp),
          "receipt writer": patch("os/sends", receipt.id, client),
          "receipt fingerprint": patch("os/sends", receipt.id, (row) =>
            body(row, { fingerprint: "0".repeat(64) }),
          ),
          "receipt gap": edit("os/sends", (row) => (row.id === receipt.id ? undefined : row)),
          "inbox entry missing": patch(inbox, accepted.entry, () => undefined),
          "inbox position": patch(inbox, accepted.entry, later),
          "inbox gone": stop(inbox, 0),
          "inbox writer": patch(inbox, accepted.entry, client),
          "receipt and inbox stamps": both(
            patch("os/sends", receipt.id, restamp),
            patch(inbox, accepted.entry, restamp),
          ),
          "inbox stamp": patch(inbox, accepted.entry, restamp),
          "inbox message": patch(inbox, accepted.entry, (row) =>
            body(row, { message: { act: "ok", note: "changed" } }),
          ),
          "take missing": edit("os/takes", (row) => (row.id === taken.id ? undefined : row)),
          "take target": patch("os/takes", taken.id, (row) => body(row, { revision: 99 })),
          "take writer": patch("os/takes", taken.id, client),
          "take end": tail("os/takes"),
          "refusal target": patch("os/refusals", denial.id, (row) => body(row, { entry: "other" })),
          "refusal writer": patch("os/refusals", denial.id, client),
          // The refusal now names a send that the journal shows was taken.
          "refusal of a taken send": both(
            stop("os/takes", takes.length - 1),
            patch("os/refusals", denial.id, (row) => ({
              ...row,
              id: lost.id,
              body: { ...json(lost.body), reason: "denied" },
            })),
          ),
          // A script sets aside only a message it took, so its refusal comes later.
          "refusal before its take": patch("os/refusals", denial.id, (row) => ({
            ...row,
            id: lost.id,
            // The moved row also breaks the order of its own stream. E28 holds the order against the take alone.
            position: Position.make(lost.position - 1),
            body: { ...json(lost.body), reason: "denied" },
          })),
          "refusal end": tail("os/refusals"),
          "journal missing": edit(journal, () => undefined),
          "journal gone": stop(journal, 0),
          "facts gone": stop(facts, 0),
          // The job must start before the send it took, and end after it.
          "facts late": place((row) => row.position + 100_000),
          "facts early": place((row) => first!.position + row.revision - 1),
          "journal gap": edit(journal, (row) =>
            row.revision === 3 ? { ...row, revision: Revision.make(4) } : row,
          ),
          "journal end": tail(journal),
          "journal message": edit(journal, (row) => ({
            ...row,
            body: JSON.parse(JSON.stringify(row.body).replaceAll(secret, "changed")) as Schema.Json,
          })),
          "facts missing": edit(facts, () => undefined),
          "facts end": tail(facts),
          "facts room": edit(facts, (row) =>
            row.type === "starting" ? body(row, { room: "public" }) : row,
          ),
          "facts place": edit(facts, (row) =>
            row.type === "starting" || row.type === "started" ? body(row, { place: "other" }) : row,
          ),
        };
        let fault: Change = (tx) => tx;
        let sound = 0;
        const source = Ledger.of({
          ...f.ledger,
          transaction: (step) =>
            Effect.suspend(() => {
              const active = sound-- <= 0;
              return f.ledger.transaction((tx) => step(active ? fault(tx) : tx));
            }),
        });
        const broken = yield* f.reader([f.guest], source);
        const beside = yield* f.reader([f.host], source);
        const room = yield* files(f.path, false);
        const chosen = Object.entries(faults).filter(([name]) => group.test(name));
        expect(chosen.length).toBeGreaterThan(5);
        const released: string[] = [];
        for (const [index, [name, change]] of chosen.entries()) {
          // Both formats meet each fault kind. Which one meets which fault changes with the draw.
          const nth = (index + Number(draw.order)) % 2;
          const only = [formats[nth]!];
          fault = change;
          // The late fault appears only at the release check, after a sound first read.
          for (const late of [0, 1]) {
            sound = late;
            const { posts } = broken;
            const format = formats[(nth + late) % 2]!;
            const result = yield* Effect.result(
              broken.run(posts.exportRoom(pin, { format, includeMine: true })),
            );
            if (result._tag === "Success") released.push([name, late, format].join(" "));
            else expect(JSON.stringify(result.failure)).not.toMatch(/Your input|sentinel/u);
          }
          // Everyone's receipts share one stream. With a row gone, no one can show theirs are whole.
          if (name === "receipt gap") yield* Effect.flip(beside.files(f.path, true, only));
          else expect(yield* beside.files(f.path, true, only), name).toEqual([baseline[nth]]);
          expect(yield* broken.files(f.path, false, only), name).toEqual([room[nth]]);
        }
        expect(released).toEqual([]);
      }).pipe(Effect.scoped),
    depth,
  );

// Plants: work the next step out from an idle step alone; let a pause or an owed life win over the hold.
it.effect.prop(
  "S7 ps calls a job that ran out of restarts exhausted until it ends or gets another life",
  draws,
  (draw) =>
    Effect.gen(function* () {
      const f = yield* rig(draw);
      const to = yield* f.begin(f.room, nameOf("worker"), "root");
      const { send } = yield* f.sender([f.guest]);
      const stream = "processes/" + to.name;
      const facts = Effect.map(read(f.ledger, stream), (all) => all.map(versioned));
      yield* send(to, "taken", "crash");
      yield* Effect.repeat(Effect.andThen(Effect.yieldNow, facts), {
        until: (all) => all.some((r) => r.type === "ended"),
        times: 5000,
      });
      const held = yield* facts;
      const failed = json(held.findLast((r) => r.type === "started")!.body);
      const says = Effect.fnUntraced(function* (...rows: readonly Entry[]) {
        const reader = yield* f.reader([f.guest], saved(f.ledger, stream, rows));
        const [job] = yield* reader.jobs;
        return [job?.state, job?.next];
      });
      expect(yield* says(...held)).toEqual(["exhausted", noWayBack]);
      const started = held.findLast((r) => r.type === "started")!;
      const approval = { id: to.id, request: "row", next: "another" };
      // The approval and the life it names are saved in one step, so the host that waits for an approval finds nothing to start.
      yield* f.operator.runner.transaction((tx) => {
        const add = (type: string, body: Schema.JsonObject) =>
          Result.getOrThrow(
            tx.append(stream, EntryId.make(type + ":by-hand"), {
              type,
              body: { ...body, _tag: type },
            }),
          );
        add("owed", { pid: failed.pid!, approval });
        add("started", { ...failed, pid: "another" });
      });
      const owed = (yield* facts).findLast((r) => r.type === "owed")!;
      expect(yield* says(...held, owed)).toEqual(["restarting", "wait"]);
      // Only a job with a life may be paused, so it is paused now and read as it was before.
      expect((yield* f.operator.control(to, "pause"))._tag).not.toBe("refused");
      expect(yield* says(...held)).toEqual(["exhausted", noWayBack]);
      // Rows written by hand come after every real one.
      let at = 1_000_000;
      const after = (row: Entry) => ({ ...row, position: Position.make(++at) });
      const next = after({ ...started, body: { ...failed, pid: "another" } });
      expect(yield* says(...held, owed, next)).toEqual(["paused", "resume"]);
      const fact = (type: string, body: Schema.JsonObject = {}) =>
        after({ ...owed, type, body: { _tag: type, process: to.name, id: to.id, ...body } });
      const stopping = fact("stopping", { operation: "stop" });
      expect(yield* says(...held, stopping)).toEqual(["stopping", "wait"]);
      expect(yield* says(...held, stopping, fact("closing"))).toEqual(["ended", "none"]);
    }).pipe(Effect.scoped),
  depth,
);
