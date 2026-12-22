import { expect, it } from "@effect/vitest";
import { type Entry, EntryId, Ledger, Position, RemoteLedger } from "@kalfa/ledger";
import * as Memory from "@kalfa/ledger/memory";
import { Arbitrary, Deferred, Effect, Option, Result, Schema } from "effect";

import { Process, Program } from "./index.ts";
import { between, pick, SEED } from "./laws/support.test-support.ts";
import { InboxLedger, ProcessLedger } from "./ledger.ts";
import { goodNames, nameOf, untilEffect } from "./Process.test-support.ts";
import { on, place, ready } from "./ProcessLedger.recover.test-support.ts";
import { entriesOf } from "./ProcessLedger.test-support.ts";

it.effect.prop(
  "S7 only the first permanent outcome of the exact registration wins",
  { n: between(1, 999) },
  ({ n }) =>
    Effect.gen(function* () {
      const ledger = yield* Ledger;
      const remote = yield* RemoteLedger;
      const program: Program.Any = Program.make("task");
      const place = Process.Place.make("test");
      const owner = Process.Id.make(crypto.randomUUID());
      const parent = { id: owner, process: "parent", pid: Process.Pid.make("p") };
      for (const [role, mode] of [undefined, "root" as const, "flow" as const].flatMap((role) =>
        ["normal", "shutdown", "killed", "exhausted", "taken_over", "owed", "down", "restart"].map(
          (mode) => [role, mode] as const,
        ),
      )) {
        // A root is held after its last restart. This law does not say when that is told.
        if (role === "root" && mode === "exhausted") continue;
        const name = Process.Name.make("test" + n + mode + (role ?? ""));
        const id = Process.Id.make(crypto.randomUUID());
        const version = "v" + n;
        const source = { name, id, version, owner, program };
        const pid = Process.Pid.make("pid" + n);
        const life = {
          process: name,
          id,
          journal: name + "#" + id,
          parent,
          program: "task",
          place,
        };
        const append = (tag: string, key: string, data: Schema.JsonObject) =>
          ledger.append(ProcessLedger.streamOf(name), EntryId.make(tag + ":" + key), {
            type: tag,
            body: { _tag: tag, ...data },
          });
        // An earlier process had this name and is released. Its rows say nothing about this one.
        const earlier = Process.Id.make(crypto.randomUUID());
        const old = { ...life, id: earlier, journal: name + "#" + earlier };
        yield* append("starting", earlier, {
          ...old,
          version,
          shutdown: 1,
          request: JSON.stringify([owner, "earlier"]),
          ...(role ? { role } : {}),
        });
        yield* append("started", "old", { ...old, pid: "old" });
        yield* append("exited", "old", { pid: "old", reason: { _tag: "normal" } });
        yield* append("released", earlier, { id: earlier, process: name });
        yield* append("starting", id, {
          ...life,
          version,
          shutdown: 1,
          request: JSON.stringify([owner, mode]),
          ...(role ? { role } : {}),
        });
        yield* ledger.append("journal/" + life.journal, EntryId.make("opened:1"), {
          type: "opened",
          body: { record: { _tag: "opened", count: 1, id: "first" } },
        });
        yield* append("started", pid, { ...life, pid });
        const read = (change: Partial<typeof source> = {}) =>
          ledger
            .transaction((tx) => ({
              read: ProcessLedger.publications(tx, { ...source, ...change }),
            }))
            .pipe(Effect.flatMap((snapshot) => snapshot.read));
        for (const change of [
          { owner: id },
          { id: owner },
          { version: "bad" },
          { program: Program.make("other") },
        ])
          expect(Option.isNone(yield* read(change))).toBe(true);
        const reason = { _tag: "defect", class: "Bad" };
        yield* append("exited", "foreign", { pid: "foreign", reason });
        const events = Effect.map(read(), (value) =>
          Option.getOrThrow(value).events.map((e) => e.event),
        );
        expect(yield* events).toEqual([]);
        if (mode === "taken_over") {
          yield* append(mode, pid, { pid });
          expect(yield* events).toEqual([]);
          continue;
        }
        const down = ["exhausted", "owed", "down", "restart"].includes(mode);
        yield* append(
          "exited",
          pid,
          down ? { pid, down: true, reason } : { pid, reason: { _tag: mode } },
        );
        if (down) {
          expect(yield* events).toEqual([]);
          if (mode === "down") continue;
          if (mode === "exhausted") yield* append("ended", pid, { pid });
          else {
            yield* append("owed", pid, { pid });
            expect(yield* events).toEqual([]);
            if (mode === "owed") continue;
            yield* append("started", "new", { ...life, pid: "new" });
            yield* append("ended", pid, { pid });
            expect(yield* events).toEqual([]);
            yield* append("exited", "new", { pid: "new", reason: { _tag: "shutdown" } });
          }
        }
        // The last row so far is the end of the run. Only a flow waits for its release.
        const end = (yield* entriesOf(remote, ProcessLedger.streamOf(name))).at(-1)!.position;
        const places = Effect.map(read(), (v) =>
          Option.getOrThrow(v).events.map((e) => e.position),
        );
        expect(yield* places).toEqual(role === "flow" ? [] : [end]);
        const { position: release } = yield* append("released", id, { id, process: name });
        expect(yield* places).toEqual([role === "flow" ? release : end]);
        const next = Process.Id.make(crypto.randomUUID());
        yield* append("starting", next, {
          ...life,
          id: next,
          journal: name + "#" + next,
          version,
          shutdown: 1,
          request: JSON.stringify([owner, next]),
        });
        expect(yield* events).toEqual([
          {
            _tag: "ended",
            reason:
              mode === "exhausted" ? reason : { _tag: mode === "restart" ? "shutdown" : mode },
          },
        ]);
      }
    }).pipe(Effect.provide(Memory.layer()), Effect.scoped),
  { arbitrary: { runs: 12 } },
);

for (const earlier of [false, true])
  it.effect.prop(
    "S7 only a flow its host says it holds is told at its last restart, and any other at its release: " +
      (earlier ? "after a spent flow of its name" : "alone on its name"),
    { n: between(1, 999) },
    ({ n }) =>
      Effect.gen(function* () {
        const ledger = yield* Ledger;
        const program: Program.Any = Program.make("task");
        const place = Process.Place.make("test");
        for (const [i, [host, policy, end, told]] of (
          [
            [true, undefined, "spent", "ended"],
            [true, undefined, "stopped", "released"],
            [true, undefined, "finished", "released"],
            [false, undefined, "spent", "released"],
            [false, "hold", "spent", "released"],
            [false, "room", "spent", "released"],
            [false, "hold", "stopped", "released"],
            [false, "hold", "finished", "released"],
            [false, "end", "spent", "released"],
          ] as const
        ).entries()) {
          const name = Process.Name.make("held" + n + "." + i);
          const begin = Effect.fnUntraced(function* (pid: string) {
            const id = Process.Id.make(crypto.randomUUID());
            const life = { process: name, id, journal: name + "#" + id, program: "task", place };
            const append = (tag: string, data: Schema.JsonObject) =>
              ledger.append(ProcessLedger.streamOf(name), EntryId.make(tag + ":" + id), {
                type: tag,
                body: { _tag: tag, ...data },
              });
            yield* append("starting", {
              ...life,
              version: "v1",
              shutdown: 1,
              role: "flow",
              request: JSON.stringify(["app", pid]),
              ...(policy ? { restart: { waits: [], exhaustion: policy } } : {}),
            });
            yield* ledger.append("journal/" + life.journal, EntryId.make("opened:1"), {
              type: "opened",
              body: { record: { _tag: "opened", count: 1, id: "first" } },
            });
            yield* append("started", { ...life, pid });
            return { id, append };
          });
          const down = (pid: string) => ({
            pid,
            down: true,
            reason: { _tag: "defect", class: "Bad" },
            ...(policy ? { decision: { _tag: "stop", delivery: "d", restarts: 0, at: n } } : {}),
          });
          // It ran out of restarts, was stopped and is released. Its rows say nothing about the next.
          if (earlier) {
            const old = yield* begin("old");
            yield* old.append("exited", down("old"));
            yield* old.append("ended", { pid: "old" });
            yield* old.append("closing", { id: old.id, process: name });
            yield* old.append("released", { id: old.id, process: name });
          }
          const pid = "pid" + n;
          const { id, append } = yield* begin(pid);
          const places = ledger
            .transaction((tx) => ({
              read: ProcessLedger.publications(tx, {
                name,
                id,
                version: "v1",
                program,
                held: host,
              }),
            }))
            .pipe(
              Effect.flatMap((snapshot) => snapshot.read),
              Effect.map((view) => Option.getOrThrow(view).events.map((e) => e.position)),
            );
          const own = end === "finished";
          const { position: exited } = yield* append(
            "exited",
            own ? { pid, reason: { _tag: "normal" } } : down(pid),
          );
          expect(yield* places, "exited " + i).toEqual([]);
          if (end === "stopped") yield* append("closing", { id, process: name });
          const ended = own ? exited : (yield* append("ended", { pid })).position;
          expect(yield* places, "held " + i).toEqual(told === "ended" ? [ended] : []);
          // A later stop of the held flow does not move what a reader already heard.
          if (told === "ended") yield* append("closing", { id, process: name });
          const { position: released } = yield* append("released", { id, process: name });
          expect(yield* places, "let go " + i).toEqual([told === "ended" ? ended : released]);
        }
      }).pipe(Effect.provide(Memory.layer()), Effect.scoped),
    { arbitrary: { runs: 12 } },
  );

for (const role of [undefined, "flow"] as const)
  it.effect.prop(
    "S7 a late release of an earlier job never hides or gives the end of the next one: " +
      (role ?? "plain"),
    { n: between(1, 999) },
    ({ n }) =>
      Effect.gen(function* () {
        const ledger = yield* Ledger;
        const program: Program.Any = Program.make("task");
        const place = Process.Place.make("test");
        const name = Process.Name.make("late" + n);
        const read = (id: typeof Process.Id.Type) =>
          ledger
            .transaction((tx) => ({
              read: ProcessLedger.publications(tx, { name, id, version: "v1", program }),
            }))
            .pipe(
              Effect.flatMap((snapshot) => snapshot.read),
              Effect.map((view) =>
                Option.getOrThrow(view).events.map((e) => [e.position, e.event] as const),
              ),
            );
        const append = Effect.fnUntraced(function* (
          tag: string,
          key: string,
          data: Schema.JsonObject,
        ) {
          const { position } = yield* ledger.append(
            ProcessLedger.streamOf(name),
            EntryId.make(tag + ":" + key),
            { type: tag, body: { _tag: tag, ...data } },
          );
          return position;
        });
        const start = Effect.fnUntraced(function* (pid: string) {
          const id = Process.Id.make(crypto.randomUUID());
          const life = { process: name, id, journal: name + "#" + id, program: "task", place };
          yield* append("starting", id, {
            ...life,
            version: "v1",
            shutdown: 1,
            request: JSON.stringify(["app", pid]),
            ...(role ? { role } : {}),
          });
          yield* ledger.append("journal/" + life.journal, EntryId.make("opened:1"), {
            type: "opened",
            body: { record: { _tag: "opened", count: 1, id: "first" } },
          });
          yield* append("started", pid, { ...life, pid });
          return id;
        });
        const old = yield* start("old");
        yield* append("taken_over", "old", { pid: "old" });
        expect(yield* read(old)).toEqual([]);
        const next = yield* start("next");
        expect(yield* read(next), "started").toEqual([]);
        yield* append("released", old, { id: old, process: name });
        expect(yield* read(next), "the old job is released").toEqual([]);
        const reason = { _tag: "normal" };
        const exited = yield* append("exited", "next", { pid: "next", reason });
        const ended = { _tag: "ended", reason };
        expect(yield* read(next), "exited").toEqual(role ? [] : [[exited, ended]]);
        const released = yield* append("released", next, { id: next, process: name });
        expect(yield* read(next), "released").toEqual([[role ? released : exited, ended]]);
        // A takeover is not an ending.
        expect(yield* read(old)).toEqual([]);
      }).pipe(Effect.provide(Memory.layer()), Effect.scoped),
    { arbitrary: { runs: 12 } },
  );

/** One entry for each step, in start order: a plain step, or a flow with this many plain steps of its own. */
const trees: Arbitrary.Arbitrary<Tree> = Arbitrary.all({
  count: between(0, 3),
  steps: Arbitrary.array(pick(["plain", "plain", 0, 1, 2, 3] as const), {
    minLength: 3,
    maxLength: 3,
  }),
}).pipe(Arbitrary.map(({ count, steps }) => steps.slice(0, count)));
type Tree = readonly ("plain" | number)[];
type Ending = "stop" | "kill" | "final";
const runs = { arbitrary: { runs: 24, seed: SEED } };

interface Node {
  readonly name: typeof Process.Name.Type;
  readonly id: typeof Process.Id.Type;
  readonly pid: typeof Process.Pid.Type;
  readonly owner?: typeof Process.Id.Type;
  readonly flow: boolean;
  readonly program: Program.Any;
}

const version = "v1";
const plain = Program.make("plain").pipe(Program.inputs(Schema.Int, () => Effect.void));
const declaration = Program.make("author", {
  args: {},
  outputs: {},
  startup: { actions: [] },
  needs: [],
  inputs: { go: Schema.Struct({ n: Schema.Int }).annotate({ actions: [] }) },
  events: { done: Schema.Struct({ n: Schema.Int }).annotate({ final: true }) },
});
const author = Result.getOrThrow(
  Program.bind({
    declaration,
    implementation: Program.implement(declaration, {
      inputs: { go: ({ n }) => Program.emit(declaration, "done", { n }) },
    }),
  }),
);
const answered = Schema.Struct({
  record: Schema.Struct({
    msg: Schema.Struct({
      _tag: Schema.Literal("step_ok"),
      cmd: Schema.Struct({ id: Schema.String }),
    }),
  }),
});

/** Every stream as it stood at `cut`, for a reader that looked then. */
const upTo = (log: readonly Entry[], cut: number) => ({
  read: (stream: string, after: number) => ({
    entries: log.filter((e) => e.stream === stream && e.revision > after && e.position <= cut),
    next: Option.none(),
  }),
});

const tags = (events: readonly { event: typeof ProcessLedger.Event.Type }[]) =>
  events.map((e) => e.event._tag);
const facts = (log: readonly Entry[], node: Node) =>
  log.filter((e) => e.stream === ProcessLedger.streamOf(node.name));
const releasedOf = (log: readonly Entry[], node: Node) =>
  facts(log, node).find((e) => e.id === "released:" + node.id);
const exitedOf = (log: readonly Entry[], node: Node) =>
  facts(log, node).find((e) => e.id === "exited:" + node.pid);

/** Start the tree on the local registry, each owner before its steps. The plain step at `stuck` never ends. */
const grown = Effect.fnUntraced(function* (root: string, tree: Tree, stuck?: number) {
  const hold = yield* Deferred.make<void>();
  // Traps the shutdown and stays in that step. The test clock never reaches its shutdown time.
  const slow = Program.make("slow").pipe(Program.inputs(Process.Exit, () => Deferred.await(hold)));
  const programs = [plain, slow, author];
  const p = yield* ProcessLedger.recover({
    place,
    programs,
    versions: new Map(programs.map((program) => [program, version])),
  });
  const ledger = yield* Ledger;
  const remote = yield* RemoteLedger;
  const nodes: Node[] = [];
  const start = Effect.fnUntraced(function* (
    name: typeof Process.Name.Type,
    flow: boolean,
    program: (typeof programs)[number],
    parent?: Node,
  ) {
    const { id, pid } = ready(
      yield* p.startChild(
        { name, program, version, ...(flow ? { role: "flow" as const } : {}) },
        { id: name, ...(parent ? { caller: { name: parent.name, pid: parent.pid } } : {}) },
      ),
    );
    const node: Node = {
      name,
      id,
      pid,
      flow,
      program,
      ...(parent ? { owner: parent.id } : {}),
    };
    nodes.push(node);
    return node;
  });
  const top = yield* start(nameOf(root), true, author);
  let leaves = 0;
  for (const [i, inner] of tree.entries()) {
    const flow = inner !== "plain";
    const leaf = () => (leaves++ === stuck ? slow : plain);
    const step = yield* start(nameOf(root + "/" + i), flow, flow ? author : leaf(), top);
    for (let j = 0; flow && j < inner; j++)
      yield* start(nameOf(root + "/" + i + "/" + j), false, leaf(), step);
  }
  const under = (node: Node): readonly Node[] =>
    nodes.filter((n) => n.owner === node.id).flatMap((n) => [n, ...under(n)]);
  const log = Effect.map(
    Effect.forEach(
      nodes.flatMap((n) => [ProcessLedger.streamOf(n.name), "journal/" + n.name + "#" + n.id]),
      (stream) => entriesOf(remote, stream),
    ),
    (streams) => streams.flat().sort((a, b) => a.position - b.position),
  );
  return {
    hold,
    p,
    ledger,
    remote,
    nodes,
    top,
    log,
    under,
    read: (node: Node, before?: number) =>
      ledger
        .transaction((tx) => ({
          view: ProcessLedger.publications(
            tx,
            sourceOf(node),
            before === undefined ? undefined : Position.make(before),
          ),
        }))
        .pipe(
          Effect.flatMap(({ view }) => view),
          Effect.map(Option.getOrThrow),
        ),
    end: (how: Ending) =>
      how === "stop"
        ? Effect.forkScoped(p.terminateChild(top.name, { id: "end" }))
        : how === "kill"
          ? p.exit(top.pid, "kill", { id: "end" })
          : remote.append(InboxLedger.streamOf(top.name), EntryId.make("end"), {
              type: "message",
              body: { _tag: "go", data: { n: 1 } },
            }),
    until: (node: Node, type: "exited" | "released") =>
      untilEffect(
        entriesOf(remote, ProcessLedger.streamOf(node.name)),
        (rows) => rows.some((e) => e.type === type),
        node.name + " " + type,
      ),
  };
});

const sourceOf = ({ name, id, owner, program }: Node) => ({
  name,
  id,
  program,
  version,
  ...(owner ? { owner } : {}),
});

/** What a reader who looks at `cut` is told of a process, or none when it cannot be read yet. */
const seenAt = (log: readonly Entry[], node: Node, cut: number) =>
  ProcessLedger.observation(upTo(log, cut), sourceOf(node)).pipe(
    Effect.map(Option.map((view) => view.events)),
  );
const readAt = (log: readonly Entry[], node: Node, cut: number) =>
  Effect.map(seenAt(log, node, cut), (events) => {
    const first = facts(log, node).find((e) => e.type === "started")!;
    expect(Option.isSome(events), node.name + " is readable once it started").toBe(
      cut >= first.position,
    );
    return Option.getOrElse(events, () => []);
  });

const local = <A, E, R>(use: Effect.Effect<A, E, R>) =>
  Effect.flatMap(RemoteLedger, (remote) => on(remote, use)).pipe(Effect.provide(Memory.layer()));

/** The one place each process's `ended` belongs, taken from the facts alone. */
const due = (log: readonly Entry[], node: Node) =>
  node.flow ? releasedOf(log, node) : exitedOf(log, node);

for (const how of ["stop", "kill"] as const)
  it.effect.prop(
    "PB1 a flow is told as ended once, at its release, after everything under it: " + how,
    { root: goodNames, tree: trees },
    ({ root, tree }) =>
      local(
        Effect.gen(function* () {
          const f = yield* grown(root, tree);
          yield* f.end(how);
          yield* f.until(f.top, "released");
          const log = yield* f.log;
          const told: { node: Node; position: number; line: string }[] = [];
          for (const node of f.nodes) {
            const view = yield* f.read(node);
            for (const { position, revision, event } of view.events) {
              const row = log.find((e) => e.position === position)!;
              expect(row.revision).toBe(revision);
              told.push({ node, position, line: node.name + " " + row.id.split(":")[0] });
              const reason = { _tag: how === "kill" && node === f.top ? "killed" : "shutdown" };
              expect(event, node.name).toEqual({ _tag: "ended", reason });
            }
          }
          told.sort((a, b) => a.position - b.position);
          // Cleanup ends the last start first, and each flow only after all it started.
          const order = (node: Node): string[] => [
            ...f.nodes
              .filter((n) => n.owner === node.id)
              .toReversed()
              .flatMap(order),
            node.name + (node.flow ? " released" : " exited"),
          ];
          expect(told.map((t) => t.line)).toEqual(order(f.top));
        }),
      ),
    runs,
  );

for (const how of ["stop", "kill"] as const)
  it.effect.prop(
    "PB1 at no saved position is a flow told as ended while anything under it holds its name: " +
      how,
    { root: goodNames, tree: trees },
    ({ root, tree }) =>
      local(
        Effect.gen(function* () {
          const f = yield* grown(root, tree);
          yield* f.end(how);
          yield* f.until(f.top, "released");
          const log = yield* f.log;
          for (const { position: cut } of log)
            for (const node of f.nodes) {
              const holding = [...f.under(node), node].filter((n) => {
                const start = facts(log, n).find((e) => e.type === "starting")!;
                return start.position <= cut && releasedOf(log, n)!.position > cut;
              });
              const events = yield* readAt(log, node, cut);
              if (node.flow && holding.length)
                expect(
                  tags(events),
                  node.name + " told while " + holding[0]!.name + " holds",
                ).toEqual([]);
              expect(events.length, node.name + " at " + cut).toBe(
                due(log, node)!.position <= cut ? 1 : 0,
              );
              const before = yield* f.read(node, cut);
              expect(before.events.length, node.name + " before " + cut).toBe(
                due(log, node)!.position < cut ? 1 : 0,
              );
            }
        }),
      ),
    runs,
  );

it.effect.prop(
  "PB1 a flow whose cleanup never finishes has no ended, and neither has the step that holds it",
  {
    root: goodNames,
    tree: trees,
    at: between(0, 8),
    how: pick(["stop", "kill"] as const),
  },
  ({ root, tree, at, how }) =>
    local(
      Effect.gen(function* () {
        // At least one step can hold. Its place is drawn over every plain step at either level.
        const steps: Tree = tree.some((t) => t === "plain" || t > 0) ? tree : [...tree, "plain"];
        const count = steps.reduce<number>((n, t) => n + (t === "plain" ? 1 : t), 0);
        const f = yield* grown(root, steps, at % count);
        yield* f.end(how);
        const stuck = f.nodes.find((n) => n.program !== plain && !n.flow)!;
        yield* untilEffect(
          Effect.map(f.log, (log) => facts(log, stuck)),
          (rows) => rows.some((e) => e.type === "closing"),
          "the slow step was asked",
        );
        yield* f.until(f.top, "exited");
        const log = yield* f.log;
        const end = log.at(-1)!.position;
        const above = f.nodes.filter((n) => f.under(n).includes(stuck));
        expect(above.length).toBe(stuck.owner === f.top.id ? 1 : 2);
        for (const node of [...above, stuck])
          expect(tags(yield* readAt(log, node, end)), node.name).toEqual([]);
        // The rest reads as the facts say: ended after the holder, still live before it.
        for (const node of f.nodes)
          expect((yield* readAt(log, node, end)).length, node.name).toBe(due(log, node) ? 1 : 0);
        yield* Deferred.succeed(f.hold, undefined);
        yield* f.until(f.top, "released");
        const after = yield* f.log;
        for (const node of f.nodes)
          expect(
            (yield* readAt(after, node, after.at(-1)!.position)).map((e) => e.position),
            node.name,
          ).toEqual([due(after, node)!.position]);
      }),
    ),
  runs,
);

it.effect.prop(
  "PB1 a flow that ends with its own final event is told by that event alone, at its saved answer",
  { root: goodNames, tree: trees },
  ({ root, tree }) =>
    local(
      Effect.gen(function* () {
        const f = yield* grown(root, tree);
        yield* f.end("final");
        yield* f.until(f.top, "released");
        const log = yield* f.log;
        const answer = log.find(
          (e) =>
            e.stream === "journal/" + f.top.name + "#" + f.top.id &&
            Schema.is(answered)(e.body) &&
            e.body.record.msg.cmd.id === "end",
        )!;
        expect(answer.position).toBeLessThan(exitedOf(log, f.top)!.position);
        for (const { position: cut } of log) {
          const events = yield* seenAt(log, f.top, cut);
          // An answer a live process has yet to apply is not readable on its own.
          if (cut >= exitedOf(log, f.top)!.position)
            expect(Option.getOrThrow(events).map((e) => [e.position, e.event])).toEqual([
              [answer.position, { _tag: "ending", name: "done", data: { n: 1 } }],
            ]);
        }
      }),
    ),
  runs,
);

it.effect("PB1 the draws reach no step to three steps, a flow inside a flow and both holders", () =>
  Effect.gen(function* () {
    const drawn = yield* Arbitrary.sampleEffect(trees, { seed: SEED, count: 24 });
    expect(new Set(drawn.map((t) => t.length))).toEqual(new Set([0, 1, 2, 3]));
    expect(new Set(drawn.flat())).toEqual(new Set(["plain", 0, 1, 2, 3]));
    expect(drawn.some((t) => t.includes("plain") && t.some((s) => s !== "plain"))).toBe(true);
  }),
);

// PF1. Plants: read the registration, which still says that the process lives; or take any answered step for the last one.
it.effect.prop(
  "PF1 property: a process is finishing from the save of the step that finishes it, before its exit is saved, and not while it lives or after a step that does not finish",
  { drawn: goodNames, before: between(0, 12) },
  ({ drawn, before }) =>
    Effect.gen(function* () {
      const ledger = yield* RemoteLedger;
      const exits = yield* Deferred.make<void>();
      const name = nameOf(drawn);
      const desk = Program.make("desk").pipe(
        Program.inputs(Schema.Boolean, (last) => (last ? Process.finish : Effect.void)),
      );
      const held = RemoteLedger.of({
        ...ledger,
        append: (stream, id, entry, options) =>
          Effect.andThen(
            entry.type === "exited" ? Deferred.await(exits) : Effect.void,
            ledger.append(stream, id, entry, options),
          ),
      });
      const local = yield* Ledger;
      yield* on(
        held,
        Effect.gen(function* () {
          const p = yield* ProcessLedger.recover({ place, programs: [desk] });
          // A failed run must still let its process end.
          yield* Effect.addFinalizer(() => Deferred.succeed(exits, undefined));
          const { id } = ready(yield* p.startChild({ name, program: desk }, { id: "desk" }));
          const journal = name + "#" + id;
          const finishing = local.transaction((tx) => ProcessLedger.finishing(tx, journal));
          const answers = Effect.map(
            entriesOf(ledger, "journal/" + journal),
            (all) =>
              all.filter((row) => JSON.stringify(row.body).includes('"_tag":"step_ok"')).length,
          );
          expect(yield* finishing, "no step yet").toBe(false);
          for (let n = 1; n <= before; n++) {
            yield* p.send(name, false, { id: "go" + n });
            yield* untilEffect(answers, (all) => all === n, "step " + n);
            expect(yield* finishing, "after step " + n).toBe(false);
          }
          yield* p.send(name, true, { id: "last" });
          yield* untilEffect(finishing, (is) => is, "the step that finishes it is saved");
          const facts = yield* entriesOf(ledger, ProcessLedger.streamOf(name));
          expect(facts.map((row) => row.type)).toEqual(["starting", "started"]);
          yield* Deferred.succeed(exits, undefined);
          yield* untilEffect(
            entriesOf(ledger, ProcessLedger.streamOf(name)),
            (all) => all.some((row) => row.type === "released"),
            "released",
          );
          expect(yield* finishing, "after its exit too").toBe(true);
        }),
      );
    }).pipe(Effect.provide(Memory.layer()), Effect.scoped),
  { arbitrary: { runs: 8, seed: SEED } },
);

const answer = (finish?: boolean) => ({
  record: {
    _tag: "message",
    msg: { _tag: "step_ok", value: { writes: {}, ...(finish !== undefined && { finish }) } },
  },
});
/** Rows a journal holds after an answered step, and rows that only look like its answer. */
const others = [
  { record: { _tag: "applied", state: {} } },
  { record: { _tag: "confirmed", event: {} } },
  { record: { _tag: "message", msg: { _tag: "input", value: { finish: true } } } },
  { record: { _tag: "applied", msg: { _tag: "step_ok", value: { finish: true } } } },
];

// PF2. Plants: look at the last few rows alone; stop one row before the journal's start; take a row that is no answer; or read it all each time.
it.effect.prop(
  "PF2 property: the last answered step alone says whether a process is finishing, however many rows came after it, and the read starts at the journal's end and goes back no further than it must",
  { shift: between(0, 3), last: pick(["finishes", "goes on", "says nothing"]) },
  ({ shift, last }) =>
    Effect.gen(function* () {
      const finish = last === "says nothing" ? undefined : last === "finishes";
      const ledger = yield* Ledger;
      for (const before of [0, 1, 200])
        for (const after of [0, 1, 6, 7, 8, 9, 14, 15, 16, 17, 30, 31, 32, 33, 62, 63, 64, 65]) {
          const journal = "at" + before + "." + after;
          // Every step before the last one says the opposite.
          const rows = [
            ...Array.from({ length: before }, () => answer(finish !== true)),
            answer(finish),
            ...Array.from({ length: after }, (_, i) => others[(i + shift) % others.length]!),
          ];
          yield* ledger.transaction((tx) => {
            for (const [i, body] of rows.entries())
              Result.getOrThrow(
                tx.append("journal/" + journal, EntryId.make("r" + i), { type: "row", body }),
              );
          });
          let read = 0;
          const found = yield* ledger.transaction((tx) =>
            ProcessLedger.finishing(
              {
                head: tx.head,
                read: (stream, from, options) => {
                  const page = tx.read(stream, from, options);
                  read += page.entries.length;
                  return page;
                },
              },
              journal,
            ),
          );
          expect(found, journal).toBe(finish === true);
          expect(read, journal).toBeLessThanOrEqual(Math.max(8, 4 * (after + 1)));
        }
      const none = ledger.transaction((tx) => ProcessLedger.finishing(tx, "none"));
      expect(yield* none, "an empty journal").toBe(false);
      for (const [i, body] of others.entries())
        yield* ledger.append("journal/unanswered", EntryId.make("r" + i), { type: "row", body });
      const unanswered = ledger.transaction((tx) => ProcessLedger.finishing(tx, "unanswered"));
      expect(yield* unanswered, "no step answered").toBe(false);
    }).pipe(Effect.provide(Memory.layer()), Effect.scoped),
  { arbitrary: { runs: 6, seed: SEED } },
);

// Plant: take the bare end of a refused step from every program, and a program that goes on after a failure is read as ended.
it.effect("S7 the end of a refused step counts only for a program that answers once", () =>
  local(
    Effect.gen(function* () {
      const made = (events: Program.Declaration["events"]) => {
        const declaration = Program.make("asker", {
          args: {},
          outputs: {},
          startup: { actions: [] },
          needs: [],
          inputs: { go: Schema.Int.annotate({ actions: [] }) },
          events,
        });
        const implementation = Program.implement(declaration, {
          inputs: { go: () => Effect.fail(new Program.Refused({ reason: "denied" })) },
        });
        return Result.getOrThrow(Program.bind({ declaration, implementation }));
      };
      const done = Schema.Int.annotate({ final: true });
      const once = made({ done });
      const p = yield* ProcessLedger.recover({
        place,
        programs: [once],
        versions: new Map([[once, version]]),
      });
      const name = nameOf("asker");
      const { id } = ready(yield* p.startChild({ name, program: once, version }, { id: "start" }));
      const ledger = yield* Ledger;
      const remote = yield* RemoteLedger;
      yield* p.send(name, { _tag: "go", data: 1 }, { id: "go" });
      yield* untilEffect(
        entriesOf(remote, ProcessLedger.streamOf(name)),
        (rows) => rows.some((e) => e.type === "released"),
        "the refused job is over",
      );
      const read = (program: Program.Any) =>
        ledger
          .transaction((tx) => ({
            view: ProcessLedger.publications(tx, { name, id, version, program }),
          }))
          .pipe(Effect.flatMap(({ view }) => view));
      expect(Option.getOrThrow(yield* read(once)).events.map((e) => e.event)).toEqual([
        { _tag: "ended", reason: { _tag: "defect", class: "Refused" } },
      ]);
      // The end is bare. One that says more proves nothing, so no reason can reach a reader this way.
      const altered = ledger
        .transaction((tx) => ({
          view: ProcessLedger.publications(
            {
              ...tx,
              read: (stream, after) => {
                const page = tx.read(stream, after);
                const entries = page.entries.map((entry) => ({
                  ...entry,
                  body: Schema.decodeUnknownSync(Schema.Json)(
                    JSON.parse(
                      JSON.stringify(entry.body).replaceAll(
                        '"class":"Refused"',
                        '"class":"denied"',
                      ),
                    ),
                  ),
                }));
                return { ...page, entries };
              },
            },
            { name, id, version, program: once },
          ),
        }))
        .pipe(Effect.flatMap(({ view }) => view));
      expect(yield* altered).toEqual(Option.none());
      // The same record under a declaration that goes on after a failure, or has no event, proves nothing.
      for (const events of [{ done, tick: Schema.Int }, {}])
        expect(yield* read(made(events))).toEqual(Option.none());
    }).pipe(Effect.scoped),
  ),
);
