import { expect, it } from "@effect/vitest";
import { Effect } from "effect";

import { answers, asks, costs } from "./Answer.test-support.ts";
import { depth, draws } from "./Tree.test-support.ts";

const fix = '@t7 fix --notes "rename the flag"';
const line = "@t7 fix";

it.effect.prop(
  "Q6 a program reads why a question took no answer as a tag with its facts, and a hidden one says nothing more",
  draws,
  (draw) =>
    Effect.gen(function* () {
      const book = costs({ payer: "ada", amount: 20 });
      const absent: { program?: string } = {};
      const f = yield* answers(draw, {
        absent,
        work: { actions: ["turn"], description: "Start a paid turn." },
        authority: book.authority,
      });
      yield* f.add("public", "vault", "vault", "own");
      yield* f.setup("vault");
      const { ada, noor, to } = f;
      const helper = yield* f.as([f.agent]);
      /** The one verdict of this line, and what its person read. */
      const last = Effect.fnUntraced(function* <A, E, R>(run: Effect.Effect<A, E, R>) {
        const before = f.verdicts.length;
        const reply = yield* run;
        expect(f.verdicts).toHaveLength(before + 1);
        return { verdict: f.verdicts.at(-1), reply };
      });
      const refuses = Effect.fnUntraced(function* <A, E, R>(
        run: Effect.Effect<A, E, R>,
        why: object,
        words: string,
      ) {
        const { verdict, reply } = yield* last(run);
        expect(verdict).toMatchObject({ _tag: "refused" });
        expect((verdict as { why: unknown }).why).toEqual(why);
        expect(reply).toMatchObject({ _tag: "refused", fault: { explanation: words } });
        expect(JSON.stringify(reply)).not.toContain(JSON.stringify(why));
      });
      const blocks = Effect.fnUntraced(function* (why: object, words: string) {
        const { verdict, reply } = yield* last(noor.ask(fix));
        expect((verdict as { blocked: unknown }).blocked).toEqual(why);
        // What goes to the person is the question alone, with the reason in words.
        const { question } = verdict as { question: { details: string[] } };
        expect(reply).toEqual({ _tag: "confirmationRequired", question });
        expect(question.details.at(-1)).toBe(words);
      });
      expect(yield* last(ada.look(fix))).toEqual({
        verdict: { _tag: "refused", reason: "question", why: { _tag: "notWaiting", line } },
        reply: { _tag: "over", why: "@t7 fix is not waiting for an answer now." },
      });
      yield* f.report(to, 1, "failed", "c4");
      const free = yield* last(ada.ask(fix));
      expect(free.verdict).toEqual(free.reply);
      const { id } = yield* ada.question(fix);
      yield* refuses(
        helper.ask(fix),
        { _tag: "waits", line },
        "@t7 fix waits for an answer. Nothing was sent.",
      );
      yield* refuses(
        helper.answer(fix, id),
        { _tag: "mayNot", who: f.agent.name, line },
        f.agent.name + " may not answer @t7 fix.",
      );
      book.set(undefined);
      yield* blocks(
        { _tag: "noPayer", line },
        "The payer and cost are not available yet, so @t7 fix cannot be answered.",
      );
      book.set({ payer: "ada", amount: 20, room: "vault" });
      yield* blocks(
        { _tag: "hidden" },
        "This answer can do something you may not see, so you cannot give it.",
      );
      book.set({ payer: "ada", amount: 20 });
      const version = (step: string) =>
        [
          { _tag: "noVersion", step, line },
          `The version of ${step} this job uses is not installed, so @t7 fix cannot be answered.`,
        ] as const;
      absent.program = "/packs/sample/deliver";
      yield* blocks(...version("deliver"));
      absent.program = "/packs/sample/land";
      const [, why] = version("t7");
      yield* refuses(ada.answer(fix, id), ...version("t7"));
      // It may be installed again, so the question is not over.
      expect(yield* ada.look(fix, id)).toEqual({ _tag: "away", why });
      delete absent.program;
      yield* f.report(to, 1, "failed", "c5");
      yield* refuses(
        ada.ask(fix),
        { _tag: "severalOpen", line, count: 2 },
        "2 questions take @t7 fix. Press Tab to choose one.",
      );
      expect((yield* noor.answer(fix, id))._tag).toBe("accepted");
      yield* refuses(
        ada.answer(fix, id),
        { _tag: "answered", who: f.member, line, work: "c4" },
        f.member + " answered @t7 fix for c4. Your notes weren't sent.",
      );
      yield* f.quiet;
      const next = yield* ada.question(fix);
      yield* f.crash(to);
      yield* refuses(
        ada.answer(fix, next.id),
        { _tag: "restarting", job: "t7" },
        "@t7 is restarting. Nothing was sent.",
      );
    }).pipe(Effect.scoped),
  { ...depth, timeout: 60_000 },
);

it.effect.prop(
  "Q6 a step that does not say what it does, or that ended, is named in the tag a program reads",
  draws,
  (draw) =>
    Effect.gen(function* () {
      const land = asks + "\n@builder: ended -> gone";
      const f = yield* answers(draw, { files: { land }, work: { description: "" } });
      const { ada, to } = f;
      yield* f.report(to, 1, "failed", "c4");
      const { id } = yield* ada.question(fix);
      expect(f.verdicts.at(-1)).toMatchObject({
        blocked: { _tag: "undescribed", step: "builder", input: "fix" },
      });
      expect(yield* ada.answer(fix, id)).toMatchObject({ _tag: "confirmationRequired" });
      const ended = Effect.fnUntraced(function* (id: string, who: string) {
        expect(yield* ada.answer(fix, id)).toMatchObject({
          fault: { explanation: who + " ended. Your notes weren't sent." },
        });
        expect(f.verdicts.at(-1)).toMatchObject({ why: { _tag: "ended", who } });
      });
      const builder = yield* f.child(to, 0);
      yield* ada.submit(builder, "end", { _tag: "end", data: {} });
      yield* f.settle(f.released(builder), Boolean, "the end of the builder");
      yield* f.quiet;
      yield* ended(id, "builder");
      // An id that an earlier job of this name gave out. That job is what ended.
      const earlier = "0".repeat(8) + id.slice(8);
      yield* ended(earlier, "@t7");
    }).pipe(Effect.scoped),
  depth,
);
