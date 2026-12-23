// Lines that meet at a borrowed process: loops across scripts, scripts inside scripts, and every form a line can have.
import { expect, it } from "@effect/vitest";
import { Arbitrary, Effect, Schema } from "effect";

import { type Chain, type To, world } from "./BorrowedLines.test-support.ts";
import { read } from "./Send.test-support.ts";
import { depth, draws } from "./Tree.test-support.ts";

const times = { ...depth, timeout: 240_000 };
/** Whatever `x` confirms, `y` is told, which confirms it. The step is there because a script needs one. */
const pass = (then = "") => `from ./tickets use sync_log
use @x
use @y
sync_log as log
@x: synced -> @y.synced${then}`;
const roles = { x: "provider", y: "provider", provider: "provider" };
const loops = "An automatic loop can run without a limit.";
const listening = "os/borrowed-lines";

// B13. Plants: check a script alone, without the ones that run; or count one that has ended.
it.effect.prop(
  "B13 property: a start whose lines make a loop with those of running scripts is refused and saves nothing, whichever comes last, until one of the others has ended",
  { ...draws, size: Arbitrary.schema(Schema.Literals([2, 3])) },
  ({ size, ...draw }) =>
    Effect.gen(function* () {
      const f = yield* world(
        draw,
        { pass: pass(), capped: pass(" max 2 then -> spent") },
        [],
        roles,
      );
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
@inner: ended -> alone`,
};
// B12. Plant: hear nothing of a borrowed process that is over, and the script inside waits for it.
it.effect.prop(
  "B12 property: a script hears the step its caller lends it, and ends when that step is over",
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
      yield* f.tell(step, "quit");
      yield* f.ended(step);
      yield* f.ended(inner);
      expect(yield* f.inbox(ends.log, inner)).toEqual([
        ["confirm", 3],
        ["confirm", 6],
      ]);
      yield* f.still;
      expect(yield* f.over(job)).toBe(false);
      expect((yield* f.emitted(job)).filter((name) => name === "alone")).toHaveLength(1);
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
      expect(yield* f.reasons(inner)).toContain("BindingRefused");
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
  { lines: "@x: synced -> heard", do: [["x", "synced", 1]], sent: {}, says: ["heard"] },
  { lines: "@x: synced -> over!", do: [["x", "synced", 1]], sent: {}, says: ["over"], over: true },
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
