// Lines that meet at a borrowed process: loops across scripts, scripts inside scripts, and every form a line can have.
import { expect, it } from "@effect/vitest";
import { Arbitrary, Effect, Schema } from "effect";

import { type Chain, type To, type World, world } from "./BorrowedLines.test-support.ts";
import { read } from "./Send.test-support.ts";
import { depth, draws } from "./Tree.test-support.ts";

const times = { ...depth, timeout: 240_000 };
/** Whatever `x` confirms, `y` is told, which confirms it. The step is there because a script needs one. */
const pass = (then = "") => `from ./tickets use sync_log
use @x
use @y
sync_log as log
@x: synced -> @y.synced${then}`;
/** Whatever `x` confirms, the script says itself, through a step: no script says a role's own word. */
const heard = (then = "") => `from ./tickets use sync_log, relay
use @x
sync_log as log
relay as r
@x: synced -> @r.pass${then}
@r: passed -> told`;
/** A limit, with somewhere for the words above it. */
const capped = " max 2 then -> @log.confirm";
const roles = { x: "provider", y: "provider", provider: "provider", source: "hearing" };
const loops = "An automatic loop can run without a limit.";
const advice = " A line typed in a room is part of it. There, disconnect takes a line out.";
const listening = "os/borrowed-lines";

// B13. Plants: check a script alone, without the ones that run; or count one that has ended.
it.effect.prop(
  "B13 property: a start whose lines make a loop with those of running scripts is refused and saves nothing, whichever comes last, until one of the others has ended",
  { ...draws, size: Arbitrary.schema(Schema.Literals([2, 3])) },
  ({ size, ...draw }) =>
    Effect.gen(function* () {
      const f = yield* world(draw, { pass: pass(), capped: pass(capped) }, [], roles);
      const providers = [];
      for (let i = 0; i < 4; i++) providers.push(yield* f.serve("p" + i, "provider"));
      const actors = Object.fromEntries(providers.map((one, i) => ["p" + i, one]));
      const at = (i: number) => (i + draw.word) % size;
      const line = (i: number, program = "pass") =>
        `${program} with { x: @p${at(i)}, y: @p${at(i + 1)} } as job${i}`;
      const jobs: To[] = [];
      for (let i = 0; i < size - 1; i++) jobs.push(yield* f.start(line(i), actors));
      yield* f.still;
      const rows = (yield* read(f.ledger)).length;
      const last = line(size - 1);
      const reply = yield* f.type(last, actors);
      expect(reply).toMatchObject({ _tag: "refused", fault: { code: "cycle" } });
      expect((yield* read(f.ledger)).length).toBe(rows);
      // To another process it makes no loop, and neither does a line with a limit.
      yield* f.start(`pass with { x: @p${at(size - 1)}, y: @p3 } as apart`, actors);
      if (draw.order) yield* f.start(line(size - 1, "capped").replace("job", "capped"), actors);
      yield* f.end(jobs[draw.id % jobs.length]!);
      yield* f.ended(jobs[draw.id % jobs.length]!);
      yield* f.start(last, actors);
    }).pipe(Effect.scoped),
  times,
);

// B13. Plant: ask only at the prompt, and both run.
it.effect.prop(
  "B13 property: of two scripts that make a loop together and were accepted at once, one runs and the other ends before any step starts",
  draws,
  (draw) =>
    Effect.gen(function* () {
      const f = yield* world(draw, { pass: pass() }, [], roles);
      const actors = {
        one: yield* f.serve("one", "provider"),
        two: yield* f.serve("two", "provider"),
      };
      // The room's program is there from its first job on.
      yield* f.start("sync_tickets with { provider: @one } as first", actors);
      yield* f.still;
      const there = yield* f.stopAt({ at: "step", side: "before", of: yield* f.room });
      for (const line of [
        "pass with { x: @one, y: @two } as a",
        "pass with { x: @two, y: @one } as b",
      ])
        expect((yield* f.type(line, actors))._tag).toBe("accepted");
      yield* there;
      yield* f.revive;
      const jobs = [yield* f.job(2), yield* f.job(3)];
      yield* f.still;
      const over = [];
      for (const job of jobs) if (yield* f.over(job)) over.push(job);
      expect(over).toHaveLength(1);
      expect(yield* f.children(over[0]!)).toEqual([]);
      expect(yield* f.reasons(over[0]!)).toContain("BindingRefused");
      expect(yield* read(f.ledger, listening)).toHaveLength(2);
    }).pipe(Effect.scoped),
  times,
);

// B13. Plants: name the other job always; or ask only the person behind the line, and not their agent.
it.effect.prop(
  "B13 property: the refusal names the other job and its room only when everyone behind the line may read that room",
  draws,
  (draw) =>
    Effect.gen(function* () {
      const f = yield* world(
        draw,
        {
          pass: pass(),
          // A person can stop the outermost script, so that is the one it names.
          outer: `from . use pass\nuse @x\nuse @y\npass as p`,
        },
        [],
        roles,
      );
      const shut = "shut" + draw.id;
      yield* f.add("public", shut, shut, "own");
      for (const relation of ["reader", "writer", "user"]) yield* f.grant(shut, relation, f.me);
      const actors = {
        one: yield* f.serve("one", "provider"),
        two: yield* f.serve("two", "provider"),
      };
      yield* f.start(
        `${draw.order ? "outer" : "pass"} with { x: @one, y: @two } as tracker`,
        actors,
        {
          by: f.owner,
          path: "/public/" + shut,
        },
      );
      yield* f.still;
      const agent = yield* f.summon;
      const both: Chain = [agent, ...f.guest];
      const says = Effect.fnUntraced(function* (by: Chain) {
        const reply = yield* f.type("pass with { x: @two, y: @one } as mine", actors, { by });
        if (reply._tag !== "refused") return yield* Effect.die(new Error(JSON.stringify(reply)));
        expect(reply.fault.code).toBe("cycle");
        return reply.fault.explanation;
      });
      const hidden = `${loops} Another running job shares @x.`;
      const named = `${loops} Another running job shares @x: @tracker in /public/${shut}.`;
      expect(yield* says(f.guest)).toBe(hidden);
      expect(yield* says(both)).toBe(hidden);
      yield* f.grant(shut, "reader", f.them);
      expect(yield* says(f.guest)).toBe(named);
      expect(yield* says(both)).toBe(hidden);
      yield* f.grant(shut, "agentReader", "agent:" + encodeURIComponent(agent.id));
      expect(yield* says(both)).toBe(named);
    }).pipe(Effect.scoped),
  times,
);

/** A step that says each word it is told, and scripts whose lines join two of them, or one of them and whoever hears the script. */
const joins = {
  holds: `from ./tickets use own_provider
own_provider as p
@p: synced -> a
@p: failed -> b
@p: answer -> c
@p: closed -> d`,
  pass: pass(),
  passes: pass(capped),
  tell: heard(),
  tells: heard(capped),
  hears: `from ./tickets use relay
use @provider
relay as r
@provider: synced -> @r.pass
@r: passed -> heard`,
  returns: `from ./tickets use sync_log
use @source
use @provider
sync_log as log
@source: heard -> @provider.synced`,
  // It only writes down what the script it was lent says.
  logs: `from ./tickets use sync_log
use @source
use @x
use @y
sync_log as log
@source: heard -> @log.confirm
@x: synced -> @y.synced`,
};
type Reply = Effect.Success<ReturnType<World["type"]>>;
/** One line that carries each word from one process to the next. A `tell` is a script's line to its own event, which a typed line can hear. */
interface Arc {
  readonly kind: "pass" | "tell" | "typed";
  readonly from: string;
  readonly to: string;
}
type Kind = "pass" | "typed" | "heard";
const typedLoop = "not connected · this can repeat without an end. Add a limit, such as max 1.";
/** The arcs of one ring of steps, in the order they come to stand. A script is there before a typed line hears it. */
const ringOf = (kinds: readonly Kind[], turn: number) => {
  const arcs = kinds.flatMap((kind, i): Arc[] => {
    const [from, to, job] = ["p" + i, "p" + ((i + 1) % kinds.length), "job" + i];
    return kind === "heard"
      ? [
          { kind: "tell", from, to: job },
          { kind: "typed", from: job, to },
        ]
      : [{ kind, from, to }];
  });
  const at = turn % arcs.length;
  const order = [...arcs.slice(at), ...arcs.slice(0, at)];
  const late = order.at(-1)!.kind === "tell" ? order.pop() : undefined;
  return late ? [late, ...order] : order;
};
/** Whether these arcs carry a word from one process to another. */
const leads = (arcs: readonly Arc[], from: string, to: string): boolean => {
  const seen = new Set([from]);
  for (const at of seen) for (const arc of arcs) if (arc.from === at) seen.add(arc.to);
  return seen.has(to);
};
type Draw = Parameters<typeof world>[0];
/** A room with that many steps, and what a law does with the lines between them. */
const ring = Effect.fnUntraced(function* (draw: Draw, size: number) {
  const f = yield* world(draw, joins, [], roles);
  const room = "ring" + draw.id;
  yield* f.add("public", room, room, "own");
  for (const who of [f.me, f.them])
    for (const relation of ["reader", "writer", "user"]) yield* f.grant(room, relation, who);
  const path = "/public/" + room;
  const wires = f.wires(room);
  const steps: Record<string, To> = {};
  for (const name of ["sink", ...Array.from({ length: size }, (_, i) => "p" + i)])
    steps[name] = yield* f.start("own_provider as " + name, {}, { path });
  const spell = ({ kind, from, to }: Arc, limit: boolean) => {
    if (kind === "typed")
      return `@${from}: ${from.startsWith("job") ? "told" : "synced"} -> @${to}.synced${limit ? " max 2 then -> @sink.failed" : ""}`;
    return kind === "pass"
      ? `${limit ? "passes" : "pass"} with { x: @${from}, y: @${to} } as from_${from}`
      : `${limit ? "tells" : "tell"} with { x: @${from} } as ${to}`;
  };
  /** Type the words that take this line out. */
  const cut = (arc: Arc, by: Chain) => f.type("disconnect " + spell(arc, false), {}, { by, path });
  /** Type one line. */
  const put = (arc: Arc, { limit = false, by = f.owner }: { limit?: boolean; by?: Chain } = {}) =>
    f.type(spell(arc, limit), {}, { by, path });
  const count = Effect.map(
    Effect.all([wires, read(f.ledger, listening), read(f.ledger, "os/steps")]),
    (all) => all.map((rows) => rows.length),
  );
  /** A line that would close the ring is refused at the prompt, in the words of its kind, and saves nothing. */
  const refuses = Effect.fnUntraced(function* (arc: Arc, others: readonly Arc[]) {
    const before = yield* count;
    const reply = yield* put(arc);
    const fault = { code: "cycle" };
    expect(reply, JSON.stringify([arc, others])).toMatchObject({ _tag: "refused", fault });
    if (reply._tag !== "refused") return;
    const { explanation } = reply.fault;
    if (arc.kind === "typed") expect(explanation).toBe(typedLoop);
    // A typed line is no job that somebody could stop.
    else if (others.every(({ kind }) => kind === "typed")) expect(explanation).toBe(loops + advice);
    else {
      expect(explanation).toContain(loops + " Another running job");
      expect(explanation).toMatch(/: @\w+ in \/public\/ring\d+\.$/u);
    }
    expect(yield* count).toEqual(before);
  });
  /** A line that is taken comes to stand: its script listens, or the room says it is connected. */
  const stands = Effect.fnUntraced(function* (arc: Arc, reply: Reply) {
    expect(reply, JSON.stringify([arc, reply])).toMatchObject({ _tag: "accepted" });
    const job = arc.kind === "typed" ? undefined : yield* f.last;
    yield* f.still;
    const wire = (yield* wires).at(-1);
    if (job) expect(yield* f.over(job), JSON.stringify(arc)).toBe(false);
    else expect(wire, JSON.stringify(arc)).toMatchObject({ _tag: "connected" });
    return { arc, job, number: wire?.number ?? 0 };
  });
  /** A word said by one step reaches every other one, and then all is quiet. */
  const carries = Effect.fnUntraced(function* (from: string) {
    yield* f.tell(steps[from]!, "synced", 7, f.owner);
    yield* f.still;
    for (const [name, step] of Object.entries(steps))
      if (name !== "sink") expect((yield* f.said(step)).length, name).toBeGreaterThan(0);
  });
  return { f, room, path, wires, steps, cut, put, refuses, stands, carries };
});
const links = (size: number) =>
  Arbitrary.schema(
    Schema.Array(Schema.Literals(["pass", "typed", "heard"])).check(
      Schema.isMinLength(size),
      Schema.isMaxLength(size),
    ),
  );
const endings = ["a limit on the last", "an earlier limit", "one is gone"] as const;

// B13. Plants: leave the typed lines out of a script's check, or the scripts out of a room's; or look at the neighbors of a line only.
for (const size of [2, 3, 4])
  it.effect.prop(
    `B13 property: in a ring of ${size} steps, joined by lines of scripts and lines typed in the room, exactly the line that closes it without a limit is refused, and what stands goes on`,
    { ...draws, kinds: links(size), ending: Arbitrary.schema(Schema.Literals(endings)) },
    ({ kinds, ending, ...draw }) =>
      Effect.gen(function* () {
        // Both kinds of line are in the ring, so neither check alone sees it.
        const mixed = kinds.every((kind) => kind === kinds[0])
          ? kinds.with(0, kinds[0] === "typed" ? "pass" : "typed")
          : kinds;
        const { f, room, put, refuses, stands, carries } = yield* ring(draw, size);
        const order = ringOf(mixed, draw.word);
        const last = order.at(-1)!;
        const before = order.slice(0, -1);
        const odd = draw.id % before.length;
        const stood = [];
        for (const [i, arc] of before.entries()) {
          expect(leads(before.slice(0, i), arc.to, arc.from)).toBe(false);
          const mine = i === odd;
          const limit = mine && ending === "an earlier limit";
          const by = mine && ending === "one is gone" ? f.guest : f.owner;
          stood.push(yield* stands(arc, yield* put(arc, { limit, by })));
        }
        expect(leads(before, last.to, last.from)).toBe(true);
        if (ending !== "an earlier limit") {
          yield* refuses(last, before);
          // Whichever kind of line comes last, it is the one that is refused.
          if (last.from.startsWith("p"))
            yield* refuses({ ...last, kind: last.kind === "typed" ? "pass" : "typed" }, before);
        }
        let from = "p0";
        if (ending === "one is gone") {
          const { arc, job, number } = stood[odd]!;
          if (job) {
            yield* f.end(job);
            yield* f.ended(job);
          } else if (draw.order) yield* f.unwire(number, room);
          // Whoever typed it may not use the room any more.
          else yield* f.grant(room, "user", f.them, "Delete");
          from = arc.to.startsWith("p") ? arc.to : order.find((one) => one.from === arc.to)!.to;
        }
        yield* stands(last, yield* put(last, { limit: ending === "a limit on the last" }));
        yield* carries(from);
      }).pipe(Effect.scoped),
    times,
  );

// B13. Plants: say that another job shares a process when only typed lines are in the way; or count a typed line that was removed.
it.effect.prop(
  "B13 property: a script that a typed line alone stands in the way of is refused without a word of another job, though one runs beside it, and runs once the line is removed",
  draws,
  (draw) =>
    Effect.gen(function* () {
      const { f, room, wires, put, refuses, stands, carries } = yield* ring(draw, 2);
      const typed = { kind: "typed", from: "p1", to: "p0" } as const;
      const script = { kind: "pass", from: "p0", to: "p1" } as const;
      // This script shares a process, and the loop does not need it.
      const beside = { kind: "tell", from: "p0", to: "job" } as const;
      yield* stands(beside, yield* put(beside));
      yield* stands(typed, yield* put(typed));
      yield* refuses(script, [typed]);
      yield* f.unwire((yield* wires).at(-1)!.number, room);
      yield* stands(script, yield* put(script));
      yield* carries("p0");
    }).pipe(Effect.scoped),
  times,
);

// B13. Plant: blame a typed line for a loop that the script's own lines make.
it.effect.prop(
  "B13 property: a script whose own lines make a loop is refused without a word of a typed line or another job, though both stand beside it",
  draws,
  (draw) =>
    Effect.gen(function* () {
      const { put, stands } = yield* ring(draw, 2);
      const beside = [
        { kind: "tell", from: "p0", to: "job" },
        { kind: "typed", from: "p0", to: "p1" },
      ] as const;
      for (const arc of draw.order ? beside : beside.toReversed())
        yield* stands(arc, yield* put(arc));
      // One process under both roles.
      expect(yield* put({ kind: "pass", from: "p0", to: "p0" })).toMatchObject({
        _tag: "refused",
        fault: { code: "cycle", explanation: loops },
      });
    }).pipe(Effect.scoped),
  times,
);

// B13. Plant: take any fault of the lines without one job for the loop.
it.effect.prop(
  "B13 property: a loop through a script that a start is lent is told by that script's name, and as one through a typed line only when one is in it",
  draws,
  (draw) =>
    Effect.gen(function* () {
      const { f, path, room, put, stands } = yield* ring(draw, 2);
      const at = { by: f.owner, path };
      yield* f.start("hears with { provider: @p0 } as one", {}, at);
      yield* f.still;
      const line = { kind: "typed", from: "p0", to: "p1" } as const;
      const other = { kind: "pass", from: "p1", to: "p0" } as const;
      if (draw.order) yield* stands(line, yield* put(line));
      expect(
        yield* f.type("returns with { source: @one, provider: @p0 } as x", {}, at),
      ).toMatchObject({
        _tag: "refused",
        fault: {
          code: "cycle",
          explanation: `${loops} Another running job shares @provider: @one in /public/${room}.`,
        },
      });
      if (!draw.order) yield* stands(line, yield* put(line));
      expect(yield* put(other)).toMatchObject({
        _tag: "refused",
        fault: { code: "cycle", explanation: loops + advice },
      });
    }).pipe(Effect.scoped),
  times,
);

// B13. Plants: keep a script that was lent out of the question who is in the loop; or read the lines without it as if it had none before.
for (const kind of ["typed", "pass"] as const)
  it.effect.prop(
    `B13 property: a loop through ${kind === "typed" ? "a typed line" : "a running job"} is told as that, and not by a script that the start is lent and that has no part in it`,
    draws,
    (draw) =>
      Effect.gen(function* () {
        const { f, path, room, put, stands } = yield* ring(draw, 3);
        const at = { by: f.owner, path };
        const innocent = Effect.andThen(
          f.start("hears with { provider: @p2 } as innocent", {}, at),
          f.still,
        );
        const closes = { kind, from: "p1", to: "p0" } as const;
        if (draw.order) yield* innocent;
        yield* stands(closes, yield* put(closes));
        if (!draw.order) yield* innocent;
        const line = "logs with { source: @innocent, x: @p0, y: @p1 } as mine";
        expect(yield* f.type(line, {}, at)).toMatchObject({
          _tag: "refused",
          fault: {
            code: "cycle",
            explanation:
              kind === "typed"
                ? loops + advice
                : `${loops} Another running job shares @x: @from_p1 in /public/${room}.`,
          },
        });
      }).pipe(Effect.scoped),
    times,
  );

// B13. Plant: count a line that was taken out, in a check or after the host opens again.
it.effect.prop(
  "B13 property: a typed line that a person takes out with disconnect stands in no script's way any more, and nothing brings it back, also after the host opens again",
  { ...draws, revived: Arbitrary.schema(Schema.Literals(["before", "after"])) },
  ({ revived, ...draw }) =>
    Effect.gen(function* () {
      const { f, steps, cut, put, refuses, stands, carries } = yield* ring(draw, 2);
      const typed = { kind: "typed", from: "p1", to: "p0" } as const;
      const script = { kind: "pass", from: "p0", to: "p1" } as const;
      yield* stands(typed, yield* put(typed));
      yield* refuses(script, [typed]);
      // Whoever connected it, anybody who may use the room takes it out.
      expect(yield* cut(typed, f.guest)).toMatchObject({ _tag: "accepted" });
      yield* f.still;
      if (revived === "before") yield* f.revive;
      yield* stands(script, yield* put(script));
      if (revived === "after") yield* f.revive;
      yield* carries("p0");
      yield* f.tell(steps.p1!, "synced", 8, f.owner);
      yield* f.still;
      const said = (name: string) =>
        Effect.map(f.said(steps[name]!), (all) => all.map(({ update }) => update));
      expect(yield* said("p0")).toEqual([7]);
      expect(yield* said("p1")).toEqual([7, 8]);
    }).pipe(Effect.scoped),
  times,
);

// B13. Plant: ask only at the prompt, and both stand.
it.effect.prop(
  "B13 property: of a script and a typed line that close a ring together and were accepted at once, one stands and the other is refused by the project",
  { ...draws, third: Arbitrary.schema(Schema.Literals(["none", "pass", "typed"])) },
  ({ third, ...draw }) =>
    Effect.gen(function* () {
      const kinds: readonly Kind[] = ["pass", "typed", ...(third === "none" ? [] : [third])];
      const { f, room, wires, steps, put, stands } = yield* ring(draw, kinds.length);
      const [script, typed, ...rest] = ringOf(kinds, 0);
      for (const arc of rest) yield* stands(arc, yield* put(arc));
      const there = yield* f.stopAt({ at: "step", side: "before", of: yield* f.flowIn(room) });
      for (const arc of draw.order ? [script!, typed!] : [typed!, script!])
        expect((yield* put(arc))._tag).toBe("accepted");
      yield* there;
      yield* f.revive;
      const job = yield* f.last;
      yield* f.still;
      const over = yield* f.over(job);
      expect((yield* wires).at(-1)).toMatchObject(
        over ? { _tag: "connected" } : { _tag: "refused", reason: "cycle" },
      );
      if (over) {
        expect(yield* f.children(job)).toEqual([]);
        expect(yield* f.reasons(job)).toContain("BindingRefused");
      }
      yield* f.tell(steps.p0!, "synced", 7);
      yield* f.still;
    }).pipe(Effect.scoped),
  times,
);

// B13. Plant: read every script that listens, whether or not it shares a process.
it.effect.prop(
  "B13 property: a typed line reads nothing of a script that shares no process with it",
  draws,
  (draw) =>
    Effect.gen(function* () {
      const { f, steps, put, stands } = yield* ring(draw, 4);
      const line = { kind: "typed", from: "p0", to: "p1" } as const;
      const other = { kind: "pass", from: "p2", to: "p3" } as const;
      const { job } = yield* stands(other, yield* put(other));
      f.surveyed.length = 0;
      yield* stands(line, yield* put(line));
      const names = f.surveyed.flat();
      expect(names).toContain("processes/" + steps.p0!.name);
      expect(names.filter((name) => name.includes(job!.name))).toEqual([]);
      expect(names.filter((name) => name.includes(steps.p2!.name))).toEqual([]);
    }).pipe(Effect.scoped),
  times,
);

/** Another room, and two services that scripts of every room can share. */
const apart = Effect.fnUntraced(function* (f: World, id: number) {
  const at = "other" + id;
  yield* f.add("public", at, at, "own");
  for (const relation of ["reader", "writer", "user"]) yield* f.grant(at, relation, f.me);
  const services = {
    one: yield* f.serve("one", "provider"),
    two: yield* f.serve("two", "provider"),
  };
  return [at, services] as const;
});
// B13. Plant: look at the typed lines of the line's own room only, or of the first room a check comes to.
it.effect.prop(
  "B13 property: a ring that goes through typed lines of two rooms and two services is seen from each kind of line, wherever it comes last",
  draws,
  (draw) =>
    Effect.gen(function* () {
      const { f, path, put, refuses, stands } = yield* ring(draw, 2);
      const [there, services] = yield* apart(f, draw.id);
      const far = { by: f.owner, path: "/public/" + there };
      const last = { kind: "typed", from: "p0", to: "p1" } as const;
      if (draw.order) yield* stands(last, yield* put(last));
      const start = (line: string, at: Parameters<World["start"]>[2] = { by: f.owner, path }) =>
        Effect.andThen(f.start(line, services, at), f.still);
      yield* start("pass with { x: @p1, y: @one } as leaves");
      yield* start("own_provider as q0", far);
      yield* start("own_provider as q1", far);
      yield* start("pass with { x: @one, y: @q0 } as over", far);
      expect((yield* f.type("@q0: synced -> @q1.synced", services, far))._tag).toBe("accepted");
      yield* f.still;
      yield* start("pass with { x: @q1, y: @two } as back", far);
      const enters = "pass with { x: @two, y: @p0 } as enters";
      if (draw.order)
        expect(yield* f.type(enters, services, { by: f.owner, path })).toMatchObject({
          _tag: "refused",
          fault: { code: "cycle" },
        });
      else {
        yield* start(enters);
        yield* refuses(last, []);
      }
    }).pipe(Effect.scoped),
  times,
);

// B13. Plants: do not look again when a script began to listen meanwhile; or leave the typed lines out of the check in a script's first turn.
it.effect.prop(
  "B13 property: a room that has read its steps and a script that has not yet listened each see the line that lands before their own",
  draws,
  (draw) =>
    Effect.gen(function* () {
      const { f, path, wires, put, refuses } = yield* ring(draw, 5);
      const [there, services] = yield* apart(f, draw.id);
      const both = { by: f.owner, path };
      yield* f.start("pass with { x: @p1, y: @one } as leaves", services, both);
      yield* f.start("pass with { x: @two, y: @p0 } as enters", services, both);
      yield* f.still;
      // The room holds its answer to the typed line while a script in another room closes the ring.
      const surveyed = yield* f.stopAt({ at: "survey", side: "after", of: "" });
      expect((yield* put({ kind: "typed", from: "p0", to: "p1" }))._tag).toBe("accepted");
      yield* surveyed;
      const first = yield* f.start("pass with { x: @one, y: @two } as first", services, {
        ...both,
        path: "/public/" + there,
      });
      yield* f.child(first.id, 0, there);
      yield* f.go;
      yield* f.still;
      expect((yield* wires).at(-1)).toMatchObject({ _tag: "refused", reason: "cycle" });
      expect(yield* f.over(first)).toBe(false);
      // The script stops short of its record while the typed line closes the ring.
      const short = yield* f.stopAt({ at: "record", side: "before", of: "" });
      const second = yield* f.start("pass with { x: @p3, y: @p2 } as second", {}, both);
      yield* short;
      expect((yield* put({ kind: "typed", from: "p2", to: "p3" }))._tag).toBe("accepted");
      while ((yield* wires).length < 2) yield* Effect.yieldNow;
      yield* f.revive;
      yield* f.ended(second);
      expect((yield* wires).at(-1)).toMatchObject({ _tag: "connected" });
      expect(yield* f.children(second)).toEqual([]);
      expect(yield* f.reasons(second)).toContain("BindingRefused");
      // A typed line that hears a script itself sees its lines before it listens: the room started it with them.
      const shorter = yield* f.stopAt({ at: "record", side: "before", of: "" });
      const third = yield* f.start("tell with { x: @p4 } as job", {}, both);
      yield* shorter;
      yield* refuses({ kind: "typed", from: "job", to: "p4" }, []);
      yield* f.revive;
      yield* f.still;
      expect(yield* f.over(third)).toBe(false);
    }).pipe(Effect.scoped),
  times,
);

const nested = (role: string, given: string) => `from . use sync_tickets
use @${role}
sync_tickets with { provider: @${given} } as inner`;
// B12. Plants: begin to listen at the inner script's own start; or look its provider up by name.
it.effect.prop(
  "B12 property: a script inside others hears the exact process its caller gave it, from the outermost line on, whatever the role is called and wherever that process was started",
  draws,
  (draw) =>
    Effect.gen(function* () {
      const f = yield* world(
        draw,
        {
          same: nested("provider", "provider"),
          other: nested("x", "x"),
          deeper: `from . use other\nuse @y\nother with { x: @y } as mid`,
        },
        [],
        roles,
      );
      const provider = yield* f.serve("board", "provider");
      yield* f.tracker(provider, "first");
      const room = yield* f.room;
      for (const [i, [program, role, levels]] of (
        [
          ["same", "provider", 1],
          ["other", "x", 1],
          ["deeper", "y", 2],
        ] as const
      ).entries()) {
        const there = yield* f.stopAt({ at: "send", side: "before", of: room });
        const line = `${program} with { ${role}: @board } as nest${i}`;
        expect((yield* f.type(line, { board: provider }))._tag).toBe("accepted");
        yield* there;
        const words = (yield* f.said(provider.to)).length;
        yield* f.tell(provider.to, "synced", 100 + i);
        yield* f.spoke(provider.to, words + 1);
        yield* f.revive;
        let inner = yield* f.last;
        for (let level = 0; level < levels; level++) inner = yield* f.child(inner.id, 0);
        const ends = yield* f.endsOf(inner, provider.to);
        yield* f.tell(ends.updates, "look", 200 + i);
        yield* f.still;
        const update = 200 + i;
        const word = { 0: "confirm", 1: "record_failure" }[update % 3];
        expect(yield* f.inbox(provider.to, inner), program).toEqual([["apply", update]]);
        expect(yield* f.inbox(ends.log, inner), program).toEqual([
          ["confirm", 100 + i],
          ...(word ? [[word, update]] : []),
        ]);
      }
    }).pipe(Effect.scoped),
  times,
);

/** A script that lends its own step to a script inside it. */
const lender = {
  lender: `from . use sync_tickets
from ./tickets use own_provider
own_provider as p
sync_tickets with { provider: @p } as inner
@p: synced -> synced
@p: failed -> failed
@p: answer -> answer
@p: closed -> closed
@p: ended -> broke
@inner: ended -> alone`,
};
// B12. Plant: hear nothing of a borrowed process that is over, and the script inside waits for it.
for (const [end, how] of [
  ["quit", "said its last word"],
  ["crash", "threw in its own code"],
] as const)
  it.effect.prop(
    `B12 property: a script hears the step its caller lends it, and ends when that step ${how}, with every word before it delivered`,
    draws,
    (draw) =>
      Effect.gen(function* () {
        const f = yield* world(draw, lender, [], roles);
        const job = yield* f.start("lender as lends", {});
        const [step, inner] = [yield* f.child(job.id, 0), yield* f.child(job.id, 1)];
        const ends = yield* f.endsOf(inner, step);
        yield* f.tell(ends.updates, "look", 3);
        yield* f.still;
        expect(yield* f.inbox(step, inner)).toEqual([["apply", 3]]);
        expect(yield* f.inbox(ends.log, inner)).toEqual([["confirm", 3]]);
        yield* f.tell(step, "synced", 6);
        // The caller has a line for each of the two ends, so it goes on.
        f.made.crashing.on = end === "crash";
        yield* f.tell(step, end);
        yield* f.ended(step);
        yield* f.ended(inner);
        expect(yield* f.inbox(ends.log, inner)).toEqual([
          ["confirm", 3],
          ["confirm", 6],
        ]);
        yield* f.still;
        expect(yield* f.over(job)).toBe(false);
        const heard = yield* f.emitted(job);
        expect(heard.filter((name) => name === "alone")).toHaveLength(1);
        expect(heard.filter((name) => name === "broke")).toHaveLength(end === "crash" ? 1 : 0);
      }).pipe(Effect.scoped),
    times,
  );

// B12. Plant: find the lent step by the name it has now, and the script inside breaks when nobody has that name any more.
it.effect.prop(
  "B12 property: a script whose lent step is over before its first turn ends with no step started, and its caller goes on",
  draws,
  (draw) =>
    Effect.gen(function* () {
      const f = yield* world(draw, lender, [], roles);
      const there = yield* f.stopAt({ at: "record", side: "before", of: "inside>" });
      const job = yield* f.start("lender as lends", {});
      const [step, inner] = [yield* f.child(job.id, 0), yield* f.child(job.id, 1)];
      yield* there;
      yield* f.tell(step, "quit");
      yield* f.ended(step);
      yield* f.revive;
      yield* f.ended(inner);
      expect(yield* f.children(inner)).toEqual([]);
      expect(yield* f.reasons(inner)).toContain("BindingLost");
      yield* f.still;
      expect(yield* f.over(job)).toBe(false);
      expect((yield* f.emitted(job)).filter((name) => name === "alone")).toHaveLength(1);
    }).pipe(Effect.scoped),
  times,
);

/** A script around some lines, with what they need: every word of a step must have a line, and every ending must be reached. */
const script = (lines: string) =>
  [
    "from ./tickets use sync_log, relay",
    "use @x",
    "use @y",
    ...(lines.includes("?") ? ["inputs confirm log.confirm"] : []),
    ...(lines.includes("over!") ? ["outputs over {}"] : []),
    "sync_log as log",
    ...(lines.includes("@r:") ? ["relay as r"] : []),
    lines,
  ].join("\n");
type Told = "log" | "x" | "y";
/** Each form of a line with a role in it: what happens, and what the lines must have sent because of it. */
const forms: readonly {
  readonly lines: string;
  readonly do: readonly (readonly [who: "r" | "x" | "y", input: string, update: number])[];
  readonly sent: Partial<Record<Told, readonly (readonly [string, number])[]>>;
  readonly says?: readonly string[];
  readonly over?: true;
}[] = [
  {
    lines: "@x: synced -> @log.confirm",
    do: [["x", "synced", 1]],
    sent: { log: [["confirm", 1]] },
  },
  { lines: "@r: passed -> @x.synced", do: [["r", "pass", 1]], sent: { x: [["synced", 1]] } },
  { lines: "@x: synced -> @y.failed", do: [["x", "synced", 1]], sent: { y: [["failed", 1]] } },
  {
    lines: "@r: passed -> @log.confirm max 1 then -> @x.synced",
    do: [
      ["r", "pass", 1],
      ["r", "pass", 2],
    ],
    sent: { log: [["confirm", 1]], x: [["synced", 2]] },
  },
  {
    lines: "@x: synced -> @y.failed max 1 then -> @log.confirm",
    do: [
      ["x", "synced", 1],
      ["x", "synced", 2],
    ],
    sent: { y: [["failed", 1]], log: [["confirm", 2]] },
  },
  {
    lines: "@r: passed -> @log.confirm max 1 per @x: synced then -> @log.record_failure",
    do: [
      ["r", "pass", 1],
      ["r", "pass", 2],
      ["x", "synced", 3],
      ["r", "pass", 4],
    ],
    sent: {
      log: [
        ["confirm", 1],
        ["record_failure", 2],
        ["confirm", 4],
      ],
    },
  },
  {
    lines: "@x: synced -> @r.pass\n@r: passed -> heard",
    do: [["x", "synced", 1]],
    sent: {},
    says: ["heard"],
  },
  {
    lines: "@x: synced -> @r.pass\n@r: passed -> over!",
    do: [["x", "synced", 1]],
    sent: {},
    says: ["over"],
    over: true,
  },
  { lines: "@x: synced -> ? -> @log.confirm", do: [["x", "synced", 1]], sent: { log: [] } },
];
// B14. Plant: count the lines' roles from the script's own steps on, in any one of the places that read a slot.
it.effect.prop(
  "B14 property: every form of a line works with a role in any place it can name one",
  draws,
  (draw) =>
    Effect.gen(function* () {
      const scripts = Object.fromEntries(forms.map(({ lines }, i) => ["form" + i, script(lines)]));
      const f = yield* world(draw, scripts, [], roles);
      const actors = { a: yield* f.serve("a", "provider"), b: yield* f.serve("b", "provider") };
      for (const [i, form] of forms.entries()) {
        const job = yield* f.start(`form${i} with { x: @a, y: @b } as job${i}`, actors);
        const log = yield* f.child(job.id, 0);
        const r = form.lines.includes("@r:") ? yield* f.child(job.id, 1) : log;
        const ends = { x: actors.a.to, y: actors.b.to, log, r };
        for (const [who, input, update] of form.do) {
          yield* f.tell(ends[who], input, update);
          yield* f.still;
        }
        for (const [who, sent] of Object.entries(form.sent))
          expect(yield* f.inbox(ends[who as Told], job), form.lines).toEqual(sent);
        for (const name of form.says ?? [])
          expect(yield* f.emitted(job), form.lines).toContain(name);
        expect(yield* f.over(job), form.lines).toBe(form.over ?? false);
        if (form.lines.includes("?")) expect(yield* f.asks(job), form.lines).toBe(1);
        if (!form.over) {
          yield* f.end(job);
          yield* f.ended(job);
        }
      }
    }).pipe(Effect.scoped),
  times,
);

/** A script with a limit on a line between its own steps, and one on a line that names a role at one place. */
const limited = (own: number, line: string) =>
  script(`@r: passed -> @log.record_failure max ${own} then -> @log.confirm\n${line}`);
const places = {
  "that hears it": "@x: synced -> @log.confirm max 5 then -> @log.record_failure",
  "that sends to it": "@r: passed -> @x.synced max 5 then -> @log.record_failure",
  "that sends to it above the limit": "@r: passed -> @log.confirm max 5 then -> @x.synced",
  "whose limit it renews": "@r: passed -> @log.confirm max 5 per @x: synced then -> @x.failed",
} as const;
// B14. Plant: look for the process of a role among the script's own steps, and the whole list of jobs cannot be read.
it.effect.prop(
  "B14 property: the jobs of a room can be read when a limit stands on a line of a borrowed process, and show what is left on the lines between the script's own steps",
  draws,
  (draw) =>
    Effect.gen(function* () {
      const own = 2 + (draw.word % 5);
      const all = Object.entries(places);
      const f = yield* world(
        draw,
        Object.fromEntries(all.map(([, line], i) => ["limited" + i, limited(own, line)])),
        [],
        roles,
      );
      const a = yield* f.serve("a", "provider");
      const { jobs } = yield* f.as(f.guest);
      for (const [i, [place]] of all.entries()) {
        const job = yield* f.start(`limited${i} with { x: @a, y: @a } as job${i}`, { a });
        yield* f.still;
        const shown = (yield* jobs()).find(({ id }) => id === job.id);
        expect(shown, place).toMatchObject({ state: "idle", remaining: [own] });
        yield* f.tell(yield* f.child(job.id, 1), "pass", 1);
        yield* f.still;
        const later = (yield* jobs()).find(({ id }) => id === job.id);
        expect(later, place).toMatchObject({ remaining: [own - 1] });
        yield* f.end(job);
        yield* f.ended(job);
      }
    }).pipe(Effect.scoped),
  times,
);

/** A script with a limit on a line of its role, which has no program when it loads, and one on a line between its own steps. */
const counting = (own: number, lent: number) => `from ./tickets use sync_log, relay
use @x
sync_log as log
relay as r
@r: passed -> @log.record_failure max ${own} then -> @log.confirm
@x: synced -> @log.confirm max ${lent} per @r: passed then -> @log.record_failure`;
/** Who names the process behind that role. */
const givers = {
  "the start": { start: "counting with { x: @a }", below: undefined, x: undefined },
  "the start of a script that calls it": { start: "hands with { x: @a }", below: 0, x: undefined },
  "a script that calls it, from its own steps": { start: "lends", below: 1, x: 0 },
} as const;
const counted = Effect.fnUntraced(function* (
  draw: Parameters<typeof world>[0],
  { start, below, x }: (typeof givers)[keyof typeof givers],
) {
  const own = 2 + (draw.word % 3);
  const lent = 1 + (draw.id % 3);
  const f = yield* world(draw, {
    counting: counting(own, lent),
    hands: "from . use counting\nuse @x\ncounting as i",
    lends: `from . use counting
from ./tickets use own_provider
own_provider as p
counting with { x: @p } as i
${["synced", "failed", "answer", "closed"].map((word) => `@p: ${word} -> ${word}`).join("\n")}`,
  });
  const a = yield* f.serve("a", draw.order ? "provider" : "noted");
  const job = yield* f.start(start + " as job", { a });
  const holder = below === undefined ? job : yield* f.child(job.id, below);
  const log = yield* f.child(holder.id, 0);
  const step = yield* f.child(holder.id, 1);
  const source = x === undefined ? a.to : yield* f.child(job.id, x);
  yield* f.still;
  return { f, own, lent, job, holder, log, step, source };
});
for (const [who, giver] of Object.entries(givers)) {
  // B14. Plants: count a job's limits on the lines of the loaded script; on the loaded script's lines and with a full limit after a reopen.
  it.effect.prop(
    `B14 property: a limit on a line whose role had no program when the script loaded lets exactly its number through, also after a reopen, and is full again after its \`per\`, when ${who} names the process`,
    draws,
    (draw) =>
      Effect.gen(function* () {
        const { f, lent, holder, log, step, source } = yield* counted(draw, giver);
        const model: [string, number][] = [];
        for (let nth = 1; nth <= lent + 1; nth++) {
          yield* f.tell(source, "synced", nth);
          yield* f.still;
          if (nth === lent) yield* f.revive;
          model.push([nth <= lent ? "confirm" : "record_failure", nth]);
        }
        yield* f.tell(step, "pass", 50);
        yield* f.still;
        yield* f.tell(source, "synced", 60);
        yield* f.still;
        model.push(["record_failure", 50], ["confirm", 60]);
        expect(yield* f.inbox(log, holder)).toEqual(model);
      }).pipe(Effect.scoped),
    times,
  );
  // B14. Plant: show what is left on every line of a script, also one from a process that is no step of its own.
  it.effect.prop(
    `B14 property: the jobs of a room show what is left on the script's own line and nothing of its limit on a line whose role had no program when it loaded, when ${who} names the process`,
    draws,
    (draw) =>
      Effect.gen(function* () {
        const { f, own, job, step, source } = yield* counted(draw, giver);
        const { jobs } = yield* f.as(f.guest);
        const left = Effect.map(jobs(), (all) => all.find(({ id }) => id === job.id)?.remaining);
        expect(yield* left).toEqual([own]);
        yield* f.tell(source, "synced", 1);
        yield* f.still;
        expect(yield* left).toEqual([own]);
        yield* f.tell(step, "pass", 2);
        yield* f.still;
        expect(yield* left).toEqual([own - 1]);
        yield* f.revive;
        expect(yield* left).toEqual([own - 1]);
      }).pipe(Effect.scoped),
    times,
  );
}

// B14. Plant: hear a process once for each role it has.
it.effect.prop(
  "B14 property: a process under two roles says each word once, to the lines of both",
  draws,
  (draw) =>
    Effect.gen(function* () {
      const f = yield* world(
        draw,
        { twice: script("@x: synced -> @log.confirm\n@y: synced -> @log.record_failure") },
        [],
        roles,
      );
      const a = yield* f.serve("a", "provider");
      const job = yield* f.start("twice with { x: @a, y: @a } as both", { a });
      const log = yield* f.child(job.id, 0);
      for (const update of [1, 2]) yield* f.tell(a.to, "synced", update);
      yield* f.still;
      expect(yield* f.inbox(log, job)).toEqual([
        ["confirm", 1],
        ["record_failure", 1],
        ["confirm", 2],
        ["record_failure", 2],
      ]);
    }).pipe(Effect.scoped),
  times,
);
