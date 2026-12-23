import { expect, it } from "@effect/vitest";
import { AgentId, AgentName, Change, ProjectId, Sender, Signed } from "@kalfa/identity";
import { EntryId, Ledger } from "@kalfa/ledger";
import { Process } from "@kalfa/program";
import { Arbitrary, Context, Effect, Fiber, Option, Result, Schema } from "effect";

import { PaidTurns } from "./index.ts";
import { ids, lab, draws, type Lab, TEN, uuid } from "./PaidTurns.test-support.ts";
import { decisions, setup } from "./RoomFlow.test-support.ts";
import { read, wrap } from "./Send.test-support.ts";
import { service } from "./ServiceChange.test-support.ts";
import { depth } from "./Tree.test-support.ts";
import { stamped } from "./Writers.ts";

const yes = { _tag: "yes" };
const no = (why: string) => ({ _tag: "no", why });
const wait = (why: string) => ({ _tag: "wait", why });
const refused = (reason: string) => ({ _tag: "TurnRefused", reason });
const cents = Arbitrary.schema(Schema.Int.check(Schema.isBetween({ minimum: 1, maximum: 5000 })));

it.effect.prop(
  "B1 the same attempt gets the same answer, and its ids belong to one request",
  draws,
  (draw) =>
    Effect.gen(function* () {
      const f = yield* lab(draw);
      const from = f.binding();
      const mine = ids();
      const request = f.request(mine.reference);
      const ask = (more = {}, by = from) => f.on(f.turns.ask(by, { ...request, ...more }));
      yield* ask();
      yield* ask();
      for (const changed of [
        ask({ work: "other" }),
        ask({ about: "brief 2" }),
        ask({ reservation: 2 }),
        ask({}, { ...from, request: EntryId.make("another") }),
        ask({}, { ...from, senders: [f.host] }),
      ])
        expect(yield* Effect.flip(changed)).toMatchObject(refused("changed"));
      const second = yield* f.ask({ work: "side" });
      // Nothing decided the turn yet, so the first saved answer ties it.
      expect(yield* f.admit(mine)).toEqual(yes);
      const before = (yield* f.rows).length;
      f.work.holder = null;
      yield* f.pause;
      expect(yield* f.admit(mine)).toEqual(yes);
      // It may run, or the yes was lost. A new ask would hear that the job is paused or that the work moved.
      const status = f.status(mine.reference);
      expect(yield* status).toEqual({ _tag: "started", again: no("lost") });
      f.work.holder = f.job.id;
      expect(yield* status).toMatchObject({ _tag: "started", again: wait("paused") });
      f.work.holder = null;
      for (const odd of [
        { ...mine, turn: "other" },
        { ...mine, turn: "other", attempt: uuid() },
        { ...second, attempt: mine.attempt },
        { ...second, turn: mine.turn },
        ids(),
      ])
        expect(yield* f.admit(odd)).toEqual(no("changed"));
      for (const report of [
        { _tag: "stuck", ...mine, turn: "other" },
        { _tag: "stuck", ...second, turn: mine.turn },
        { _tag: "stuck", ...ids() },
      ])
        expect(yield* Effect.flip(f.record(report))).toMatchObject(refused("denied"));
      expect(yield* f.rows).toHaveLength(before);
    }),
  depth,
);

/** One changed fact, after the request and before the answer. */
const facts: readonly (readonly [object, (f: Lab) => Effect.Effect<unknown, unknown>])[] = [
  [no("ended"), (f) => f.step.close],
  [no("ended"), (f) => f.step.release],
  [no("ended"), (f) => f.job.close],
  [no("lost"), (f) => Effect.sync(() => (f.work.holder = null))],
  [no("lost"), (f) => Effect.sync(() => (f.work.holder = f.next.id))],
  [no("lost"), (f) => Effect.sync(() => (f.work.version = 2))],
  [no("changed"), (f) => Effect.sync(() => (f.work.about = "brief 2"))],
  [no("access"), (f) => f.grant(f.room, "user", f.them, "Delete")],
  [
    no("access"),
    (f) => f.grant(f.room, "agentUser", "agent:" + encodeURIComponent(f.agent.id), "Delete"),
  ],
  [no("access"), (f) => f.leave(f.agent.id)],
  [wait("restarting"), (f) => f.step.fall],
  [wait("paused"), (f) => f.pause],
  [wait("unset"), (f) => Effect.sync(() => (f.work.budget = undefined))],
  [
    {
      ...wait("unset"),
      line: "The budget is $0, so no paid turn starts. Raise turns.budget in .kalfa/kalfa.toml.",
    },
    (f) => Effect.sync(() => (f.work.budget = 0)),
  ],
  [yes, () => Effect.void],
];
it.effect.prop(
  "B2 B3 every fact is checked on the draft, a final no stays, and a wait saves nothing",
  draws,
  (draw) =>
    Effect.gen(function* () {
      for (const [expected, change] of facts) {
        const f = yield* lab(draw);
        const mine = yield* f.ask();
        yield* change(f);
        expect(yield* f.admit(mine)).toMatchObject(expected);
        const saved = yield* f.rows;
        expect(saved).toHaveLength(
          "why" in expected && "_tag" in expected && expected._tag === "wait" ? 1 : 2,
        );
        if (!("_tag" in expected) || expected._tag !== "no") continue;
        // The fact comes back. The answer does not.
        Object.assign(f.work, { holder: f.job.id, version: 1, about: "brief 1" });
        yield* f.grant(f.room, "agentUser", "agent:" + encodeURIComponent(f.agent.id));
        expect(yield* f.admit(mine)).toMatchObject(expected);
        expect(yield* f.admit({ ...mine, attempt: uuid() })).toMatchObject(expected);
      }
      const f = yield* lab(draw);
      const mine = yield* f.ask();
      f.work.fail = new Error("away");
      expect(yield* Effect.flip(f.admit(mine))).toMatchObject(refused("unavailable"));
      expect(yield* f.rows).toHaveLength(1);
      f.work.fail = undefined;
      expect(yield* f.admit(mine)).toEqual(yes);
    }),
  depth,
);

it.effect.prop(
  "B2 only the payer's own computer is answered or heard",
  draws,
  (draw) =>
    Effect.gen(function* () {
      const f = yield* lab(draw);
      const mine = yield* f.ask();
      for (const other of [f.host, f.agent]) {
        expect(yield* f.admit(mine, other)).toEqual(no("payer"));
        expect(yield* Effect.flip(f.record({ _tag: "refused", ...mine }, other))).toMatchObject(
          refused("denied"),
        );
      }
      // Somebody else's question cannot end the turn of the one who pays.
      expect(yield* f.rows).toHaveLength(1);
      // Either of the payer's computers may be the first. The turn is then that one's alone.
      const mac = yield* f.neighbor;
      expect(yield* f.admit(mine, mac)).toEqual(yes);
      expect(yield* f.admit({ ...mine, attempt: uuid() })).toEqual(no("payer"));
      expect(yield* f.admit({ ...mine, attempt: uuid() }, mac)).toEqual(yes);
      yield* f.lose(mac);
      expect(yield* f.admit({ ...mine, attempt: uuid() }, mac)).toEqual(no("payer"));
      // A lost computer's cost is still a fact.
      yield* f.record(
        { _tag: "cost", ...mine, count: 0, cost: { amount: 3, currency: "usd" } },
        mac,
      );
      expect(yield* f.shown()).toMatchObject([{ amount: 3 }]);
    }),
  depth,
);

/** Each kind of report, as a worker sends it about one turn. */
const kinds = ["ended", "malformed", "stuck", "unknown", "cost", "refused"] as const;
const reportOf = (kind: (typeof kinds)[number], of: ReturnType<typeof ids>) => ({
  _tag: kind,
  ...of,
  ...(kind === "ended" ? { reason: "end_turn" } : {}),
  ...(kind === "cost" ? { count: 0, cost: { amount: 1, currency: "USD" } } : {}),
});

// Plants: ask the payer alone; let the project's key ask for every agent; ask no membership of it.
it.effect.prop(
  "P1 the project's own computer asks for an agent without a key, whose own person pays, and for no other agent",
  draws,
  (draw) =>
    Effect.gen(function* () {
      // Ada opened the project with her key. Ben is a member, and his agent was summoned there.
      const f = yield* lab(draw, true);
      const [ada, ben] = [f.host, f.guest];
      expect(ada.actsFor).not.toBe(ben.actsFor);
      const summoned = yield* f.ask();
      expect(yield* f.admit(summoned, ada)).toEqual(yes);
      expect((yield* f.rows).at(-1)?.body).toMatchObject({ _tag: "yes", computer: ada.key });
      // Ada's computer reports it, and Ben is the one who pays.
      expect(yield* f.shown()).toMatchObject([{ id: summoned.reference, payer: ben.actsFor }]);
      expect(yield* f.facts()).toMatchObject({
        open: [{ reference: summoned.reference, payer: ben.actsFor }],
      });
      yield* f.end(summoned, "ended", ada);
      yield* f.cost(summoned, 2, 0, "USD", undefined, ada);
      expect(yield* f.facts()).toMatchObject({ known: 2, open: [] });

      const { project } = f;
      const sign = (change: Change.Change, by: typeof f.device) =>
        Effect.flatMap(Signed.make(change, by), (signed) => f.members.submit(signed));
      // Ben's other agent stands on a computer of its own, with its own key.
      const own = { id: AgentId.make("keyed"), name: AgentName.make("keyed") };
      const { key } = yield* f.key("keyed");
      yield* sign(Change.Granted.make({ project, key, kind: "agent", agent: own }), f.other);
      yield* f.grant(f.room, "agentUser", "agent:keyed");
      const agent = Sender.cases.agent.make({ ...own, actsFor: ben.actsFor, key });
      const keyed = yield* f.ask({ agent });
      const before = (yield* f.rows).length;
      expect(yield* f.admit(keyed, ada)).toEqual(no("payer"));
      expect(yield* Effect.flip(f.end(keyed, "refused", ada))).toMatchObject(refused("denied"));
      // Another computer of Ada's is not the project's own, though she is the same person.
      const laptop = Sender.cases.command.make({
        key: (yield* f.key("laptop")).key,
        actsFor: ada.actsFor,
      });
      yield* sign(Change.Granted.make({ project, key: laptop.key, kind: "command" }), f.device);
      const next = yield* f.ask();
      for (const other of [laptop, f.agent, agent])
        expect(yield* f.admit(next, other)).toEqual(no("payer"));
      expect(yield* f.rows).toHaveLength(before + 1);
      // Nothing changed for either turn: Ben's laptop starts the keyed one, and after it the other may start.
      expect(yield* f.admit(keyed, ben)).toEqual(yes);
      yield* f.end(keyed, "refused");
      expect(yield* f.status(next.reference)).toEqual({ _tag: "ready" });
      // The key left the project.
      yield* sign(Change.Revoked.make({ project, key: ada.key }), f.device);
      expect(yield* f.admit(next, ada)).toEqual(no("payer"));
      expect(yield* f.admit(next, ben)).toEqual(yes);

      // A project that was not opened with one command key has no computer that asks for others.
      const g = yield* lab(draw);
      const alone = yield* g.ask();
      expect(yield* g.admit(alone, g.host)).toEqual(no("payer"));
      expect(yield* g.rows).toHaveLength(1);
    }),
  depth,
);

/** The computers that may ask for one turn of a summoned agent: two of its payer's, and the project's own. */
const pairs = Effect.fnUntraced(function* (draw: Parameters<typeof lab>[0]) {
  return yield* Effect.forEach(
    [
      [0, 1],
      [1, 0],
      [2, 0],
      [0, 2],
    ] as const,
    ([mine, theirs]) =>
      Effect.gen(function* () {
        const f = yield* lab(draw, true);
        const computers = [f.guest, yield* f.neighbor, f.host] as const;
        return { f, first: computers[mine], second: computers[theirs] };
      }),
  );
});
// Plants: leave the check of the computer out; make it after the look for an earlier answer.
it.effect.prop(
  "O1 the first yes ties a turn to the computer that asked, and no other computer hears yes for it",
  draws,
  (draw) =>
    Effect.gen(function* () {
      for (const { f, first, second } of yield* pairs(draw)) {
        const mine = yield* f.ask();
        yield* f.pause;
        // A wait ties the turn to nobody, so whichever asks once it is free may be the first.
        for (const by of [second, first])
          expect(yield* f.admit({ ...mine, attempt: uuid() }, by)).toMatchObject(wait("paused"));
        yield* f.resume;
        expect(yield* f.admit(mine, first)).toEqual(yes);
        const before = yield* f.rows;
        // Also with the very attempt that was answered yes.
        for (const attempt of [mine.attempt, uuid()])
          expect(yield* f.admit({ ...mine, attempt }, second)).toEqual(no("payer"));
        expect(yield* f.rows).toEqual(before);
        // The same computer asks again under a new attempt, as it does after a restart.
        expect(yield* f.admit({ ...mine, attempt: uuid() }, first)).toEqual(yes);
        // A final no after the yes frees it for nobody.
        f.work.version = 2;
        expect(yield* f.admit({ ...mine, attempt: uuid() }, first)).toEqual(no("lost"));
        expect(yield* f.admit({ ...mine, attempt: uuid() }, second)).toEqual(no("payer"));

        // Both ask at once for the same request: one of them starts it.
        f.work.version = 1;
        yield* f.end(mine, "refused", first);
        const next = yield* f.ask();
        const answers = yield* Effect.all(
          [first, second].map((by) => f.admit({ ...next, attempt: uuid() }, by)),
          { concurrency: "unbounded" },
        );
        expect(answers.filter(({ _tag }) => _tag === "yes")).toHaveLength(1);
        expect(answers).toContainEqual(no("payer"));
      }
    }),
  depth,
);

// Plants: ask for the turn id before the computer; save the other computer's `refused`; take its other reports; refuse its `refused`, which its worker then sends forever.
it.effect.prop(
  "O2 another computer's report changes nothing, and only its `refused` is taken from it",
  draws,
  (draw) =>
    Effect.gen(function* () {
      for (const { f, first, second } of yield* pairs(draw)) {
        const mine = yield* f.ask();
        const next = yield* f.ask();
        expect(yield* f.admit(mine, first)).toEqual(yes);
        const before = yield* f.rows;
        // Its worker may know the turn under an id of its own.
        const elsewhere = { ...mine, turn: "turn:" + uuid() };
        for (const named of [mine, elsewhere])
          for (const kind of kinds) {
            const report = f.record(reportOf(kind, named), second);
            if (kind === "refused") expect(yield* report).toBeUndefined();
            else expect(yield* Effect.flip(report)).toMatchObject(refused("denied"));
          }
        // The computer of the yes keeps to its one turn id, and nobody reports on a request that does not exist.
        const unknown = { ...mine, reference: uuid() };
        for (const kind of kinds)
          for (const report of [
            f.record(reportOf(kind, elsewhere), first),
            f.record(reportOf(kind, unknown), first),
            f.record(reportOf(kind, unknown), second),
            // Before its yes a turn is nobody's, and this id is tied to the other one.
            f.record(reportOf(kind, { ...next, turn: mine.turn }), second),
          ])
            expect(yield* Effect.flip(report)).toMatchObject(refused("denied"));
        for (const by of [first, second])
          expect(yield* f.admit({ ...unknown, attempt: uuid() }, by)).toEqual(no("changed"));
        expect(yield* f.rows).toEqual(before);
        // The first one's turn may still run, so nothing starts beside it.
        expect(yield* f.shown()).toMatchObject([
          { id: mine.reference, active: true, amount: null },
        ]);
        expect(yield* f.admit(next, second)).toMatchObject(wait("running"));
        yield* f.end(mine, "ended", first);
        yield* f.cost(mine, 3, 0, "USD", undefined, first);
        expect(yield* f.facts()).toMatchObject({ known: 3, open: [] });
        expect(yield* f.admit(next, second)).toEqual(yes);
      }
    }),
  depth,
);

// Plant: take any report of the payer's computer.
it.effect.prop(
  "N1 a turn without a yes takes only `refused`, so it costs nothing and holds no other turn",
  draws,
  (draw) =>
    Effect.gen(function* () {
      const f = yield* lab(draw);
      const asked = yield* f.ask();
      const lost = yield* f.ask({ reservation: 2 });
      expect(yield* f.admit(lost)).toEqual(no("lost"));
      for (const mine of [asked, lost]) {
        const before = yield* f.rows;
        for (const kind of kinds.filter((kind) => kind !== "refused"))
          expect(yield* Effect.flip(f.record(reportOf(kind, mine)))).toMatchObject(
            refused("denied"),
          );
        expect(yield* f.rows).toEqual(before);
        yield* f.record(reportOf("refused", mine));
        expect(yield* f.rows).toHaveLength(before.length + 1);
      }
      expect(yield* f.facts()).toMatchObject({ known: 0, missing: 0, open: [] });
      expect(yield* f.admit(asked)).toEqual(no("over"));
      expect(yield* f.admit(yield* f.ask())).toEqual(yes);
    }),
  depth,
);

// Plants: leave out the check of the room, on each of the two; look at the first sender alone; answer an unreadable ledger with
// nothing; leave out the comparison of the rooms.
it.effect.prop(
  "R1 only who may read a turn's room hears its status or its costs, and nobody else hears that it exists",
  draws,
  (draw) =>
    Effect.gen(function* () {
      const f = yield* lab(draw);
      const mine = yield* f.ask();
      expect(yield* f.admit(mine)).toEqual(yes);
      const started = { _tag: "started", again: yes };
      const both = (senders: Parameters<typeof f.told>[1] & {}, room = f.room) =>
        Effect.all([
          f.status(mine.reference, { ...f.binding(f.step, senders), room }),
          f.told(f.job.id, senders),
        ]);
      const nothing = [undefined, undefined];
      const facts = yield* f.facts();
      expect(facts).toMatchObject({ person: f.guest.actsFor, open: [{ payer: f.guest.actsFor }] });
      for (const senders of [[f.guest], [f.host], [f.guest, f.host]] as const)
        expect(yield* both(senders)).toEqual([started, facts]);
      // No such turn and no such job.
      expect(yield* f.status(uuid())).toBeUndefined();
      expect(yield* f.told(Process.Id.make(uuid()))).toBeUndefined();

      // A step of another room prints nothing, though its sender may read both: others there may not.
      yield* f.add("public", "beside", "beside", "own");
      yield* f.setup("beside");
      yield* f.grant("beside", "reader");
      expect(yield* f.status(mine.reference, { ...f.binding(), room: "beside" })).toBeUndefined();
      expect(yield* f.status(mine.reference)).toEqual(started);

      // The agent may use the room and not read it.
      expect(yield* both([f.agent])).toEqual(nothing);
      expect(yield* both([f.guest, f.agent])).toEqual(nothing);
      yield* f.grant(f.room, "reader", f.them, "Delete");
      expect(yield* both([f.guest])).toEqual(nothing);
      for (const senders of [
        [f.host, f.guest],
        [f.guest, f.host],
      ] as const)
        expect(yield* both(senders)).toEqual(nothing);
      expect(yield* both([f.host])).toEqual([started, facts]);
      // A reader who is no member any more.
      yield* f.grant(f.room, "reader");
      expect(yield* both([f.guest])).toEqual([started, facts]);
      yield* f.revoke;
      expect(yield* both([f.guest])).toEqual(nothing);

      // Nobody can say who may read or what was saved, and that is no "nothing".
      for (const stream of ["identity/membership", "os/tree", "os/turns"]) {
        const damaged = wrap(f.runner, (tx) => ({
          ...tx,
          read: (name, ...rest) => {
            const page = tx.read(name, ...rest);
            if (name !== stream) return page;
            return { ...page, entries: page.entries.map((row) => ({ ...row, body: { odd: 1 } })) };
          },
        }));
        const by = f.binding(f.step, [f.host]);
        const looks: readonly Effect.Effect<unknown, unknown, Ledger>[] = [
          f.turns.status(by, mine.reference),
          f.turns.facts([f.host], f.job.id),
        ];
        for (const look of looks)
          expect(yield* Effect.flip(Effect.provideService(look, Ledger, damaged))).toMatchObject(
            refused("unavailable"),
          );
      }
    }),
  depth,
);

// Plants: check the first room alone; check the last one alone.
it.effect.prop(
  "R2 the costs of a budget go only to who may read every room it was spent in",
  draws,
  (draw) =>
    Effect.gen(function* () {
      for (const order of [false, true]) {
        const f = yield* lab(draw);
        yield* f.add("public", "beside", "beside", "own");
        yield* f.setup("beside");
        yield* f.grant("beside", "reader");
        const rooms = order ? [f.room, "beside"] : ["beside", f.room];
        for (const room of rooms) yield* f.ask({}, { ...f.binding(), room });
        for (const room of rooms) {
          expect(yield* f.told()).toMatchObject({ person: f.guest.actsFor });
          yield* f.grant(room, "reader", f.them, "Delete");
          expect(yield* f.told()).toBeUndefined();
          expect(yield* f.told(f.job.id, [f.host])).toMatchObject({ person: f.guest.actsFor });
          yield* f.grant(room, "reader");
        }
      }
    }),
  depth,
);

it.effect.prop(
  "B4 a wait answers once its reason is gone, with no new request",
  draws,
  (draw) =>
    Effect.gen(function* () {
      for (const [why, hold, lift] of [
        ["paused", (f: Lab) => f.pause, (f: Lab) => f.resume],
        [
          "spent",
          (f: Lab) => f.run(20),
          (f: Lab) => Effect.flatMap(f.amounts, (rows) => f.raise(21, rows.at(-1)!.id)),
        ],
        [
          "running",
          (f: Lab) => Effect.tap(f.ask(), (first) => f.admit(first)),
          (f: Lab) =>
            Effect.gen(function* () {
              const { reference, turn, attempt } = Schema.decodeUnknownSync(
                Schema.Struct({
                  reference: Schema.String,
                  turn: Schema.String,
                  attempt: Schema.String,
                }),
              )((yield* f.rows).find((row) => row.type === "yes")!.body);
              const first = { reference, turn, attempt };
              yield* f.end(first);
              // The ending alone settles nothing: its cost may still spend the budget.
              yield* f.cost(first, null);
            }),
        ],
      ] as const) {
        const f = yield* lab(draw);
        yield* hold(f);
        const mine = yield* f.ask();
        const held = yield* f.admit(mine);
        expect(held).toMatchObject(wait(why));
        if (held._tag !== "wait") return yield* Effect.die(held);
        expect(yield* f.status(mine.reference)).toEqual(held);
        const woken = yield* Effect.forkChild(f.on(f.turns.changed(held.after)));
        yield* lift(f);
        // No clock moves here, so only the new row can wake it.
        yield* Fiber.join(woken);
        expect(yield* f.admit(mine)).toEqual(yes);
      }
    }),
  depth,
);

it.effect.prop(
  "B5 the budget counts what was reported, in its own currency",
  { ...draws, cents, parts: Arbitrary.array(cents, { minLength: 1, maxLength: 4 }) },
  (draw) =>
    Effect.gen(function* () {
      const total = draw.parts.reduce((a, b) => a + b, 0);
      for (const by of [-1, 0, 1]) {
        const f = yield* lab(draw);
        f.work.budget = (total + 1 + by) / 100;
        // One turn that never reported, and one in other money: seen, and never a zero. Two are too few to hold.
        yield* f.run(null);
        yield* f.run(draw.cents * 1000, "EUR");
        for (const part of draw.parts) yield* f.run(part / 100);
        const mine = yield* f.ask();
        const answer = yield* f.admit(mine);
        expect(answer).toMatchObject(by < 0 ? wait("spent") : yes);
        if (by < 0) {
          yield* f.raise((total + 1) / 100, (yield* f.amounts)[0]!.id);
          expect(yield* f.admit(mine)).toEqual(yes);
        }
        expect((yield* f.rows).at(-1)?.body).toMatchObject({
          evidence: {
            spend: {
              known: total / 100,
              missing: 2,
              others: [{ amount: draw.cents * 1000, currency: "EUR" }],
            },
          },
        });
      }
    }),
  depth,
);

// Plants: make up a budget row before the first yes; name the payer for a job of the start file; count in fractions; round the spend and not the amount; keep the first amount of another currency; hide the missing ones.
it.effect.prop(
  "B5 the spend is exact to the millionth, and whoever shows it hears what is missing",
  { ...draws, cents },
  (draw) =>
    Effect.gen(function* () {
      for (const [budget, costs, line] of [
        // 0.7 and 0.1 come to less than 0.8 in fractions.
        [0.8, [0.7, 0.1], "$0.80 of $0.80 is spent. No"],
        [20.0000004, [20.0000004], "$20 of $20.0000004 is spent. No"],
      ] as const) {
        const f = yield* lab(draw);
        f.work.budget = budget;
        for (const cost of costs) yield* f.run(cost);
        const held = yield* f.admit(yield* f.ask());
        expect(held).toMatchObject(wait("spent"));
        expect(held).toMatchObject({ line: expect.stringContaining(line) });
      }
      const f = yield* lab(draw);
      // A job that asked for no turn has nothing to tell, and is no other answer than a job that does not exist.
      expect(yield* f.told()).toBeUndefined();
      // One that asked and has no yes yet has no budget row, so there is nothing to raise from.
      const g = yield* lab(draw);
      yield* g.ask();
      const nothing = {
        budget: null,
        known: 0,
        missing: 0,
        others: [],
        mixed: { at: 0, waits: false, totals: [] },
        unpriced: { at: 0, count: 0, waits: false },
        open: [],
      };
      expect(yield* g.facts()).toEqual({ ...nothing, person: g.guest.actsFor });
      // Nobody raises the budget of a job of the start file, and its payer is not named as if they could.
      const own = yield* g.begin("file");
      const deep = yield* g.begin("deep", own);
      const asked = g.turns.ask(g.binding(deep), g.request(uuid()));
      yield* Effect.provideService(asked, Ledger, g.filed("file"));
      expect(yield* g.facts(own.id)).toEqual({ ...nothing, person: null });
      yield* f.run(null);
      const other = yield* f.run(1, "EUR");
      yield* f.cost(other, 1 + draw.cents, 1, "eur");
      yield* f.cost(other, 7, 2, "GBP");
      yield* f.cost(other, 2, 3, "EUR");
      const last = yield* f.ask();
      expect(yield* f.admit(last)).toEqual(yes);
      yield* f.end(last, "unknown");
      yield* f.cost(last, 20);
      const spent = {
        known: 20,
        missing: 2,
        others: [
          { amount: 1 + draw.cents, currency: "EUR" },
          { amount: 7, currency: "GBP" },
        ],
      };
      const facts = {
        person: f.guest.actsFor,
        budget: { row: (yield* f.amounts)[0]!.id, amount: 20 },
        ...spent,
        mixed: { at: 0, waits: false, totals: [] },
        unpriced: { at: expect.any(Number), count: 2, waits: false },
      };
      const show = f.facts();
      expect(yield* show).toEqual({
        ...facts,
        open: [{ reference: last.reference, payer: f.guest.actsFor, unknown: true }],
      });
      yield* f.end(last);
      const { budget } = yield* show;
      expect(yield* show).toEqual({ ...facts, open: [] });
      const next = yield* f.ask();
      expect(yield* f.admit(next)).toMatchObject({
        line: expect.stringMatching(
          /^\$20 of \$20 is spent\. 2 more turns reported no cost in dollars\./u,
        ),
      });
      // What is shown is enough to raise it.
      yield* f.raise(21, budget!.row);
      expect(yield* f.admit(next)).toEqual(yes);
    }),
  depth,
);

it.effect.prop(
  "B6 only the person who started the job raises its budget, from the row they were shown",
  draws,
  (draw) =>
    Effect.gen(function* () {
      const f = yield* lab(draw);
      yield* f.run(20);
      const [first] = yield* f.amounts;
      const denied = [
        f.raise(30, first!.id, f.binding(f.step, [f.host])),
        f.raise(30, first!.id, f.binding(f.step, [f.agent])),
        f.raise(30, first!.id, f.binding(f.step, [f.agent, f.guest])),
        f.raise(30, first!.id, f.binding(f.step, [f.guest, f.host])),
        // An answer to this job's question, sent to another job.
        f.raise(30, first!.id, f.binding(f.last)),
        f.raise(30, first!.id, f.binding(f.last), f.job.id),
      ];
      for (const raise of denied)
        expect(yield* Effect.flip(raise)).toMatchObject(refused("denied"));
      expect(yield* Effect.flip(f.raise(19, first!.id))).toMatchObject(refused("changed"));
      // The person who started it may not raise it from a room they may no longer use.
      yield* f.grant(f.room, "user", f.them, "Delete");
      expect(yield* Effect.flip(f.raise(30, first!.id))).toMatchObject(refused("denied"));
      yield* f.grant(f.room, "user", f.them);
      expect(yield* Effect.flip(f.raise(30, EntryId.make("old")))).toMatchObject(
        refused("changed"),
      );
      const by = f.binding(f.inner);
      yield* f.raise(30, first!.id, by);
      yield* f.raise(30, first!.id, by);
      expect(yield* Effect.flip(f.raise(31, first!.id, by))).toMatchObject(refused("changed"));
      // Two answers to one question raise it once.
      expect(yield* Effect.flip(f.raise(50, first!.id))).toMatchObject(refused("changed"));
      expect((yield* f.amounts).map(({ body }) => body)).toMatchObject([
        { amount: 20, from: null },
        { amount: 30, from: first!.id },
      ]);
      const second = (yield* f.amounts)[1]!.id;
      yield* f.job.close;
      expect(yield* Effect.flip(f.raise(40, second))).toMatchObject(refused("ended"));
      // Nobody stands behind a job of the start file, so nobody raises it.
      const own = yield* f.begin("file");
      const deep = yield* f.begin("deep", own);
      const filed = f.filed("file");
      const from = f.binding(deep);
      const mine = ids();
      const run = <A, E>(effect: Effect.Effect<A, E, Ledger>) =>
        Effect.provideService(effect, Ledger, filed);
      f.work.holder = own.id;
      yield* run(f.turns.ask(from, f.request(mine.reference)));
      expect(yield* run(f.turns.admit(f.guest, mine))).toEqual(yes);
      yield* f.end(mine);
      yield* f.cost(mine, 20);
      const third = (yield* f.amounts).at(-1)!.id;
      const raise = { job: own.id, from: third, amount: 40, mixed: 0, missing: 0, unpriced: 0 };
      expect(yield* Effect.flip(run(f.turns.raise(f.binding(deep), raise)))).toMatchObject(
        refused("denied"),
      );
      const more = ids();
      yield* run(f.turns.ask(from, f.request(more.reference)));
      expect(yield* run(f.turns.admit(f.guest, more))).toMatchObject({
        why: "spent",
        line: "$20 of $20 is spent. No further turn starts until someone stops the job.",
      });
    }),
  depth,
);

it.effect.prop(
  "B7 one unsettled turn per budget and per work, also through a called script",
  draws,
  (draw) =>
    Effect.gen(function* () {
      const f = yield* lab(draw);
      const first = yield* f.ask();
      // The called script's step asks for other work at the same moment, from the same money.
      const second = yield* f.ask({ work: "side" }, f.binding(f.inner));
      const answers = yield* Effect.all([f.admit(first), f.admit(second)], {
        concurrency: "unbounded",
      });
      expect(answers.map((a) => a._tag).toSorted()).toEqual(["wait", "yes"]);
      const [winner, loser] = answers[0]!._tag === "yes" ? [first, second] : [second, first];
      yield* f.end(winner, "unknown");
      expect(yield* f.admit(loser)).toMatchObject(wait("unknown"));
      yield* f.end(winner, "stuck");
      expect(yield* f.admit(loser)).toMatchObject(wait("running"));
      yield* f.cost(winner, 4);
      expect(yield* f.admit(loser)).toEqual(yes);
      // Another job takes the work over while the old turn still runs.
      const g = yield* lab(draw);
      const old = yield* g.ask();
      expect(yield* g.admit(old)).toEqual(yes);
      yield* g.job.close;
      g.work.holder = g.next.id;
      g.work.version = 2;
      const taken = yield* g.ask({ reservation: 2 }, g.binding(g.last));
      expect(yield* g.admit(taken)).toMatchObject(wait("running"));
      yield* g.end(old, "unknown");
      // Stopping the new job would not end the old one's turn, so the line does not offer it.
      const lines = [yield* g.admit(taken)].map((a) => (a._tag === "wait" ? a.line : ""));
      expect(lines[0]).toContain("an earlier job's turn on this work");
      expect(lines[0]).not.toContain("stop the job");
      yield* g.end(old);
      yield* g.cost(old, 25);
      // The old holder's cost is on the old turn, and the new job has money of its own.
      expect(yield* g.admit(taken)).toEqual(yes);
      yield* g.cost(old, 26, 1);
      expect(yield* g.shown(g.next.id)).toMatchObject([{ amount: null }]);
      // A turn that never started owes no cost.
      yield* g.end(taken, "refused");
      expect(yield* g.shown(g.next.id)).toEqual([]);
      const again = yield* g.ask({ reservation: 2 }, g.binding(g.last));
      expect(yield* g.admit(again)).toEqual(yes);
    }),
  depth,
);

// Plants: count a waiting turn as open; hold until a known cost; keep `unknown` as a hold after the ending came.
it.effect.prop(
  "B7 every way a turn can end lets the waiting ones go on, one at a time, and only `unknown` holds without an end",
  {
    ...draws,
    how: Schema.Literals(["ended", "malformed", "stuck", "refused"]),
    unknown: Schema.Boolean,
    costFirst: Schema.Boolean,
    known: Schema.Boolean,
    cents,
  },
  (draw) =>
    Effect.gen(function* () {
      const f = yield* lab(draw);
      f.work.budget = 1000;
      const turns = [yield* f.ask(), yield* f.ask({ work: "side" }), yield* f.ask()];
      expect(yield* f.admit(turns[0]!)).toEqual(yes);
      for (const [i, now] of turns.entries()) {
        const later = turns.slice(i + 1);
        for (const one of later) expect(yield* f.admit(one)).toMatchObject(wait("running"));
        if (draw.unknown) {
          yield* f.end(now, "unknown");
          for (const one of later) expect(yield* f.admit(one)).toMatchObject(wait("unknown"));
        }
        const paid = f.cost(now, draw.known ? draw.cents / 100 : null);
        // The worker sends no cost for a turn that never started.
        const reports =
          draw.how === "refused" ? [f.end(now, "refused")] : [f.end(now, draw.how), paid];
        for (const report of draw.costFirst ? reports.toReversed() : reports) yield* report;
        if (later[0]) expect(yield* f.admit(later[0])).toEqual(yes);
      }
      expect(yield* f.shown()).toEqual([]);
    }),
  depth,
);

// Plant: compare the whole saved request with the room's own record of the start.
it.effect.prop(
  "B7 a job started in a room pays from its own budget, and the first sender of its start may raise it",
  draws,
  (draw) =>
    Effect.gen(function* () {
      const f = yield* setup(draw);
      const { exec, runner } = yield* f.memory();
      yield* exec(f.first);
      const [decision] = yield* decisions(f.ledger, 1);
      const { result } = Schema.decodeUnknownSync(
        Schema.Struct({
          result: Schema.Struct({ to: Schema.Struct({ id: Process.Id, name: Process.Name }) }),
        }),
      )(decision);
      const [starter] = f.chain;
      const turns = PaidTurns.make(
        { project: f.project, computer: f.computer, root: f.root },
        { current: () => Result.fail("unused"), budget: () => Result.succeed(1) },
      );
      const mine = ids();
      yield* turns
        .ask(
          {
            project: f.project,
            computer: f.computer,
            room: f.room,
            senders: f.chain,
            ...result.to,
            program: f.registration,
            version: f.release,
            request: EntryId.make("send"),
          },
          {
            reference: mine.reference,
            agent: yield* f.summon,
            work: "w",
            reservation: 1,
            about: "a",
          },
        )
        .pipe(Effect.provideService(Ledger, runner));
      expect((yield* read(f.ledger, "os/turns")).map(({ body }) => body)).toMatchObject([
        {
          job: result.to.id,
          budget: { key: result.to.id, person: starter.actsFor },
          person: starter.actsFor,
        },
      ]);
    }),
  depth,
);

it.effect.prop(
  "B7 a turn that went further under one attempt never starts under another",
  draws,
  (draw) =>
    Effect.gen(function* () {
      for (const report of ["ended", "malformed", "stuck", "refused", "unknown", "cost"]) {
        const f = yield* lab(draw);
        const mine = yield* f.ask();
        expect(yield* f.admit(mine)).toEqual(yes);
        // The computer died before its claim. Nothing started, so the same turn may ask again.
        const again = { ...mine, attempt: uuid() };
        expect(yield* f.admit(again)).toEqual(yes);
        yield* report === "cost" ? f.cost(again, null) : f.end(again, report);
        expect(yield* f.admit({ ...mine, attempt: uuid() })).toEqual(no("over"));
      }
    }),
  depth,
);

it.effect.prop(
  "B8 a known cost never goes down or away, in any order, whatever became of the job",
  { ...draws, order: Arbitrary.array(cents, { minLength: 7, maxLength: 7 }) },
  (draw) =>
    Effect.gen(function* () {
      const f = yield* lab({ ...draw, order: draw.order[0]! % 2 === 0 });
      const mine = yield* f.ask();
      expect(yield* f.admit(mine)).toEqual(yes);
      yield* f.job.close;
      yield* f.grant(f.room, "user", f.them, "Delete");
      f.work.holder = f.next.id;
      const reports = [
        f.cost(mine, null, 0),
        f.cost(mine, 5, 1),
        f.cost(mine, null, 2),
        f.cost(mine, 4, 3),
        f.cost(mine, 8, 4),
        f.cost(mine, 8, 4),
        f.end(mine),
      ].map((run, index) => ({ run, at: draw.order[index]! }));
      let most = 0;
      for (const { run } of reports.toSorted((a, b) => a.at - b.at)) {
        yield* run;
        const [turn] = yield* f.shown();
        if (turn?._tag !== "turn") continue;
        expect(turn.amount ?? 0).toBeGreaterThanOrEqual(most);
        most = turn.amount ?? 0;
      }
      yield* f.grant(f.room, "user", f.them);
      const other = yield* f.ask({ reservation: 1 }, f.binding(f.last));
      expect(yield* f.admit(other)).toEqual(yes);
      expect((yield* f.rows).at(-1)?.body).toMatchObject({
        evidence: { spend: { known: 0, missing: 0 } },
      });
      expect((yield* f.rows).filter((row) => row.type === "told")).toHaveLength(6);
      // The job that goes on counts the most it heard, whichever report came last.
      const g = yield* lab({ ...draw, order: draw.order[0]! % 2 === 0 });
      const paid = yield* g.ask();
      expect(yield* g.admit(paid)).toEqual(yes);
      const later = [
        g.cost(paid, null, 0),
        g.cost(paid, 5, 1),
        g.cost(paid, null, 2),
        g.cost(paid, 4, 3),
        g.cost(paid, 8, 4),
        g.cost(paid, null, 5),
        g.end(paid),
      ].map((run, index) => ({ run, at: draw.order[index]! }));
      for (const { run } of later.toSorted((a, b) => a.at - b.at)) yield* run;
      expect(yield* g.admit(yield* g.ask())).toEqual(yes);
      expect((yield* g.rows).at(-1)?.body).toMatchObject({
        evidence: { spend: { known: 8, missing: 0 } },
      });
    }),
  depth,
);

// After a lost connection the computer may say null first and the amount a moment later. A null can also be the last word,
// so nothing holds for one: B15 holds for ten. Plants: count only the first report of a turn; take a missing cost for a zero.
it.effect.prop(
  "B8 turns go on, one at a time, while fewer than ten amounts are missing and shown as missing, and none starts once it is there and spends the budget",
  {
    ...draws,
    cents,
    ended: Arbitrary.schema(Schema.Int.check(Schema.isBetween({ minimum: 0, maximum: 3 }))),
    running: Schema.Boolean,
    over: Schema.Boolean,
  },
  (draw) =>
    Effect.gen(function* () {
      const f = yield* lab(draw);
      f.work.budget = draw.cents / 100;
      const amount = draw.cents / 100 + (draw.over ? 1 : 0);
      const facts = f.facts();
      const first = yield* f.run(null);
      for (let missing = 1; missing <= draw.ended; missing++) {
        expect(yield* facts).toMatchObject({ known: 0, missing });
        yield* f.run(null);
      }
      const missing = 1 + draw.ended;
      expect(yield* facts).toMatchObject({ known: 0, missing });
      const last = yield* f.ask();
      const after = yield* f.ask();
      if (draw.running) {
        expect(yield* f.admit(last)).toEqual(yes);
        expect(yield* f.admit(after)).toMatchObject(wait("running"));
      }
      yield* f.cost(first, amount, 1);
      if (draw.running) {
        // The one let through goes on under its yes.
        expect(yield* f.admit(last)).toEqual(yes);
        yield* f.end(last);
        yield* f.cost(last, null);
      }
      const left = draw.ended + (draw.running ? 1 : 0);
      const held = yield* f.admit(after);
      expect(held).toMatchObject(wait("spent"));
      const line = held._tag === "wait" ? held.line : "";
      const said = left === 1 ? "1 more turn" : left + " more turns";
      if (left) expect(line).toContain(said + " reported no cost in dollars.");
      else expect(line).not.toContain("no cost");
      expect(yield* facts).toMatchObject({ known: amount, missing: left });
      yield* f.raise(amount + 1, (yield* f.amounts)[0]!.id);
      expect(yield* f.admit(after)).toEqual(yes);
    }),
  depth,
);

it.effect.prop(
  "B8 two currencies for one turn hold the budget until its person looks",
  draws,
  (draw) =>
    Effect.gen(function* () {
      const f = yield* lab(draw);
      const mine = yield* f.run(5);
      yield* f.cost(mine, 1, 1, "EUR");
      const next = yield* f.ask();
      const held = yield* f.admit(next);
      expect(held).toMatchObject(wait("currency"));
      // The same amount again says a person looked. It does not add money.
      yield* f.raise(20, (yield* f.amounts)[0]!.id);
      expect(yield* f.admit(next)).toEqual(yes);
      expect((yield* f.rows).at(-1)?.body).toMatchObject({
        evidence: { spend: { known: 5, missing: 0, others: [{ amount: 1, currency: "EUR" }] } },
      });
      yield* f.end(next);
      yield* f.cost(next, 2, 0, "EUR");
      yield* f.cost(next, 3, 1);
      expect(yield* f.admit(yield* f.ask())).toMatchObject(wait("currency"));
    }),
  depth,
);

// Plants: refuse the note; leave out its hold; hold again when it is only repeated; add its total to the money.
it.effect.prop(
  "B8 a session total in another currency holds the budget until its person looks, also with no known cost",
  { ...draws, known: Schema.Boolean },
  (draw) =>
    Effect.gen(function* () {
      const f = yield* lab(draw);
      const mine = yield* f.ask();
      expect(yield* f.admit(mine)).toEqual(yes);
      yield* f.end(mine);
      const amount = draw.known ? 5 : null;
      const said = { lowerTotal: { amount: 900, currency: "USD" }, unreadable: true };
      yield* f.cost(mine, amount, 0, "USD", said);
      const spent = { known: amount ?? 0, missing: draw.known ? 0 : 1, others: [] };
      // The other two notes change nothing.
      const next = yield* f.ask();
      expect(yield* f.admit(next)).toEqual(yes);
      expect((yield* f.rows).at(-1)?.body).toMatchObject({ evidence: { spend: spent } });
      yield* f.end(next, "refused");
      const euro = (total: number) => ({
        ...said,
        otherCurrency: { amount: total, currency: "EUR" },
      });
      const last = yield* f.ask();
      for (const [at, total] of [7, 8].entries()) {
        yield* f.cost(mine, amount, 1 + 2 * at, "USD", euro(total));
        expect(yield* f.admit({ ...last, attempt: uuid() })).toMatchObject(wait("currency"));
        yield* f.raise(20, (yield* f.amounts).at(-1)!.id);
        // The same note in a later report asks nobody to look again.
        yield* f.cost(mine, amount, 2 + 2 * at, "USD", euro(total));
        expect(yield* f.status(last.reference)).toEqual({ _tag: "ready" });
      }
      expect(yield* f.admit(last)).toEqual(yes);
      expect((yield* f.rows).at(-1)?.body).toMatchObject({ evidence: { spend: spent } });
    }),
  depth,
);

// Plants: take any newer budget row as a look; show no totals; let the report that came last win; compare the letters of a currency.
it.effect.prop(
  "B8 a raise covers only the costs its person was shown, whichever report came last",
  { ...draws, note: Schema.Boolean },
  (draw) =>
    Effect.gen(function* () {
      const f = yield* lab(draw);
      const mine = yield* f.run(20);
      const facts = f.facts();
      const euro = (total: number, count: number, currency = "EUR") =>
        f.cost(mine, 20, count, "USD", { otherCurrency: { amount: total, currency } });
      const next = yield* f.ask();
      expect(yield* f.admit(next)).toMatchObject(wait("spent"));
      const shown = yield* facts;
      expect(shown.mixed).toEqual({ at: 0, waits: false, totals: [] });
      // It comes while the person reads the question.
      yield* draw.note ? euro(500, 2) : f.cost(mine, 500, 2, "EUR");
      const late = f.raise(40, shown.budget!.row, f.binding(), f.job.id, shown);
      expect(yield* Effect.flip(late)).toMatchObject(refused("changed"));
      expect(yield* f.admit(next)).toMatchObject(wait("currency"));
      const now = yield* facts;
      const total = (amount: number) => ({ amount, currency: "EUR" });
      expect(now).toMatchObject({
        others: draw.note ? [] : [total(500)],
        mixed: { waits: true, totals: draw.note ? [total(500)] : [] },
      });
      yield* f.raise(40, now.budget!.row, f.binding(), f.job.id, now);
      const status = f.status(next.reference);
      expect(yield* status).toEqual({ _tag: "ready" });
      expect((yield* facts).mixed.waits).toBe(false);
      if (draw.note) {
        // An old report overtaken by a newer one, and the same amount in other letters, are no news.
        yield* euro(7, 1);
        expect(yield* status).toEqual({ _tag: "ready" });
        yield* euro(500, 3, "eur");
        expect(yield* status).toEqual({ _tag: "ready" });
        expect((yield* facts).mixed.totals).toEqual([total(500)]);
        yield* euro(8, 4);
        expect(yield* status).toMatchObject(wait("currency"));
        // News about an older turn is news, also after news about a newer one.
        const second = yield* f.ask();
        yield* f.raise(60, (yield* f.amounts).at(-1)!.id);
        expect(yield* f.admit(second)).toEqual(yes);
        yield* f.end(second);
        yield* f.cost(second, 1, 0, "USD", { otherCurrency: total(3) });
        const old = yield* facts;
        yield* euro(9, 5);
        const again = f.raise(70, old.budget!.row, f.binding(), f.job.id, old);
        expect(yield* Effect.flip(again)).toMatchObject(refused("changed"));
        yield* f.raise(70, old.budget!.row);
        expect(yield* status).toEqual({ _tag: "ready" });
      }
    }),
  depth,
);

/** How a turn can come to an end with no cost in dollars. */
const silences = {
  how: Schema.Literals(["ended", "malformed", "stuck"]),
  silent: Arbitrary.array(Arbitrary.schema(Schema.Literals(["none", "below", "euro"])), {
    minLength: TEN,
    maxLength: TEN,
  }),
};
type Silence = "none" | "below" | "euro";
/** One quick turn from its request to its end, with no cost in dollars. */
const quiet = Effect.fnUntraced(function* (
  f: Lab,
  silence: Silence,
  how = "ended",
  from = f.binding(),
) {
  const mine = yield* f.ask({}, from);
  expect(yield* f.admit(mine)).toEqual(yes);
  yield* f.end(mine, how);
  yield* f.cost(
    mine,
    silence === "none" ? null : silence === "below" ? -1 : 900,
    0,
    silence === "euro" ? "EUR" : "USD",
  );
  return mine;
});
/** The newest budget row of one job. */
const last = (f: Lab, job = f.job.id) => Effect.map(f.facts(job), ({ budget }) => budget!.row);
const lineOf = (answer: { readonly _tag: string; readonly line?: string }) => answer.line;

// Plants: no hold; hold one turn early or late; count refused turns or known costs; count by step; count another job's turns;
// one look for good; a look that covers nothing; show only the new ones; look at the missing before the spent.
it.effect.prop(
  "B15 ten turns with no cost hold the next one until its person looks, and each look allows ten more",
  {
    ...draws,
    ...silences,
    known: Arbitrary.schema(Schema.Int.check(Schema.isBetween({ minimum: 0, maximum: 8 }))),
    cents,
    more: Schema.Boolean,
  },
  (draw) =>
    Effect.gen(function* () {
      const f = yield* lab(draw);
      f.work.budget = 60;
      const person = f.guest.actsFor;
      const known = draw.cents / 100;
      const spent = "$" + (Number.isInteger(known) ? known : known.toFixed(2));
      const until = `No further turn starts until ${person} looks and confirms the budget, or someone stops the job.`;
      const round = Effect.gen(function* () {
        for (const [i, silence] of draw.silent.entries()) {
          // The scripts a job calls spend for it too.
          yield* quiet(f, silence, draw.how, f.binding(i % 2 ? f.inner : f.step));
          if (i !== draw.known) continue;
          // What never started owes nothing.
          const never = yield* f.ask();
          expect(yield* f.admit(never)).toEqual(yes);
          yield* f.end(never, "refused");
        }
      });
      const paid = yield* f.run(known);
      yield* round;
      const next = yield* f.ask();
      const held = yield* f.admit(next);
      expect(held).toMatchObject(wait("missing"));
      expect(lineOf(held)).toBe(
        `10 turns reported no cost in dollars, and ${spent} of $60 is known to be spent. ${until}`,
      );
      expect(yield* f.status(next.reference)).toEqual(held);
      expect(yield* f.facts()).toMatchObject({
        known,
        missing: 10,
        unpriced: { count: 10, waits: true },
      });
      // Another job has turns and a budget of its own.
      const holder = { holder: f.work.holder };
      f.work.holder = f.next.id;
      yield* quiet(f, "none", "ended", f.binding(f.last));
      Object.assign(f.work, holder);
      const budget = draw.more ? 61 : 60;
      yield* f.raise(budget, yield* last(f));
      expect(yield* f.status(next.reference)).toEqual({ _tag: "ready" });
      expect(yield* f.facts()).toMatchObject({ missing: 10, unpriced: { count: 0, waits: false } });
      yield* round;
      const again = yield* f.admit(next);
      expect(again).toMatchObject(wait("missing"));
      expect(lineOf(again)).toBe(
        `20 turns reported no cost in dollars, 10 of them since ${person} last looked, and ${spent} of $${budget} is known to be spent. ${until}`,
      );
      // A spent budget needs more money, and the same yes covers the missing turns, so that is what it says.
      yield* f.cost(paid, budget, 1);
      const spentToo = yield* f.admit(next);
      expect(spentToo).toMatchObject(wait("spent"));
      expect(lineOf(spentToo)).toContain("20 more turns reported no cost in dollars.");
      yield* f.raise(budget + 1, yield* last(f));
      expect(yield* f.admit(next)).toEqual(yes);
      expect((yield* f.rows).at(-1)?.body).toMatchObject({
        evidence: { spend: { known: budget, missing: 20 } },
      });
    }),
  depth,
);

// Plant: leave the missing turns out of the line, though the same yes covers them.
it.effect.prop(
  "B15 a hold for two currencies says how many turns are missing, since one yes covers both",
  draws,
  (draw) =>
    Effect.gen(function* () {
      const f = yield* lab(draw);
      for (let i = 1; i < TEN; i++) yield* quiet(f, "none");
      const both = yield* f.run(5);
      yield* f.cost(both, 1, 1, "EUR");
      const next = yield* f.ask();
      const held = yield* f.admit(next);
      expect(held).toMatchObject(wait("currency"));
      expect(lineOf(held)).toBe(
        `A turn reported its cost in two currencies. 9 turns reported no cost in dollars. No further turn starts until ${f.guest.actsFor} looks and confirms the budget, or someone stops the job.`,
      );
      yield* f.raise(20, yield* last(f));
      expect(yield* f.admit(next)).toEqual(yes);
      yield* f.end(next);
      yield* f.cost(next, null);
      expect(yield* f.facts()).toMatchObject({ missing: 10, unpriced: { count: 1 } });
      // The turn of two currencies can be the missing one itself, and is still one turn.
      const g = yield* lab(draw);
      const only = yield* g.ask();
      expect(yield* g.admit(only)).toEqual(yes);
      yield* g.end(only);
      yield* g.cost(only, null, 0, "USD", { otherCurrency: { amount: 3, currency: "EUR" } });
      const one = yield* g.admit(yield* g.ask());
      expect(lineOf(one)).toMatch(
        /^A turn reported its cost in two currencies\. 1 turn reported no cost in dollars\. No/u,
      );
    }),
  depth,
);

// Plants: keep the turn on the count; subtract what was missing at the look from what is missing now.
it.effect.prop(
  "B16 a late amount takes its turn off the count and wakes the next one, and it may spend the budget",
  {
    ...draws,
    ...silences,
    which: Arbitrary.schema(Schema.Int.check(Schema.isBetween({ minimum: 0, maximum: 9 }))),
    cents,
  },
  (draw) =>
    Effect.gen(function* () {
      for (const over of [false, true]) {
        const f = yield* lab(draw);
        f.work.budget = 60;
        // A turn with euros and dollars is held for its two currencies instead.
        const round = Effect.forEach(draw.silent, (silence) =>
          quiet(f, silence === "euro" ? "none" : silence, draw.how),
        );
        const old = (yield* round)[draw.which]!;
        yield* f.raise(60, yield* last(f));
        const turns = yield* round;
        const next = yield* f.ask();
        // An amount for a turn its person looked at is money, and frees nothing.
        yield* f.cost(old, 1, 1);
        const held = yield* f.admit(next);
        expect(held).toMatchObject(wait("missing"));
        expect(lineOf(held)).toMatch(
          /^19 turns reported no cost in dollars, 10 of them since .+ last looked, and \$1 of \$60 is known/u,
        );
        if (held._tag !== "wait") return yield* Effect.die(held);
        const woken = yield* Effect.forkChild(f.on(f.turns.changed(held.after)));
        const amount = over ? 60 : draw.cents / 100;
        yield* f.cost(turns[draw.which]!, amount, 1);
        yield* Fiber.join(woken);
        expect(yield* f.facts()).toMatchObject({
          known: 1 + amount,
          missing: 18,
          unpriced: { count: 9, waits: false },
        });
        if (over) {
          const spent = yield* f.admit(next);
          expect(spent).toMatchObject(wait("spent"));
          expect(lineOf(spent)).toContain("18 more turns reported no cost in dollars.");
          yield* f.raise(100, yield* last(f));
        }
        expect(yield* f.admit(next)).toEqual(yes);
      }
    }),
  depth,
);

// Plants: check the count alone; check the place alone; take the same yes again as a new look.
it.effect.prop(
  "B17 a yes covers only the missing turns its person was shown, and only once",
  draws,
  (draw) =>
    Effect.gen(function* () {
      for (const news of ["turn", "amount", "both"]) {
        const f = yield* lab(draw);
        const first = yield* quiet(f, "none");
        const turns = news === "turn" ? TEN - 2 : TEN - 1;
        for (let i = 0; i < turns; i++) yield* quiet(f, "none");
        const shown = yield* f.facts();
        if (news !== "turn") yield* f.cost(first, 1, 1);
        if (news !== "amount") yield* quiet(f, "none");
        const row = yield* last(f);
        const late = f.raise(30, row, f.binding(), f.job.id, shown);
        expect(yield* Effect.flip(late)).toMatchObject(refused("changed"));
        expect(yield* f.amounts).toHaveLength(1);
        if (news === "amount") yield* quiet(f, "none");
        const next = yield* f.ask();
        expect(yield* f.admit(next)).toMatchObject(wait("missing"));
        const now = yield* f.facts();
        const by = f.binding();
        yield* f.raise(20, row, by, f.job.id, now);
        for (let i = 0; i < TEN; i++) yield* quiet(f, "none");
        // The same yes comes again. It was counted.
        yield* f.raise(20, row, by, f.job.id, now);
        expect(yield* f.amounts).toHaveLength(2);
        expect(yield* f.admit(next)).toMatchObject(wait("missing"));
      }
    }),
  depth,
);

// Plant: let the payer of the turns confirm.
it.effect.prop(
  "B18 a job of the start file waits after ten turns with no cost, and only a late amount or a stop ends that",
  { ...draws, cents },
  (draw) =>
    Effect.gen(function* () {
      const f = yield* lab(draw);
      const own = yield* f.begin("file");
      const deep = yield* f.begin("deep", own);
      f.work.holder = own.id;
      const run = <A, E>(effect: Effect.Effect<A, E, Ledger>) =>
        Effect.provideService(effect, Ledger, f.filed("file"));
      const ask = Effect.gen(function* () {
        const mine = ids();
        yield* run(f.turns.ask(f.binding(deep), f.request(mine.reference)));
        return mine;
      });
      const turns = yield* Effect.forEach(Array.from({ length: TEN }), () =>
        Effect.gen(function* () {
          const mine = yield* ask;
          expect(yield* run(f.turns.admit(f.guest, mine))).toEqual(yes);
          yield* f.end(mine);
          yield* f.cost(mine, null);
          return mine;
        }),
      );
      const next = yield* ask;
      expect(yield* run(f.turns.admit(f.guest, next))).toEqual({
        ...wait("missing"),
        after: expect.anything(),
        line: "10 turns reported no cost in dollars, and $0 of $20 is known to be spent. No further turn starts until someone stops the job.",
      });
      const { missing, unpriced } = yield* f.facts(own.id);
      const yesOf = {
        job: own.id,
        from: yield* last(f, own.id),
        amount: 20,
        mixed: 0,
        missing,
        unpriced: unpriced.at,
      };
      expect(yield* Effect.flip(run(f.turns.raise(f.binding(deep), yesOf)))).toMatchObject(
        refused("denied"),
      );
      yield* f.cost(turns[0]!, Math.min(draw.cents, 1999) / 100, 1);
      expect(yield* run(f.turns.admit(f.guest, next))).toEqual(yes);
    }),
  depth,
);

it.effect.prop(
  "B9 a stop question shows each unsettled turn of the job once, also of a step that ended",
  draws,
  (draw) =>
    Effect.gen(function* () {
      const f = yield* lab(draw);
      expect(yield* f.shown()).toEqual([]);
      yield* f.run(1);
      const mine = yield* f.ask({}, f.binding(f.inner));
      expect(yield* f.shown()).toEqual([]);
      yield* f.admit(mine);
      yield* f.inner.close;
      yield* f.inner.release;
      const turn = { _tag: "turn", id: mine.reference, room: f.room, payer: f.member };
      const [running] = yield* f.shown();
      expect(running).toMatchObject({ ...turn, active: true, amount: null });
      for (const other of [f.step, f.called, f.inner, f.next])
        expect(yield* f.shown(other.id)).toEqual([]);
      yield* f.end(mine);
      const [ended] = yield* f.shown();
      expect(ended).toMatchObject({ ...turn, active: false, amount: null });
      expect(ended!.revision).not.toBe(running!.revision);
      yield* f.cost(mine, 2);
      expect(yield* f.shown()).toEqual([]);
    }),
  depth,
);

it.effect.prop(
  "B10 only the project's runner writes these rows, and nothing extra fits in them",
  draws,
  (draw) =>
    Effect.gen(function* () {
      const f = yield* lab(draw);
      for (const stream of ["os/turns", "os/budgets"])
        expect(
          yield* Effect.flip(
            f.client.append(stream, EntryId.make(uuid()), { type: "yes", body: {} }),
          ),
        ).toMatchObject({ _tag: "AdmissionRefused" });
      const mine = ids();
      const extra = { text: "private words" };
      const from = f.binding();
      const raise = { job: f.job.id, from: "x", amount: 1, mixed: 0, missing: 0, unpriced: 0 };
      const nothing = [
        f.on(f.turns.ask(from, { ...f.request(mine.reference), ...extra })),
        f.admit({ ...mine, ...extra }),
        f.record({ _tag: "stuck", ...mine, ...extra }),
        f.record({
          _tag: "cost",
          ...mine,
          count: 0,
          cost: { amount: 1, currency: "USD", ...extra },
        }),
        f.record({
          _tag: "cost",
          ...mine,
          count: 0,
          cost: { amount: 1, currency: "x".repeat(33) },
        }),
        f.on(f.turns.raise(from, { ...raise, ...extra })),
        f.on(f.turns.raise(from, { ...raise, amount: -1 })),
        f.on(f.turns.raise(from, { ...raise, missing: -1 })),
      ];
      for (const run of nothing) expect(yield* Effect.flip(run)).toMatchObject(refused("invalid"));
      for (const away of [
        { ...from, project: ProjectId.make("elsewhere") },
        { ...from, computer: Process.Place.make("elsewhere") },
      ])
        expect(
          yield* Effect.flip(f.on(f.turns.ask(away, f.request(mine.reference)))),
        ).toMatchObject(refused("denied"));
      expect(yield* f.rows).toEqual([]);
      expect(yield* f.amounts).toEqual([]);
    }),
  depth,
);

it.effect.prop(
  "B11 a yes and a no keep what was read",
  draws,
  (draw) =>
    Effect.gen(function* () {
      const revision = (f: Lab, stream: string) =>
        f.ledger.transaction((tx) => tx.head(stream).revision);
      for (const lost of [false, true]) {
        const f = yield* lab(draw);
        yield* f.run(3);
        yield* f.run(null);
        const { id: row } = (yield* f.amounts)[0]!;
        const mine = yield* f.ask();
        if (lost) f.work.version = 2;
        const expected = {
          registration: yield* revision(f, "processes/" + f.step.name),
          reservation: { holder: f.job.id, version: lost ? 2 : 1 },
          about: "brief 1",
          members: yield* revision(f, "identity/membership"),
          tree: yield* revision(f, "os/tree"),
          grants: yield* revision(f, "permissions/relationships"),
          pauses: yield* revision(f, "os/pauses"),
          turns: yield* revision(f, "os/turns"),
          open: [],
          budget: { row, amount: 20 },
          spend: { known: 3, missing: 1, others: [] },
        };
        yield* f.admit(mine);
        const evidence = Effect.map(f.rows, (rows) =>
          rows.find(({ id }) => id === EntryId.make(mine.attempt)),
        );
        const first = yield* evidence;
        expect(first?.body).toMatchObject({ _tag: lost ? "no" : "yes", evidence: expected });
        yield* f.step.close;
        yield* f.raise(90, row, f.binding(f.job)).pipe(Effect.ignore);
        yield* f.admit(mine);
        expect(yield* evidence).toEqual(first);
      }
      const f = yield* lab(draw);
      const running = yield* f.ask();
      expect(yield* f.admit(running)).toEqual(yes);
      const lost = yield* f.ask({ reservation: 2 });
      expect(yield* f.admit(lost)).toEqual(no("lost"));
      expect((yield* f.rows).at(-1)?.body).toMatchObject({
        evidence: { open: [running.reference] },
      });
      // Its own yes was lost, and the work moved before it was asked for again. That no is what a step shows.
      f.work.version = 2;
      expect(yield* f.admit({ ...running, attempt: uuid() })).toEqual(no("lost"));
      expect(yield* f.status(running.reference)).toEqual(no("lost"));
    }),
  depth,
);

it.effect.prop(
  "B13 somebody else's answer waits for the session's person and costs nothing",
  draws,
  (draw) =>
    Effect.gen(function* () {
      const f = yield* lab(draw);
      for (const senders of [[f.host], [f.host, f.guest], [f.guest, f.host]] as const) {
        const mine = yield* f.ask({}, f.binding(f.step, senders));
        const held = yield* f.admit(mine);
        expect(held).toMatchObject(wait("person"));
        if (held._tag !== "wait") return yield* Effect.die(held);
        expect(held.line).toContain(f.owner);
        expect(held.line).toContain(f.member);
      }
      expect(yield* f.shown()).toEqual([]);
      expect(yield* f.amounts).toEqual([]);
      // The person's own request goes on beside it, and so does one of their own agent.
      for (const senders of [[f.guest], [f.agent, f.guest]] as const) {
        const own = yield* f.ask({}, f.binding(f.step, senders));
        expect(yield* f.admit(own)).toEqual(yes);
        yield* f.end(own);
        yield* f.cost(own, 1);
      }
    }),
  depth,
);

it.effect("a row nobody can read answers nothing, rather than losing a cost", () =>
  Effect.gen(function* () {
    const f = yield* lab({ id: 1, word: 2, order: true });
    yield* f.run(20);
    const mine = yield* f.ask();
    yield* f.runner.append("os/turns", EntryId.make("odd"), { type: "told", body: { odd: 1 } });
    expect(yield* Effect.flip(f.admit(mine))).toMatchObject(refused("unavailable"));
    expect(
      Result.isFailure(yield* Effect.result(f.on(f.turns.ask(f.binding(), f.request(uuid()))))),
    ).toBe(true);
  }),
);

// Plant: look for a start row that equals what runs now.
it.effect.prop(
  "a service of the start file asks for paid turns from the same budget after it changes its version",
  draws,
  (draw) =>
    Effect.gen(function* () {
      const f = yield* service(draw.id, draw.order);
      const p = yield* f.open();
      const { change } = yield* f.start(p);
      const { people, ledger } = f;
      const { project, place } = f.host.computer;
      const turns = PaidTurns.make(
        { project, computer: place, root: f.root },
        { current: () => Result.fail("unused"), budget: () => Result.succeed(30) },
      );
      const { runner } = yield* stamped(Context.make(Ledger, ledger), [people.host]);
      const agent = yield* people.summon;
      const ask = (version: string) =>
        turns
          .ask(
            {
              project,
              computer: place,
              room: "etc",
              senders: [people.guest],
              name: change.name,
              id: change.id,
              program: change.registration,
              version,
              request: EntryId.make("send-" + version),
            },
            { reference: uuid(), agent, work: "w", reservation: 1, about: "a" },
          )
          .pipe(Effect.provideService(Ledger, runner));
      yield* ask(change.from);
      expect((yield* p.changeService(change))._tag).toBe("selected");
      yield* ask(change.to);
      const saved = (yield* read(ledger, "os/turns")).map(({ body }) => body);
      const same = { job: change.id, budget: { key: change.id } };
      expect(saved).toMatchObject([
        { ...same, step: { version: change.from } },
        { ...same, step: { version: change.to } },
      ]);
    }),
  depth,
);

it.effect.prop(
  "B19 a turn's saved request is read back by its reference, with the people the project saved, and no other id finds one",
  draws,
  (draw) =>
    Effect.gen(function* () {
      const f = yield* lab(draw);
      const asked = (reference: string, ledger = f.ledger) =>
        ledger.transaction((tx) => PaidTurns.asked(tx, reference));
      expect(yield* asked(uuid())).toEqual(Result.succeed(Option.none()));
      const mine = yield* f.ask({}, f.binding(f.step, [f.guest, f.host]));
      const other = yield* f.ask({ work: "side" }, f.binding(f.inner));
      const saved = Option.getOrThrow(Result.getOrThrow(yield* asked(mine.reference)));
      expect(saved).toMatchObject({
        reference: mine.reference,
        agent: f.agent,
        job: f.job.id,
        room: f.room,
        senders: [f.guest, f.host],
        payer: f.agent.actsFor,
      });
      expect(yield* f.admit(other)).toEqual(yes);
      yield* f.end(other);
      // An attempt has a row of its own beside the request, under an id of the same shape.
      expect(yield* asked(other.attempt)).toEqual(Result.succeed(Option.none()));
      expect(Option.getOrThrow(Result.getOrThrow(yield* asked(other.reference)))).toMatchObject({
        job: f.job.id,
        senders: [f.guest],
      });
      const broken = wrap(f.ledger, (tx) => ({
        ...tx,
        read: (stream, ...rest) => {
          const page = tx.read(stream, ...rest);
          return { ...page, entries: page.entries.map((row) => ({ ...row, body: "x" })) };
        },
      }));
      expect(Result.isFailure(yield* asked(mine.reference, broken))).toBe(true);
    }),
  depth,
);
