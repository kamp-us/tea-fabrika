import { expect, it } from "@effect/vitest";
import { Process, Program } from "@kalfa/program";
import { ProcessLedger } from "@kalfa/program/ledger";
import { Arbitrary, Effect, Schema } from "effect";

import { answers, asks, type Cost, costs } from "./Answer.test-support.ts";
import { Pinned } from "./Defaults.ts";
import { native, version } from "./Pack.test-support.ts";
import { roomName } from "./Pause.ts";
import { stream } from "./ScriptOrder.test-support.ts";
import { read } from "./Send.test-support.ts";
import { depth, draws } from "./Tree.test-support.ts";

const commit = Schema.Struct({ commit: Schema.String });
const none = Schema.Struct({});
/** A step of the room beside the job: it is paid, says so, and can end. */
const payer = (() => {
  const declaration = Program.make("payer", {
    args: {},
    inputs: {
      go: commit.annotate({ actions: ["turn"], description: "Start a paid turn." }),
      note: commit.annotate({ actions: ["note"], description: "Write to a file." }),
      end: none.annotate({ actions: [] }),
    },
    events: { paid: commit },
    outputs: {},
    startup: { actions: [] },
    needs: [],
  });
  const implementation = Program.implement(declaration, {
    inputs: {
      go: (data) => Program.emit(declaration, "paid", data),
      note: () => Effect.void,
      end: () => Process.finish,
    },
  });
  return native("payer", { declaration, implementation }, version(12));
})();
const file = asks.replace("use build, verify, deliver", "use build, verify, deliver, payer, box");
/** A script of the room with a paid step of its own. It passes the word of that step on. */
const box = `from . use payer
inputs go deep.go
payer as deep
@deep: paid -> told`;
/** What each cost reads like, written by hand. The first two are the same, and two more are of somebody else. */
const bills: readonly (readonly [NonNullable<Cost>, string])[] = [
  [{ payer: "ada", amount: 20 }, "ada pays · $20"],
  [{ payer: "ada", amount: 20 }, "ada pays · $20"],
  [{ payer: "ada", amount: 0 }, "ada pays · $0"],
  [{ payer: "ada", amount: null }, "ada pays · cost not reported"],
  [{ payer: "ada", amount: null, budget: { from: 20, to: 40 } }, "ada pays · $20 to $40"],
  [{ payer: "noor", amount: 20 }, "noor pays · $20"],
  [{ payer: "noor", amount: null }, "noor pays · cost not reported"],
];
const pick = <const A extends readonly unknown[]>(all: A) =>
  Arbitrary.schema(Schema.Literals(all.map((_, i) => i))).pipe(
    Arbitrary.map((i) => all[i] as A[number]),
  );
const fix = '@t7 fix --notes "rename the flag"';

it.effect.prop(
  "Q5 the question also names what its answer reaches through the connections of its room, and asks again when one comes or goes",
  draws,
  (draw) =>
    Effect.gen(function* () {
      const book = costs({ payer: "ada", amount: 20 });
      const absent: { program?: string } = {};
      const f = yield* answers(draw, {
        absent,
        files: { land: file, box },
        extra: [payer],
        authority: book.authority,
      });
      const { ada, noor, to } = f;
      yield* f.add("public", "vault", "vault", "own");
      yield* f.setup("vault");
      const { line, end } = yield* f.beside("payer, box");
      for (const alias of ["one", "two", "three"]) yield* line("payer as " + alias);
      yield* line("box as inner");
      yield* f.report(to, 1, "failed", "c4");
      const alone = yield* ada.question(fix);
      const own = ["builder may push a commit.", "deliver may queue this commit for merge."];
      expect(alone.details.slice(3)).toEqual(own);
      /** The person read `before`. Something in the room changed since, so their Enter shows `details` and sends nothing. */
      const again = Effect.fnUntraced(function* (before: { id: string }, details: string[]) {
        const reply = yield* ada.answer(fix, before.id);
        expect(reply._tag).toBe("confirmationRequired");
        const shown = yield* ada.question(fix);
        expect(reply).toEqual({ _tag: "confirmationRequired", question: shown });
        expect(shown.id).not.toBe(before.id);
        expect(shown.details.slice(3)).toEqual(details);
        return shown;
      });
      // No answer to this question leads to a check, so what follows one is not shown.
      yield* line("@t7: changed -> @three.go { commit: commit }");
      expect(yield* ada.question(fix)).toEqual(alone);
      const paid = ["ada pays · $20", ...own, "one may start a paid turn."];
      yield* line("@t7: done -> @one.go");
      const first = yield* again(alone, paid);
      // A connected step says a word that another connection hears, up to a limit.
      yield* line("@one: paid -> @two.note max 2 then -> @three.note");
      const second = yield* again(first, [
        ...paid,
        "two may write to a file.",
        "three may write to a file.",
        "After one paid: up to 2 more tries without asking.",
      ]);
      // One more line to a step that it reached already changes no word.
      yield* line("@one: paid -> @three.note");
      const third = yield* again(second, second.details.slice(3));
      // A script of the room goes on inside itself, and says what it hears there back to the room.
      // Each word that comes back fills the limit again, so nobody can count these tries.
      yield* line("@one: paid -> @inner.go max 1 per @inner: told then -> @three.note");
      yield* line("@inner: told -> @two.go");
      const deep = yield* ada.question(fix);
      expect(new Set(deep.details.slice(3))).toEqual(
        new Set(
          [
            ...third.details.slice(3),
            "deep may start a paid turn.",
            "After one paid: up to 1 more try without asking, and 1 again after each @inner: told.",
            "two may start a paid turn.",
          ].flatMap((text) =>
            // Three steps are paid now, so each says its own cost.
            text === paid[0] ? ["one", "deep", "two"].map((step) => text + " for " + step) : [text],
          ),
        ),
      );
      book.set({ payer: "ada", amount: 20, room: "vault" });
      expect((yield* noor.question(fix)).details).toEqual([
        "You can't answer this. It can do something you may not see.",
      ]);
      book.set(undefined);
      expect((yield* ada.question(fix)).details.slice(3)).toEqual([
        "The payer and cost are not available yet, so @t7 fix cannot be answered.",
      ]);
      book.set({ payer: "ada", amount: 20 });
      absent.program = "/packs/sample/payer";
      expect((yield* ada.question(fix)).details.slice(3)).toEqual([
        "The version of one this job uses is not installed, so @t7 fix cannot be answered.",
      ]);
      delete absent.program;
      // The connection spends a try of its own, and a step that is gone takes nothing more.
      expect(yield* ada.exec("@one go --commit c5")).toMatchObject({ _tag: "accepted" });
      // Until the script inside says its word, the line to it has no try left, so the room must come to rest first.
      yield* f.quiet;
      const spent = yield* ada.question(fix);
      expect(new Set(spent.details)).toEqual(
        new Set(deep.details.map((text) => text.replace("up to 2 more tries", "up to 1 more try"))),
      );
      yield* end("two");
      const without = yield* again(
        spent,
        spent.details
          .slice(3)
          .filter((text) => !/^two |for two$|^After .* 1 more try without asking\.$/u.test(text)),
      );
      yield* end("one");
      const last = yield* again(without, own);
      expect(yield* f.rows).toEqual([]);
      expect((yield* ada.answer(fix, last.id))._tag).toBe("accepted");
      yield* f.quiet;
      expect(f.calls).toEqual(["rename the flag"]);
    }).pipe(Effect.scoped),
  { ...depth, timeout: 60_000 },
);

it.effect.prop(
  "Q5 a connection says its tries, its own limit and the word that gives them back, by the name its room has for that step",
  {
    ...draws,
    spent: Arbitrary.schema(Schema.Int.check(Schema.isBetween({ minimum: 0, maximum: 2 }))),
  },
  ({ spent, ...draw }) =>
    Effect.gen(function* () {
      const f = yield* answers(draw, {
        files: { land: file, box },
        extra: [payer],
        authority: costs({ payer: "ada", amount: 20 }).authority,
      });
      const { ada } = f;
      const { line, end } = yield* f.beside("payer");
      // The last one has the name of a step of the job, so its short name could mean two.
      for (const alias of ["one", "two", "three", "four", "builder"])
        yield* line("payer as " + alias);
      yield* line("@t7: done -> @one.go");
      yield* line("@one: paid -> @two.note max 2 per @three: paid then -> @three.note");
      yield* line("@one: paid -> @four.note max 2 per @builder: paid then -> @three.note");
      for (let i = 0; i < spent; i++) yield* ada.exec("@one go --commit d" + i);
      yield* f.quiet;
      yield* f.report(f.to, 1, "failed", "c4");
      const rounds = Effect.map(ada.question(fix), ({ details }) =>
        details.filter((text) => text.startsWith("After ")),
      );
      const left = 2 - spent;
      const says = (again = "") =>
        `After one paid: up to ${left} more ${left === 1 ? "try" : "tries"} without asking${again}.`;
      expect(yield* rounds).toEqual([
        says(", and 2 again after each @three: paid"),
        says(", and 2 again after each @builder: paid"),
      ]);
      yield* end("three");
      // A step that is over says nothing more, so its line has only what is left.
      expect(yield* rounds).toEqual([says(), says(", and 2 again after each @builder: paid")]);
    }).pipe(Effect.scoped),
  { ...depth, timeout: 60_000 },
);

it.effect.prop(
  "Q6 each paid step an answer can start has a cost line of its own, and steps of one name are told apart by the way to them",
  {
    ...draws,
    /** Which steps are paid: the job's own two, the one in its script, and the one behind a connection of the room. */
    paid: Arbitrary.schema(Schema.Int.check(Schema.isBetween({ minimum: 1, maximum: 14 }))).pipe(
      Arbitrary.map((some) => [0, 1, 2, 3].map((i) => (some & (1 << i)) > 0)),
    ),
    bill: Arbitrary.all([pick(bills), pick(bills), pick(bills), pick(bills)]),
    deep: pick(["builder", "second", "deep"]),
    beside: pick(["builder", "second", "deep", "inner", "one"]),
    wrapped: Arbitrary.schema(Schema.Boolean),
  },
  ({ paid, bill, deep, beside, wrapped, ...draw }) =>
    Effect.gen(function* () {
      const input = (i: number) => (paid[i] ? "go" : "note");
      const book = costs({ payer: "ada", amount: 20 });
      const f = yield* answers(draw, {
        files: {
          land: asks
            .replace("use build, verify, deliver", "use build, verify, deliver, payer, box")
            .replace("deliver as deliver", "deliver as deliver\npayer as second\nbox as inner")
            .replace(
              "@builder: pushed -> @deliver.ready",
              `@builder: pushed -> @second.${input(1)}
@builder: pushed -> @inner.${input(2)}
@builder: pushed -> pushed
@second: paid -> said
@inner: told -> said`,
            ),
          box: `from . use payer
inputs go ${deep}.go
       note ${deep}.note
payer as ${deep}
@${deep}: paid -> told`,
        },
        extra: [payer],
        ...(paid[0] ? { work: { actions: ["turn"], description: "Start a paid turn." } } : {}),
        authority: book.authority,
      });
      const { ada, noor, to } = f;
      yield* f.add("public", "vault", "vault", "own");
      yield* f.setup("vault");
      const { line } = yield* f.beside("payer, box");
      yield* line((wrapped ? "box" : "payer") + " as " + beside);
      yield* line(`@t7: pushed -> @${beside}.${input(3)}`);
      yield* f.report(to, 1, "failed", "c4");
      const outside = (yield* f.rooms.local("public", beside))!.to;
      const ids = [
        yield* f.child(to, 0),
        yield* f.child(to, 3),
        yield* f.child(yield* f.child(to, 4), 0),
        wrapped ? yield* f.child(outside, 0) : outside,
      ].map(({ id }) => id);
      const price = (all: readonly Cost[]) => book.set(({ id }) => all[ids.indexOf(id)]);
      const usual: readonly Cost[] = bill.map(([cost]) => cost);
      price(usual);

      // By hand: what each step is called alone, and the way to it from the room.
      const last = wrapped ? deep : beside;
      const short = ["builder", "second", deep, last];
      const full = [
        "@t7 builder",
        "@t7 second",
        "@t7 inner " + deep,
        `@${beside}${wrapped ? " " + deep : ""}`,
      ];
      const scripts = ["inner", ...(wrapped ? [beside] : [])];
      const names = short.map((name, i) =>
        [...short, ...scripts].filter((other) => other === name).length > 1 ? full[i]! : name,
      );
      const buys = [0, 1, 2, 3].filter((i) => paid[i]);
      const shown = yield* ada.question(fix);
      const money = shown.details.filter((text) => text.includes(" pays · "));
      expect(money.toSorted()).toEqual(
        buys.map((i) => bill[i]![1] + (buys.length > 1 ? " for " + names[i] : "")).toSorted(),
      );
      expect(new Set(money).size).toBe(buys.length);
      const does = (i: number) =>
        paid[i] ? "start a paid turn." : i ? "write to a file." : "push a commit.";
      expect(
        shown.details
          .filter((text) => text.includes(" may ") && !text.endsWith("may answer."))
          .toSorted(),
      ).toEqual(names.map((name, i) => `${name} may ${does(i)}`).toSorted());
      // Each line is part of what its person agrees to, also where another one reads the same but for the name.
      for (const i of buys) {
        price(usual.with(i, { payer: "ada", amount: 77 }));
        const reply = yield* ada.answer(fix, shown.id);
        expect(reply).toEqual({ _tag: "confirmationRequired", question: yield* ada.question(fix) });
        expect(JSON.stringify(reply)).toContain("ada pays · $77");
        price(usual.with(i, { ...usual[i]!, room: "vault" }));
        expect((yield* noor.question(fix)).details).toEqual([
          "You can't answer this. It can do something you may not see.",
        ]);
        price(usual.with(i, undefined));
        expect((yield* ada.question(fix)).details.slice(3)).toEqual([
          "The payer and cost are not available yet, so @t7 fix cannot be answered.",
        ]);
      }
      price(usual);
      expect(yield* ada.question(fix)).toEqual(shown);
      expect(f.calls).toEqual([]);
    }).pipe(Effect.scoped),
  { ...depth, timeout: 60_000 },
);

it.effect.prop(
  "Q3 what a connection of the room sends to a waiting input is held behind the answer with its own sender, and never is the answer",
  draws,
  (draw) =>
    Effect.gen(function* () {
      const land = file.replace(", box", "") + "\n@builder: ended -> gone";
      const f = yield* answers(draw, { files: { land }, extra: [payer] });
      const { ada, noor, to } = f;
      const { line } = yield* f.beside("payer");
      yield* line("payer as one");
      yield* line("payer as two");
      yield* line("@one: paid -> @t7.fix { notes: commit } max 2 then -> @two.note");
      yield* f.report(to, 1, "failed", "c4");
      const { id } = yield* ada.question(fix);
      const says = Effect.fnUntraced(function* (by: typeof ada, commit: string) {
        expect((yield* by.exec("@one go --commit " + commit))._tag).toBe("accepted");
        yield* f.quiet;
      });
      yield* says(noor, "first");
      yield* says(ada, "second");
      const held = Effect.map(f.latest(to), ({ held = [] }) =>
        held.map(({ metadata }) => (metadata as { origin?: unknown }).origin),
      );
      const mark = { by: "line", words: "one paid" };
      expect(yield* held).toEqual([mark, mark]);
      // Its limit holds here too, so a round of the room cannot fill the job's state.
      yield* says(noor, "third");
      expect(yield* held).toEqual([mark, mark]);
      expect((yield* f.latest(to)).questions).toHaveLength(1);
      expect(yield* f.inbox(to)).toEqual([]);
      yield* f.reopen;
      if (draw.order) {
        // What waits behind the answer came after the first look, so it is shown before anything is sent.
        const question = yield* ada.question(fix);
        expect(yield* ada.answer(fix, id)).toEqual({ _tag: "confirmationRequired", question });
        expect(question.details).toContain(
          "Then builder also gets 2 held messages: one paid, one paid.",
        );
        expect((yield* ada.answer(fix, question.id))._tag).toBe("accepted");
        yield* f.settle(f.inbox(to), (all) => all.length === 3, "the three messages");
        yield* f.quiet;
        expect(yield* f.inbox(to)).toEqual([
          [f.owner, "rename the flag"],
          [f.member, "first"],
          [f.owner, "second"],
        ]);
      } else {
        yield* ada.submit(yield* f.child(to, 0), "crash", { _tag: "crash", data: {} });
        // Ada typed the connection, so she is behind both messages, and noor is behind her own.
        for (const [person, count] of [
          [ada, 2],
          [noor, 1],
        ] as const) {
          const unsent = Effect.map(person.told, (all) =>
            all.filter((text) => text === "builder ended. Not sent: one paid."),
          );
          yield* f.settle(unsent, (all) => all.length >= count, "the private notice");
          expect(yield* unsent).toHaveLength(count);
        }
        expect(f.calls).toEqual([]);
      }
    }).pipe(Effect.scoped),
  { ...depth, timeout: 60_000 },
);

// Plants: walk the connections that were ever made; or throw what is held away with its connection.
it.effect.prop(
  "Q5 a connection that somebody removes while a question waits is out of the next look, its old look is no answer, and what it sent before stays",
  {
    ...draws,
    at: Arbitrary.schema(Schema.Literals(["before the answer", "before the job took it"])),
  },
  ({ at, ...draw }) =>
    Effect.gen(function* () {
      const f = yield* answers(draw, {
        files: { land: file, box },
        extra: [payer],
        authority: costs({ payer: "ada", amount: 20 }).authority,
      });
      const { ada, noor, to } = f;
      const { line, cut } = yield* f.beside("payer");
      yield* line("payer as one");
      yield* line("payer as two");
      const sends = "@one: paid -> @t7.fix { notes: commit } max 2 then -> @two.note";
      const hears = "@t7: done -> @two.go";
      yield* line(sends);
      yield* line(hears);
      yield* f.report(to, 1, "failed", "c4");
      expect((yield* noor.exec("@one go --commit first"))._tag).toBe("accepted");
      yield* f.quiet;
      const held =
        "Then builder also gets 1 held message: one paid. It may start another paid turn.";
      const own = ["builder may push a commit.", "deliver may queue this commit for merge."];
      const shown = yield* ada.question(fix);
      expect(shown.details.slice(3)).toEqual([
        "ada pays · $20",
        ...own,
        "two may start a paid turn.",
        held,
      ]);
      const both = Effect.andThen(cut(sends), cut(hears));
      if (at === "before the answer") {
        yield* both;
        const next = yield* ada.question(fix);
        expect(yield* ada.answer(fix, shown.id)).toEqual({
          _tag: "confirmationRequired",
          question: next,
        });
        expect(next.details.slice(3)).toEqual([...own, held.replace(/ It may.*/u, "")]);
        expect((yield* ada.answer(fix, next.id))._tag).toBe("accepted");
      } else {
        yield* f.close;
        expect((yield* ada.answer(fix, shown.id))._tag).toBe("accepted");
        yield* f.reopen;
        yield* both;
      }
      yield* f.settle(f.inbox(to), (all) => all.length === 2, "the two messages");
      yield* f.quiet;
      expect(yield* f.inbox(to)).toEqual([
        [f.owner, "rename the flag"],
        [f.member, "first"],
      ]);
      // Nothing comes over either of them any more, and nobody who typed no line hears of that.
      expect((yield* noor.exec("@one go --commit second"))._tag).toBe("accepted");
      yield* f.quiet;
      expect(yield* f.inbox(to)).toHaveLength(2);
      const notSent = (yield* noor.told).filter((text) => text.includes("Not sent"));
      expect(notSent).toEqual([]);
    }).pipe(Effect.scoped),
  { ...depth, timeout: 60_000 },
);

/** What a script and a room saved before anything could be held, copied by hand. The build that wrote it reads a room's row strictly. */
const older = (() => {
  const Action = Schema.Struct({
    to: ProcessLedger.Addressed.fields.to,
    local: Program.DeliveryId,
    message: Schema.Json,
    metadata: Program.Metadata,
    since: Schema.optionalKey(Schema.Natural),
  });
  const point = {
    source: Process.Id,
    revision: Schema.Natural,
    index: Schema.Natural,
    position: Schema.Natural,
  };
  const trigger = Schema.TaggedUnion({
    event: { ...point, turn: Program.DeliveryId, event: ProcessLedger.Event },
    input: { turn: Program.DeliveryId, input: Schema.NonEmptyString },
  });
  const Question = Schema.Struct({
    owner: Process.Id,
    trigger: trigger.cases.event,
    line: Schema.Natural,
    branch: Schema.Literals(["take", "otherwise"]),
    slot: Schema.Natural,
    input: Schema.NonEmptyString,
    recipient: Process.Id,
    publicInputs: Schema.NonEmptyArray(Schema.NonEmptyString),
  });
  const Branch = Schema.Struct({
    line: Schema.Natural,
    branch: Schema.Literals(["take", "otherwise", "refill"]),
    reason: Schema.Literals(["matched", "remaining", "exhausted", "refill"]),
    before: Schema.optionalKey(Schema.Natural),
    after: Schema.optionalKey(Schema.Natural),
  });
  const line = Schema.optionalKey(Schema.Natural);
  return Schema.Struct({
    defaults: Schema.optionalKey(Schema.Array(Pinned)),
    questions: Schema.optionalKey(Schema.Array(Question)),
    children: Schema.Array(ProcessLedger.Addressed.fields.to),
    activation: Program.Metadata,
    progress: Schema.Array(Schema.Struct({ ...point, line })),
    actions: Schema.Array(Action),
    answer: Schema.optionalKey(ProcessLedger.Event),
    timer: Schema.optionalKey(Process.Ref),
    turn: Schema.optionalKey(Program.DeliveryId),
    waiting: Schema.optionalKey(
      Schema.Struct({
        source: Process.Id,
        reason: Schema.Literals(["unverified", "unavailable", "request", "access"]),
      }),
    ),
    counts: Schema.Array(Schema.Struct({ line: Schema.Natural, remaining: Schema.Natural })),
    reviews: Schema.Array(Schema.Struct({ step: Program.DeliveryId, action: Action })),
    choice: Schema.optionalKey(
      Schema.Struct({
        owner: Process.Id,
        trigger,
        branches: Schema.Array(Branch),
        sends: Schema.Array(Action),
        skipped: Schema.Array(Program.DeliveryId),
      }),
    ),
  });
})();
const Wrote = Schema.Struct({
  record: Schema.Struct({
    msg: Schema.Struct({
      value: Schema.Struct({ writes: Schema.Struct({ script: Schema.JsonObject }) }),
    }),
  }),
});

it.effect.prop(
  "Q3 a script or a room where nothing was ever held saves only what the build before this one reads, also when a question was answered",
  draws,
  (draw) =>
    Effect.gen(function* () {
      const line = "@checks: changes -> changed";
      const land = file
        .replace(", box", "")
        .replace(line, "@checks: changes -> @builder.fix { notes: notes }");
      const f = yield* answers(draw, { files: { land }, extra: [payer] });
      const { ada, noor, to } = f;
      const { line: type } = yield* f.beside("payer");
      yield* type("payer as one");
      yield* type("payer as two");
      yield* type("@one: paid -> @two.note max 2 then -> @two.end");
      // The room's connection, a line of the script, an answer, and a line that somebody typed.
      expect((yield* noor.exec("@one go --commit c1"))._tag).toBe("accepted");
      yield* f.report(to, 1, "changes", "c3", "first");
      yield* f.quiet;
      yield* f.report(to, 1, "failed", "c4");
      const { id } = yield* ada.question(fix);
      expect((yield* ada.answer(fix, id))._tag).toBe("accepted");
      yield* f.quiet;
      expect((yield* ada.exec(fix))._tag).toBe("accepted");
      yield* f.quiet;
      expect(f.calls).toEqual(["first", "rename the flag", "rename the flag"]);
      const one = (yield* f.rooms.local("public", "one"))!.to;
      const flow = yield* f.ledger.transaction((tx) => {
        const found = ProcessLedger.registration(tx, one.name);
        return found._tag === "Success" ? found.success.holder?.parent : undefined;
      });
      expect(flow!.process).toBe(roomName("public"));
      for (const job of [to, { name: flow!.process, id: flow!.id! }]) {
        const states = (yield* read(f.ledger, stream(job))).flatMap(({ body }) =>
          Schema.is(Wrote)(body) ? [body.record.msg.value.writes.script] : [],
        );
        expect(
          states.some(({ choice }) => choice),
          job.name,
        ).toBe(true);
        for (const state of states) {
          const old = Schema.decodeUnknownResult(older, { onExcessProperty: "error" })(state);
          expect(old._tag === "Success" || String(old.failure), job.name).toBe(true);
        }
      }
    }).pipe(Effect.scoped),
  { ...depth, timeout: 60_000 },
);
