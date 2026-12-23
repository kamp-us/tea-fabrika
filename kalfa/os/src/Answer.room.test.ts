import { expect, it } from "@effect/vitest";
import { Process, Program } from "@kalfa/program";
import { Effect, Schema } from "effect";

import { answers, asks, costs } from "./Answer.test-support.ts";
import { native, version } from "./Pack.test-support.ts";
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
        new Set([
          ...third.details.slice(3),
          "deep may start a paid turn.",
          "After one paid: how many more tries is not known.",
          "two may start a paid turn.",
        ]),
      );
      book.set({ payer: "ada", amount: 20, room: "vault" });
      expect((yield* noor.question(fix)).details).toEqual([
        "This answer can do something you may not see, so you cannot give it.",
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
      const spent = yield* f.settle(
        ada.question(fix),
        ({ details }) => !details.includes("After one paid: up to 2 more tries without asking."),
        "the spent try",
      );
      expect(new Set(spent.details)).toEqual(
        new Set(deep.details.map((text) => text.replace("up to 2 more tries", "up to 1 more try"))),
      );
      yield* end("two");
      const without = yield* again(
        spent,
        spent.details.slice(3).filter((text) => !/^two |^After .* 1 more try/u.test(text)),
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
      const held = Effect.map(f.latest(to), ({ held = [] }) => held.map(({ origin }) => origin));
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
