import { expect, it } from "@effect/vitest";
import * as updates from "@kalfa/fabrika/tickets/pending_updates";
import type { Receipt, Update, Why } from "@kalfa/fabrika/tickets/sync_log";
import { child, EntryId, EntryName, Ledger, RemoteLedger } from "@kalfa/ledger";
import * as Memory from "@kalfa/ledger/memory";
import { Process, Program } from "@kalfa/program";
import { JournalLedger, ProcessLedger, SupervisorLedger } from "@kalfa/program/ledger";
import { runsFor } from "@kalfa/quality/vitest";
import { Duration, Effect, Fiber, Layer, Result, Schema } from "effect";
import { TestClock } from "effect/testing";

import {
  type Bench,
  bench,
  type Life,
  linkOf,
  Move,
  pace,
  provider,
  receiptOf,
  replacement,
  syncing,
  tick,
  updateFor,
  writer,
} from "./TicketSync.test-support.ts";
import { memory, project } from "./Tracker.test-support.ts";
import { TicketAdmission, tracker } from "./Tracker.ts";

type Update = typeof Update.Type;
type Receipt = typeof Receipt.Type;
type Why = typeof Why.Type;
const depth = { arbitrary: { runs: runsFor({ fast: 3, full: 15 }) } };
const few = (most: number) =>
  Schema.Array(Move).check(Schema.isMinLength(2), Schema.isMaxLength(most));
const refusals = ["denied", "unavailable", "invalid"] as const;
const whys: readonly Why[] = [
  ...refusals.map((reason) => ({ _tag: "refused", reason }) as const),
  { _tag: "unknown" },
  { _tag: "different" },
];
const WhyAt = Schema.Int.check(Schema.isBetween({ minimum: 0, maximum: whys.length - 1 }));
/** A change of a ticket that is not a new one. */
const Later = Schema.Struct({
  kind: Schema.Literals(["assign", "plan", "add", "reword", "settle", "meet"]),
  at: Move.fields.at,
});

/** Ends the host of one program at its first save, just before the save is kept or just after. */
const cut = (which: "updates" | "log", moment: "before" | "after") => {
  let done = false;
  return (ledger: Ledger["Service"], by: string) =>
    by !== which
      ? ledger
      : Ledger.of({
          ...ledger,
          transaction: (step) =>
            Effect.suspend(() => {
              if (done) return ledger.transaction(step);
              let saving = false;
              return ledger
                .transaction((tx) =>
                  step({
                    ...tx,
                    append: (...entry) => {
                      saving = true;
                      if (moment === "before") throw new Error("stopped");
                      return tx.append(...entry);
                    },
                  }),
                )
                .pipe(
                  Effect.exit,
                  Effect.flatMap((ended) => {
                    if (!saving) return ended;
                    done = true;
                    return Effect.never;
                  }),
                );
            }),
        });
};
const tagged = <E extends { readonly name: string }>(all: readonly E[], name: string) =>
  all.filter((event) => event.name === name);

// Plant: read only the newest revision of each ticket.
it.effect.prop(
  "S1 every saved change leaves as it was saved, oldest first in each ticket, wherever the program was started again",
  {
    before: few(5),
    after: few(4),
    stops: Schema.Array(Schema.Boolean).check(Schema.isMinLength(1), Schema.isMaxLength(4)),
  },
  ({ before, after, stops }) =>
    Effect.gen(function* () {
      const b = yield* bench();
      for (const move of before) yield* b.change(move);
      let app = yield* b.open();
      let confirmed = 0;
      for (let round = 0; confirmed < b.owed.length || round < 2; round++) {
        expect(round, "a change was never offered").toBeLessThan(40);
        if (round === 1) for (const move of after) yield* b.change(move);
        if (round === 0 || stops[round]) {
          yield* app.close;
          app = yield* b.open();
        }
        yield* tick;
        for (const update of (yield* b.sent).slice(confirmed)) {
          yield* b.apply(app, update);
          confirmed++;
        }
      }
      const sent = yield* b.sent;
      const byTicket = (all: readonly Update[]) => all.toSorted((x, y) => x.ticket - y.ticket);
      expect(byTicket(sent)).toEqual(byTicket(b.owed.map((change) => updateFor(change))));
    }).pipe(Effect.scoped),
  depth,
);

// Plant: make a new offer each time the step runs.
for (const moment of ["before", "after"] as const)
  it.effect.prop(
    `S2 a step stopped just ${moment} its save hands out the same offers when it runs again, and saves each once`,
    {
      tickets: Schema.Int.check(Schema.isBetween({ minimum: 1, maximum: 3 })),
      stops: Schema.Boolean,
    },
    ({ tickets, stops }) =>
      Effect.gen(function* () {
        const b = yield* bench();
        for (let n = 0; n < tickets; n++) yield* b.file();
        const first = yield* b.open({ wrap: cut("updates", moment) });
        yield* tick;
        yield* first.close;
        expect(yield* b.sent).toEqual([]);
        const saved = yield* b.facts;
        expect(saved).toHaveLength(moment === "after" ? tickets : 0);
        // A change that came in between is not part of what the step saved.
        yield* b.file();
        if (stops) yield* (yield* b.open({ wrap: cut("log", moment) })).close;
        yield* b.open();
        yield* tick;
        yield* tick;
        const facts = yield* b.facts;
        expect(facts.slice(0, saved.length)).toEqual(saved);
        expect(facts.map(({ update }) => update)).toEqual(b.owed.map((each) => updateFor(each)));
        expect(yield* b.sent).toEqual(b.owed.map((each) => updateFor(each)));
        const steps = new Set(facts.map(({ step }) => step.delivery));
        expect(steps.size).toBe(moment === "after" ? 2 : 1);
      }).pipe(Effect.scoped),
    depth,
  );

interface Claim {
  readonly what: string;
  readonly update: Update;
  readonly receipt: Receipt;
  /** What the provider saved, if it saved anything. */
  readonly saved?: Receipt;
}
/** Every way a confirmation can be about something else, each with only that one thing wrong. */
const claims = (update: Update): readonly Claim[] => {
  const right = receiptOf(update);
  const claimed = (what: string, change: Partial<Receipt>): Claim => {
    const receipt = { ...right, ...change };
    return { what, update, receipt, saved: receipt };
  };
  const other = <U extends Update>(what: string, changed: U): Claim => ({
    what,
    update: changed,
    receipt: { ...right, revision: changed.revision },
  });
  return [
    { what: "no saved answer", update, receipt: right },
    claimed("the receipt's update", { update: "another" }),
    claimed("the receipt's revision", { revision: update.revision + 1 }),
    claimed("the receipt's provider", { link: { ...right.link, provider: replacement } }),
    // From here on the provider's true answer is saved, as the first of these brings it.
    { what: "the receipt's id", update, receipt: { ...right, id: "another" }, saved: right },
    { what: "the receipt's time", update, receipt: { ...right, at: right.at + 1 } },
    other("the revision", { ...update, revision: update.revision + 1 }),
    ...(update._tag === "create"
      ? [other("the provider", { ...update, provider: replacement })]
      : [
          claimed("the receipt's outside ticket", { link: { ...right.link, id: "another" } }),
          claimed("the receipt's address", { link: { ...right.link, address: "another" } }),
          other("the outside ticket", { ...update, link: { ...update.link, id: "another" } }),
        ]),
    ...(update._tag === "criterion"
      ? [
          other("the opening", { ...update, opening: update.opening + 1 }),
          other("the criterion", { ...update, criterion: update.criterion + 1 }),
        ]
      : []),
  ];
};

// Plants: leave out each check of `confirm`, one at a time.
for (const kind of ["create", "edit", "criterion"] as const)
  it.effect.prop(
    `S3 only the provider's own receipt for this ${kind} clears it, and anything else is rejected`,
    {
      line: Schema.Literals(["add", "reword", "settle", "meet"]),
      plain: Schema.Literals(["assign", "plan"]),
    },
    ({ line, plain }) =>
      Effect.gen(function* () {
        const b = yield* bench();
        let owed = yield* b.file();
        let app = yield* b.open();
        yield* tick;
        if (kind !== "create") {
          yield* b.apply(app, updateFor(owed));
          owed = yield* b.change({ kind: kind === "edit" ? plain : line, at: 0 });
          yield* tick;
          yield* tick;
        }
        const update = updateFor(owed);
        expect((yield* b.sent).at(-1)).toEqual(update);
        const standing = { _tag: "offered", update, offers: 1 };
        const told = (yield* b.events("log")).length;
        let wrong = 0;
        for (const { what, update: about, receipt, saved } of claims(update)) {
          if (saved) yield* b.answer(update, { _tag: "applied", receipt: saved });
          yield* app.confirm(about, receipt);
          yield* tick;
          const events = (yield* b.events("log")).slice(told);
          expect(tagged(events, "rejected"), what).toHaveLength(++wrong);
          expect(events, what).toHaveLength(wrong);
          expect(yield* b.standing(owed.id), what).toEqual(standing);
        }
        // The right receipt, but the script now holds another process under the provider's name.
        yield* app.close;
        app = yield* b.open({ by: replacement });
        yield* app.confirm(update, receiptOf(update));
        yield* tick;
        expect(yield* b.standing(owed.id)).toEqual(standing);
        yield* app.close;
        app = yield* b.open();
        yield* app.confirm(update, receiptOf(update));
        yield* tick;
        expect(yield* b.standing(owed.id)).toEqual({
          _tag: "confirmed",
          update,
          receipt: receiptOf(update),
        });
      }).pipe(Effect.scoped),
    depth,
  );

// Plants: take an answer from any process; take an update that was not the offered one.
it.effect.prop(
  "S3 a provider's host saves an answer only for its own process and for exactly what was offered",
  {
    kind: Schema.Literals(["create", "assign", "plan", "add", "reword", "settle", "meet"]),
    why: Schema.NullOr(WhyAt),
  },
  ({ kind, why }) =>
    Effect.gen(function* () {
      const b = yield* bench();
      let owed = yield* b.file();
      const app = yield* b.open();
      yield* tick;
      if (kind !== "create") {
        yield* b.apply(app, updateFor(owed));
        owed = yield* b.change({ kind, at: 0 });
        yield* tick;
        yield* tick;
      }
      const update = updateFor(owed);
      const before = yield* b.facts;
      const standing = { _tag: "offered", update, offers: 1 };
      expect(yield* b.standing(owed.id)).toEqual(standing);
      const outcome = (about: Update, by?: string) =>
        why === null
          ? ({ _tag: "applied", receipt: receiptOf(about, by) } as const)
          : ({ _tag: "missed", why: whys[why]! } as const);
      const refused = { reason: "denied" };
      const stranger = b.answer(update, outcome(update, replacement), replacement);
      expect(yield* Effect.flip(stranger)).toMatchObject(refused);
      const others: Update[] = [
        { ...update, id: update.id + "x" },
        { ...update, ticket: update.ticket + 1 },
        { ...update, revision: update.revision + 1 },
      ];
      if (update._tag !== "create")
        others.push({ ...update, link: { ...update.link, id: "another" } });
      if (update._tag === "criterion") others.push({ ...update, opening: update.opening + 1 });
      for (const other of others)
        expect(
          yield* Effect.flip(b.answer(other, outcome(other))),
          JSON.stringify(other),
        ).toMatchObject(refused);
      expect(yield* b.facts).toEqual(before);
      expect(yield* b.standing(owed.id)).toEqual(standing);
    }).pipe(Effect.scoped),
  depth,
);

// Plants: count `unknown` as confirmed; let a failure nobody at the provider saved block a ticket.
it.effect.prop(
  "S4 refused, unknown and different stay apart and owed, and only a true `different` holds back the ticket's later changes",
  { change: Later, reason: Schema.Literals(refusals) },
  ({ change, reason }) =>
    Effect.gen(function* () {
      const b = yield* bench();
      const said: readonly { readonly why: Why; readonly saved: boolean }[] = [
        { why: { _tag: "refused", reason }, saved: true },
        { why: { _tag: "unknown" }, saved: true },
        { why: { _tag: "different" }, saved: true },
        // Somebody sent this by hand. The provider never said it.
        { why: { _tag: "different" }, saved: false },
      ];
      const first = yield* Effect.forEach(said, () => b.file());
      const app = yield* b.open();
      yield* tick;
      for (const [n, { why, saved }] of said.entries()) {
        const update = updateFor(first[n]!);
        if (saved) yield* b.answer(update, { _tag: "missed", why });
        yield* app.fail(update, why);
      }
      const next = yield* Effect.forEach(said, (_, n) =>
        b.change({ ...change, at: n + said.length * (change.at % 9) }),
      );
      yield* tick;
      const standing = (offers: number) =>
        said.map(({ why, saved }, n) => {
          const update = updateFor(first[n]!);
          return why._tag === "different" && saved
            ? { _tag: "different", update }
            : { _tag: "failed", update, why, offers };
        });
      expect(yield* Effect.forEach(first, ({ id }) => b.standing(id))).toEqual(standing(1));
      yield* TestClock.adjust("70 seconds");
      expect(yield* Effect.forEach(first, ({ id }) => b.standing(id))).toEqual(standing(2));
      const again = [0, 1, 3].map((n) => updateFor(first[n]!));
      expect(yield* b.sent).toEqual([...first.map((each) => updateFor(each)), ...again]);
      for (const { id } of next) expect(yield* b.standing(id)).toEqual({ _tag: "waiting" });
      // The three others go on, and each later change leaves once its ticket's first one is confirmed.
      for (const update of again) yield* b.apply(app, update);
      yield* tick;
      yield* tick;
      expect((yield* b.sent).slice(-3)).toEqual([0, 1, 3].map((n) => updateFor(next[n]!)));
      yield* TestClock.adjust("30 minutes");
      const stuck = (yield* b.sent).filter(({ ticket }) => ticket === 3);
      expect(stuck).toEqual([updateFor(first[2]!)]);
    }).pipe(Effect.scoped),
  depth,
);

// Plants: let the last answer win; let any failure lift `different`; let nothing lift it.
it.effect.prop(
  "S4 after `different` no other failure sends the update again, and only the provider's `applied` does",
  {
    more: Schema.Array(WhyAt).check(Schema.isMinLength(1), Schema.isMaxLength(3)),
    stop: Schema.Boolean,
  },
  ({ more, stop }) =>
    Effect.gen(function* () {
      const b = yield* bench();
      const owed = yield* b.file();
      const update = updateFor(owed);
      let app = yield* b.open();
      // A slow provider: the update has gone out twice before the first answer comes.
      yield* TestClock.adjust("70 seconds");
      expect(yield* b.sent).toEqual([update, update]);
      const why: Why = { _tag: "different" };
      yield* b.answer(update, { _tag: "missed", why });
      yield* app.fail(update, why);
      yield* tick;
      for (const each of more) {
        yield* b.answer(update, { _tag: "missed", why: whys[each]! });
        yield* app.fail(update, whys[each]!);
        yield* tick;
        expect(yield* b.standing(owed.id)).toEqual({ _tag: "different", update });
      }
      if (stop) {
        yield* app.close;
        app = yield* b.open();
      }
      yield* TestClock.adjust("3 hours");
      expect(yield* b.sent).toEqual([update, update]);
      const receipt = receiptOf(update);
      yield* b.answer(update, { _tag: "applied", receipt });
      expect((yield* b.standing(owed.id))._tag).toBe("failed");
      yield* tick;
      expect(yield* b.sent).toHaveLength(3);
      yield* app.confirm(update, receipt);
      yield* tick;
      expect((yield* b.standing(owed.id))._tag).toBe("confirmed");
    }).pipe(Effect.scoped),
  depth,
);

// Plant: hold the update as soon as the provider's answer is saved.
for (const moment of ["none", "before", "after"] as const)
  it.effect.prop(
    `S4 a lost \`different\` goes out again until the room was told, and a held ticket has its line once (stop: ${moment})`,
    { lost: Schema.Int.check(Schema.isBetween({ minimum: 1, maximum: 3 })) },
    ({ lost }) =>
      Effect.gen(function* () {
        const b = yield* bench();
        const owed = yield* b.file();
        const update = updateFor(owed);
        const why: Why = { _tag: "different" };
        let app = yield* b.open(moment === "none" ? {} : { wrap: cut("log", moment) });
        yield* tick;
        for (let n = 1; n <= lost; n++) {
          yield* b.answer(update, { _tag: "missed", why });
          expect(yield* b.standing(owed.id)).toEqual({ _tag: "offered", update, offers: n });
          yield* TestClock.adjust(Duration.minutes(2 ** (n - 1)));
          yield* tick;
          expect(yield* b.sent).toHaveLength(n + 1);
        }
        yield* b.answer(update, { _tag: "missed", why });
        yield* app.fail(update, why);
        yield* tick;
        if (moment !== "none") {
          yield* app.close;
          app = yield* b.open();
          yield* tick;
        }
        expect(yield* b.standing(owed.id)).toEqual({ _tag: "different", update });
        yield* TestClock.adjust("3 hours");
        expect(yield* b.sent).toHaveLength(lost + 1);
        expect(yield* b.events("log")).toMatchObject([
          { name: "outstanding", data: { ticket: 1, revision: 1, why } },
        ]);
      }).pipe(Effect.scoped),
    depth,
  );

// Plant: count the offers of every process in the wait.
it.effect.prop(
  "S4 a new process of `pending_updates` offers at once what an earlier one offered, and keeps its own wait",
  { offers: Schema.Int.check(Schema.isBetween({ minimum: 1, maximum: 3 })) },
  ({ offers }) =>
    Effect.gen(function* () {
      const b = yield* bench();
      const update = updateFor(yield* b.file());
      const app = yield* b.open();
      yield* tick;
      yield* TestClock.adjust(Duration.minutes(2 ** (offers - 1) - 1));
      yield* tick;
      const before = yield* b.facts;
      expect(before).toHaveLength(offers);
      const process = yield* app.another(Process.Name.make("again"));
      yield* tick;
      const added = (yield* b.facts).slice(offers);
      expect(added).toMatchObject([{ update, step: { process } }]);
      expect(before.map(({ step }) => step.process)).not.toContain(process);
      yield* TestClock.adjust("30 seconds");
      expect(yield* b.facts).toHaveLength(offers + 1);
    }).pipe(Effect.scoped),
  depth,
);

// Plants: offer again at each look; stop doubling; drop the limit of one step.
it.effect.prop(
  "S4 an update nobody answers goes again after a wait that doubles, up to the longest, and one step takes only so many",
  {
    tickets: Schema.Int.check(Schema.isBetween({ minimum: 1, maximum: 5 })),
    most: Schema.Int.check(Schema.isBetween({ minimum: 1, maximum: 3 })),
  },
  ({ tickets, most }) =>
    Effect.gen(function* () {
      const b = yield* bench();
      const owed = yield* Effect.replicateEffect(b.file(), tickets);
      const at = {
        ...pace,
        look: Duration.seconds(10),
        retryAtMost: Duration.minutes(8),
        offerAtMost: most,
      };
      const app = yield* b.open({ at });
      yield* TestClock.adjust("20 minutes");
      yield* app.close;
      yield* b.open({ at });
      yield* TestClock.adjust("20 minutes");
      const facts = yield* b.facts;
      for (const change of owed) {
        const times = facts.flatMap(({ update, step }) =>
          Schema.is(Schema.Struct({ id: Schema.Literal(change.id) }))(update)
            ? [step.at / 60_000]
            : [],
        );
        const waits = times.slice(1).map((time, n) => time - times[n]!);
        // A look may come up to ten seconds late, and more tickets than one step takes wait for the next look.
        const least = [1, 2, 4];
        expect(waits.length).toBeGreaterThanOrEqual(5);
        for (const [n, wait] of waits.entries()) {
          expect(wait).toBeGreaterThanOrEqual(least[n] ?? 8);
          expect(wait).toBeLessThan((least[n] ?? 8) + 1.5);
        }
      }
      const steps = facts.map(({ step }) => step.delivery);
      const sizes = steps.map((one) => steps.filter((each) => each === one).length);
      expect(Math.max(...sizes)).toBe(Math.min(tickets, most));
    }).pipe(Effect.scoped),
  depth,
);

// Plants: compare the provider's name and not its id; remember only the newest held changes.
it.effect.prop(
  "S5 a process that took the provider's name gets nothing that went to the first one, and that is said once",
  { change: Later, stop: Schema.Boolean },
  ({ change, stop }) =>
    Effect.gen(function* () {
      const b = yield* bench();
      const synced = yield* b.file();
      const offered = yield* b.file();
      let app = yield* b.open();
      yield* tick;
      yield* b.apply(app, updateFor(synced));
      yield* tick;
      yield* app.close;
      // One later change of a ticket the first provider made, and one new ticket nobody was offered.
      const next = yield* b.change({ ...change, at: 2 * (change.at % 30) });
      const fresh = yield* b.file();
      const before = (yield* b.sent).length;
      app = yield* b.open({ by: replacement });
      yield* tick;
      yield* tick;
      expect((yield* b.sent).slice(before)).toEqual([updateFor(fresh, replacement)]);
      yield* b.apply(app, updateFor(fresh, replacement), replacement);
      yield* tick;
      const quiet = yield* b.size;
      yield* TestClock.adjust("10 minutes");
      expect(yield* b.size).toBe(quiet);
      if (stop) {
        yield* app.close;
        yield* b.open({ by: replacement });
        yield* TestClock.adjust("10 minutes");
      }
      const held = [next, offered].map(({ ticket, revision }) => ({ ticket, revision }));
      expect(tagged(yield* b.events("updates"), "held").map(({ data }) => data)).toEqual(held);
      expect((yield* b.sent).slice(before)).toHaveLength(1);
      // Another ticket makes the step answer again, and what it said stays said.
      const last = yield* b.file();
      yield* tick;
      yield* tick;
      expect((yield* b.sent).slice(before + 1)).toEqual([updateFor(last, replacement)]);
      expect(tagged(yield* b.events("updates"), "held").map(({ data }) => data)).toEqual(held);
      expect(yield* b.standing(offered.id)).toMatchObject({
        _tag: "offered",
        update: { provider },
      });
      expect(yield* b.standing(next.id)).toEqual({ _tag: "waiting" });
      expect(yield* b.standing(fresh.id)).toMatchObject({
        _tag: "confirmed",
        receipt: { link: linkOf(fresh.ticket, replacement) },
      });
    }).pipe(Effect.scoped),
  depth,
);

// Plant: do not look for an earlier confirmation.
for (const moment of ["none", "before", "after"] as const)
  it.effect.prop(
    `S6 one confirmation is saved and told once, however often it comes and whatever failure follows (stop: ${moment})`,
    { repeats: Schema.Int.check(Schema.isBetween({ minimum: 1, maximum: 3 })), why: WhyAt },
    ({ repeats, why }) =>
      Effect.gen(function* () {
        const b = yield* bench();
        const owed = yield* b.file();
        const update = updateFor(owed);
        const receipt = receiptOf(update);
        let app = yield* b.open(moment === "none" ? {} : { wrap: cut("log", moment) });
        yield* tick;
        yield* b.apply(app, update);
        yield* tick;
        if (moment !== "none") {
          yield* app.close;
          app = yield* b.open();
          yield* tick;
        }
        for (let n = 0; n < repeats; n++) yield* app.confirm(update, receipt);
        yield* app.fail(update, whys[why]!);
        yield* tick;
        yield* TestClock.adjust("30 minutes");
        expect((yield* b.facts).map(({ _tag }) => _tag)).toEqual([
          "offered",
          "answered",
          "confirmed",
        ]);
        expect(yield* b.events("log")).toMatchObject([
          { name: "confirmed", data: { ticket: 1, revision: 1 } },
        ]);
        expect(yield* b.standing(owed.id)).toEqual({ _tag: "confirmed", update, receipt });
        expect(yield* b.sent).toEqual([update]);
      }).pipe(Effect.scoped),
    depth,
  );

// Plant: tell each receipt the provider saved.
it.effect(
  "S6 a second receipt for a change that is already confirmed changes nothing and is not told",
  () =>
    Effect.gen(function* () {
      const b = yield* bench();
      const owed = yield* b.file();
      const update = updateFor(owed);
      const app = yield* b.open();
      yield* tick;
      const receipt = yield* b.apply(app, update);
      yield* tick;
      const second = { ...receipt, id: "second" };
      yield* b.answer(update, { _tag: "applied", receipt: second });
      yield* app.confirm(update, second);
      yield* tick;
      expect(yield* b.events("log")).toMatchObject([{ name: "confirmed" }]);
      expect(yield* b.standing(owed.id)).toEqual({ _tag: "confirmed", update, receipt });
    }).pipe(Effect.scoped),
);

// Plant: check the provider before the step's own saved row.
it.effect(
  "S6 a confirmation that was saved is told as confirmed, though the step runs again under another provider",
  () =>
    Effect.gen(function* () {
      const b = yield* bench();
      const owed = yield* b.file();
      const update = updateFor(owed);
      const app = yield* b.open({ wrap: cut("log", "after") });
      yield* tick;
      yield* b.apply(app, update);
      yield* tick;
      expect((yield* b.standing(owed.id))._tag).toBe("confirmed");
      expect(yield* b.events("log")).toEqual([]);
      yield* app.close;
      yield* b.open({ by: replacement });
      yield* tick;
      expect(yield* b.events("log")).toMatchObject([
        { name: "confirmed", data: { ticket: 1, revision: 1 } },
      ]);
    }).pipe(Effect.scoped),
);

/** A store whose own guard a law can open, to put a row there that only a fault could write. */
const unguarded = Effect.gen(function* () {
  const host = tracker();
  const door = { open: false };
  const admission = TicketAdmission.of({
    admit: (...entry) => (door.open ? Result.void : host.admission.admit(...entry)),
  });
  const ledger = yield* Ledger.pipe(
    Effect.provide(
      Memory.layer(undefined, [TicketAdmission]).pipe(
        Layer.provide(Layer.succeed(TicketAdmission, admission)),
      ),
    ),
  );
  return { store: { ledger, host }, door };
});
const step = { process: provider, delivery: "s1", writer, at: 1 };
const factId = (tag: string, by: { readonly process: string; readonly delivery: string }) =>
  child(EntryName.make(tag + "-1-1"), child(EntryName.make(by.process), EntryId.make(by.delivery)));
type Row = readonly [id: string, type: string, body: Schema.JsonObject];
const bad: Readonly<Record<string, (update: Update) => readonly Row[]>> = {
  "no fact": () => [["x", "offered", { _tag: "offered" }]],
  "a field too many": (update) => [
    [factId("offered", step), "offered", { _tag: "offered", update, step, more: 1 }],
  ],
  "an answer nobody waits for": ({ id }) => [
    [
      factId("answered", step),
      "answered",
      {
        _tag: "answered",
        update: id + "x",
        step,
        outcome: { _tag: "missed", why: { _tag: "unknown" } },
      },
    ],
  ],
  "an answer of another process": ({ id }) => {
    const other = { ...step, process: replacement };
    const outcome = { _tag: "missed", why: { _tag: "unknown" } };
    return [
      [
        factId("answered", other),
        "answered",
        { _tag: "answered", update: id, step: other, outcome },
      ],
    ];
  },
  "a second offer with other content": (update) => [
    [
      factId("offered", step),
      "offered",
      { _tag: "offered", update: { ...update, provider: replacement }, step },
    ],
  ],
  "a confirmation no answer backs": (update) => [
    [
      child(EntryName.make("confirmed"), EntryId.make(update.id)),
      "confirmed",
      { _tag: "confirmed", update: update.id, step, receipt: receiptOf(update) },
    ],
  ],
  "a row under another id": (update) => [
    [factId("offered", { ...step, delivery: "s2" }), "offered", { _tag: "offered", update, step }],
  ],
  "a row of another type": (update) => [
    [factId("offered", step), "failed", { _tag: "offered", update, step }],
  ],
};

// Plants: leave `tracker-sync/` out of the guard; skip a row that does not fit.
for (const [what, rows] of Object.entries(bad))
  it.effect(
    `S7 other code can't write a sync row, and after ${what} sync stops while the ticket still reads`,
    () =>
      Effect.gen(function* () {
        const { store, door } = yield* unguarded;
        const b = yield* bench(store);
        const owed = yield* b.file();
        const app = yield* b.open();
        yield* tick;
        const update = updateFor(owed);
        const before = yield* b.facts;
        const brief = yield* b.api.brief();
        expect(yield* b.standings).toMatchObject([{ id: owed.id, standing: { _tag: "offered" } }]);
        const put = Effect.forEach(rows(update), ([id, type, body]) =>
          store.ledger.append(syncing, EntryId.make(id), { type, body }),
        );
        expect(yield* Effect.flip(put)).toMatchObject({ _tag: "AdmissionRefused" });
        expect(yield* b.facts).toEqual(before);
        door.open = true;
        yield* put;
        door.open = false;
        expect(yield* Effect.flip(b.standings)).toMatchObject({ reason: "unavailable" });
        expect(
          yield* Effect.flip(b.answer(update, { _tag: "applied", receipt: receiptOf(update) })),
        ).toMatchObject({ reason: "unavailable" });
        const kept = yield* b.rowsOf(syncing);
        yield* app.confirm(update, receiptOf(update));
        yield* b.file();
        yield* TestClock.adjust("5 minutes");
        expect(yield* b.rowsOf(syncing)).toEqual(kept);
        expect(yield* b.events("log")).toEqual([]);
        expect(yield* b.api.brief()).toEqual(brief);
      }).pipe(Effect.scoped),
  );

// Plant: retry without `parked`.
for (const what of Object.keys(bad))
  it.effect.prop(
    `S7 after ${what} an answer nobody could settle keeps no project from opening, and its tickets read`,
    { why: Schema.NullOr(WhyAt), closed: Schema.Boolean },
    ({ why, closed }) =>
      Effect.gen(function* () {
        const { store, door } = yield* unguarded;
        const b = yield* bench(store);
        const update = updateFor(yield* b.file());
        const app = yield* b.open();
        yield* tick;
        const brief = yield* b.api.brief();
        door.open = true;
        for (const [id, type, body] of bad[what]!(update))
          yield* store.ledger.append(syncing, EntryId.make(id), { type, body });
        door.open = false;
        // The project closes before the step has its first answer, or after some.
        yield* why === null ? app.confirm(update, receiptOf(update)) : app.fail(update, whys[why]!);
        if (!closed) yield* TestClock.adjust("1 minute");
        yield* app.close;
        const again = yield* reopen(b);
        expect(yield* b.api.brief()).toEqual(brief);
        yield* b.file();
        yield* again.close;
        yield* reopen(b);
        expect(yield* b.events("log")).toEqual([]);
      }).pipe(Effect.scoped),
    depth,
  );

// Plant: owe only what a sync row names.
it.effect(
  "S8 scenario: tickets saved before there was any sync row read as before, and every change is owed",
  () =>
    Effect.gen(function* () {
      const store = yield* memory;
      const b = yield* bench(store);
      for (const kind of [
        "file",
        "assign",
        "plan",
        "add",
        "reword",
        "settle",
        "meet",
        "file",
      ] as const)
        yield* b.change({ kind, at: 0 });
      const rows = yield* b.rowsOf("tracker/" + project);
      const brief = yield* b.api.brief();
      expect(yield* b.rowsOf(syncing)).toEqual([]);
      expect(yield* b.standings).toEqual(
        b.owed
          .toSorted((x, y) => x.ticket - y.ticket)
          .map(({ id, ticket, revision }) => ({
            id,
            ticket,
            revision,
            standing: { _tag: "waiting" },
          })),
      );
      yield* b.open();
      yield* tick;
      expect(yield* b.sent).toEqual([b.owed[0]!, b.owed.at(-1)!].map((each) => updateFor(each)));
      expect(yield* b.rowsOf("tracker/" + project)).toEqual(rows);
      expect(yield* b.api.brief()).toEqual(brief);
    }).pipe(Effect.scoped),
);

// Plant: tell each failure.
it.effect.prop(
  "S9 each failure is saved, and told only when it differs from the one before, wherever the program was stopped",
  {
    failures: Schema.Array(
      Schema.Struct({ why: WhyAt, stop: Schema.Literals(["none", "before", "after"]) }),
    ).check(Schema.isMinLength(3), Schema.isMaxLength(7)),
    at: Schema.Int.check(Schema.isBetween({ minimum: 0, maximum: 2 })),
  },
  ({ failures: drawn, at }) =>
    Effect.gen(function* () {
      const b = yield* bench();
      const owed = yield* b.file();
      const update = updateFor(owed);
      let app = yield* b.open();
      yield* tick;
      // Every draw has one failure twice in a row, and the second of them meets a stop.
      const failures = drawn.toSpliced(at + 1, 0, { why: drawn[at]!.why, stop: "after" });
      for (const { why, stop } of failures) {
        if (stop !== "none") {
          yield* app.close;
          app = yield* b.open({ wrap: cut("log", stop) });
        }
        yield* app.fail(update, whys[why]!);
        yield* tick;
        if (stop !== "none") {
          yield* app.close;
          app = yield* b.open();
          yield* tick;
        }
      }
      const said = failures.map(({ why }) => whys[why]!);
      const changes = said.filter((_, n) => failures[n]!.why !== failures[n - 1]?.why);
      const rows = yield* b.rowsOf(syncing);
      expect(rows.filter(({ type }) => type === "failed").map(({ body }) => body)).toMatchObject(
        said.map((why) => ({ update: update.id, why })),
      );
      expect((yield* b.events("log")).map(({ name, data }) => ({ name, data }))).toEqual(
        changes.map((why) => ({ name: "outstanding", data: { ticket: 1, revision: 1, why } })),
      );
      expect(yield* b.standing(owed.id)).toMatchObject({ _tag: "failed", why: said.at(-1) });
    }).pipe(Effect.scoped),
  depth,
);

/** Pauses or resumes a process as the project's runner saves it. */
const hold = Effect.fnUntraced(function* (b: Bench, action: "pause" | "resume", n: number) {
  const [first] = yield* b.rowsOf(ProcessLedger.streamOf(b.names.updates));
  const { id } = Schema.decodeUnknownSync(Schema.Struct({ id: Process.Id }))(first!.body);
  const { senders, room, computer } = b.env.origin;
  const { updates: name } = b.names;
  const issuer = provider;
  const at = (which: string, turn: number) => EntryId.make(issuer + ":" + which + turn);
  const key = at(action, n);
  const claim = {
    issuer,
    project,
    computer,
    senders,
    request: { _tag: action, local: action + n, name, to: { name, id, room, computer } },
  };
  const policy = { room, project: "allow", everyone: "neutral", roles: [], individuals: [] };
  const metadata = { writer: { _tag: "runner" }, identity: { _tag: "stamped", senders } };
  const { ledger } = b.store;
  const prior = action === "pause" ? null : at("pause", n);
  const { revision, position } = yield* ledger.append("os/pauses", key, {
    type: action,
    body: { claim, policy, prior },
    metadata,
  });
  const decision = { _tag: "accepted", entry: key, revision, position };
  yield* ledger.append("os/controls", key, {
    type: "pause",
    metadata,
    body: { claim, policy, decision },
  });
});
/** Opens the project while nobody moves the clock. A wait that holds it up is cut off by the machine's own clock. */
const reopen = (b: Bench) =>
  Effect.raceFirst(
    b.open(),
    TestClock.withLive(Effect.sleep("3 seconds")).pipe(
      Effect.andThen(Effect.die(new Error("the project never opened"))),
    ),
  );
const Opened = Schema.Struct({ record: Schema.Struct({ _tag: Schema.Literal("opened") }) });
const Idle = Schema.Union([
  Schema.Int.check(Schema.isBetween({ minimum: 1, maximum: 900 })),
  Schema.Literals(["reopen", "pause", "resume"]),
]);

// Plants: look by a saved timer; leave out `parked`; do not ask about a pause.
it.effect.prop(
  "S10 an idle wait of any length saves nothing, holds up no project that opens, and then hands out one change once, never in a pause",
  { idle: Schema.Array(Idle).check(Schema.isMaxLength(5)), paused: Schema.Boolean },
  ({ idle, paused }) =>
    Effect.gen(function* () {
      const b = yield* bench();
      let app: Life = yield* b.open();
      yield* tick;
      const [first] = yield* b.rowsOf(ProcessLedger.streamOf(b.names.updates));
      const { journal } = Schema.decodeUnknownSync(Schema.Struct({ journal: Schema.String }))(
        first!.body,
      );
      // The project notes each time it opens a journal. Nothing else may add a row.
      const rows = Effect.map(
        b.rowsOf("journal/" + journal),
        (all) => all.filter(({ body }) => !Schema.is(Opened)(body)).length,
      );
      const quiet = yield* rows;
      let held = false;
      let turn = 0;
      const act = Effect.fnUntraced(function* (move: typeof Idle.Type) {
        if (move === "reopen") {
          yield* app.close;
          app = yield* reopen(b);
        } else if (move === "pause" && !held) {
          yield* hold(b, "pause", ++turn);
          held = true;
        } else if (move === "resume" && held) {
          yield* hold(b, "resume", turn);
          held = false;
        } else if (typeof move === "number") {
          const all = yield* b.size;
          yield* TestClock.adjust(Duration.seconds(move));
          expect(yield* b.size).toBe(all);
        }
      });
      for (const move of [...idle, "reopen", 60, paused ? "pause" : "resume", 1] as const) {
        yield* act(move);
        expect(yield* rows).toBe(quiet);
      }
      const owed = yield* b.file();
      if (paused) for (const move of [120, "reopen", 120, "resume"] as const) yield* act(move);
      expect(yield* b.facts).toEqual([]);
      yield* tick;
      expect(yield* b.sent).toEqual([updateFor(owed)]);
      yield* act(50);
      expect(yield* b.facts).toHaveLength(1);
      expect(yield* b.sent).toHaveLength(1);
    }).pipe(Effect.scoped),
  depth,
);

it.effect(
  "S10 scenario: a step can't change its version in place, and is told so at once, while a start line would wait",
  () =>
    Effect.gen(function* () {
      const { store } = yield* bench();
      const program = () =>
        Program.supervise(
          Result.getOrThrow(
            Program.bind({
              declaration: updates.declaration,
              implementation: updates.implementation,
            }),
          ),
          { restart: ProcessLedger.restartAfter([0]) },
        );
      const [old, next] = [program(), program()];
      const versions = new Map([
        [old, "a".repeat(64)],
        [next, "b".repeat(64)],
      ]);
      const registry = yield* ProcessLedger.recoverOn(store.ledger, {
        programs: [old, next],
        versions,
        place: Process.Place.make("local"),
        installation: {
          resolve: (start) => (start.version === versions.get(old) ? old : next),
          waiting: new Set(),
          accepts: () => true,
          build: (at) => ({
            registration: "pending_updates",
            version: versions.get(at as typeof old)!,
          }),
        },
      }).pipe(
        Effect.provideService(updates.PendingUpdates, {
          contract: updates.pending,
          call: () => Effect.never,
        }),
        Effect.provide(Layer.merge(JournalLedger.layer(), SupervisorLedger.layer)),
        Effect.provideService(RemoteLedger, store.ledger),
      );
      const change = Effect.fnUntraced(function* (role: "flow" | "root") {
        const name = Process.Name.make(role);
        const from = versions.get(old)!;
        const started = yield* registry.start(
          { name, program: old, role, version: from },
          { id: role },
        );
        if (started._tag !== "started" || !started.id) return yield* Effect.die(started);
        yield* tick;
        return yield* registry
          .change({
            name,
            id: started.id,
            from,
            to: versions.get(next)!,
            program: next,
            decide: () => Effect.succeed("refused"),
          })
          .pipe(Effect.forkScoped);
      });
      const stepped = yield* change("flow");
      const direct = yield* change("root");
      expect(yield* Fiber.join(stepped)).toBe(false);
      yield* TestClock.adjust("1 hour");
      expect(direct.pollUnsafe()).toBeUndefined();
    }).pipe(Effect.scoped),
);
