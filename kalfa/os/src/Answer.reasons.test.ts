import { expect, it } from "@effect/vitest";
import { Program } from "@kalfa/program";
import { Effect, Schema } from "effect";

import { answers, around, asks, borrows, costs } from "./Answer.test-support.ts";
import { native, version } from "./Pack.test-support.ts";
import { read } from "./Send.test-support.ts";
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
        "You can't answer this. It can do something you may not see.",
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
    }).pipe(Effect.scoped),
  depth,
);

it.effect.prop(
  "Q6 an id on a line that it does not belong to says that the line is not waiting, and never that something is restarting or over",
  draws,
  (draw) =>
    Effect.gen(function* () {
      const outer = around(asks).replace("use land, verify", "use land, verify, build");
      const f = yield* answers(draw, { files: { land: asks, outer }, start: "outer" });
      const { ada, noor, to } = f;
      const { line: type } = yield* f.beside("build");
      yield* type("build as plain");
      yield* f.report(yield* f.child(to, 0), 1, "failed", "c4");
      const repair = '@t7 repair --notes "rename the flag"';
      const { id } = yield* ada.question(repair);
      const none = "0".repeat(32) + id.slice(32);
      const plain = '@plain fix --notes "rename the flag"';
      const again = "@t7 again --event failed --commit c --notes n";
      for (const [text, question, line] of [
        // A job that is no script, another input of the same script, and an id that nobody gave out.
        [plain, id, "@plain fix"],
        [again, id, "@t7 again"],
        [repair, none, "@t7 repair"],
        [repair, id.slice(0, 8) + none.slice(8), "@t7 repair"],
      ] as const) {
        expect(yield* noor.answer(text, question), text).toMatchObject({
          _tag: "refused",
          fault: {
            explanation: `${line} is not waiting for an answer now.`,
          },
        });
        expect(f.verdicts.at(-1), text).toMatchObject({ why: { _tag: "notWaiting", line } });
      }
      yield* f.quiet;
      expect(f.calls).toEqual([]);
      // Nothing of it closed the question.
      expect((yield* noor.answer(repair, id))._tag).toBe("accepted");
    }).pipe(Effect.scoped),
  depth,
);

/** A step that takes the name of somebody. */
const caller = (() => {
  const declaration = Program.make("caller", {
    args: {},
    inputs: { call: Schema.Struct({ who: Program.ActorName }).annotate({ actions: [] }) },
    events: { called: Schema.Struct({ who: Schema.String }) },
    outputs: {},
    startup: { actions: [] },
    needs: [],
  });
  const implementation = Program.implement(declaration, {
    inputs: { call: ({ who }) => Program.emit(declaration, "called", { who: who.name }) },
  });
  return native("caller", { declaration, implementation }, version(12));
})();

it.effect.prop(
  "Q3 an answer that names somebody its person may not reach is refused before it is saved, and the question stays open",
  draws,
  (draw) =>
    Effect.gen(function* () {
      // The project's service is a process that noor may not use, and one step of this script borrows it.
      const land = borrows(asks)
        .replace("use build", "use caller, build")
        .replace("       end builder.end", "       call caller.call")
        .replace("watch as watch", "caller as caller\nwatch as watch")
        .replace("? -> @builder.fix", "? -> @caller.call\n@caller: called -> called");
      const f = yield* answers(draw, { files: { land }, extra: [caller], service: "vault" });
      const { ada, noor, to } = f;
      yield* f.report(to, 1, "failed", "c4");
      const call = (who: string) => `@t7 call --who ${who}`;
      const own = yield* ada.question(call("@svc"));
      // The name is looked up first, so an id that a person read before does not save an answer either.
      for (const who of ["@nobody", "@Nobody", "@svc"]) {
        const reply = yield* noor.answer(call(who), own.id);
        expect(reply).toMatchObject({
          _tag: "refused",
          fault: { explanation: `No ${who} here. Check the name and try again.` },
        });
        expect(yield* noor.ask(call(who))).toEqual(reply);
      }
      yield* f.quiet;
      expect(yield* f.rows).toEqual([]);
      expect((yield* ada.question(call("@svc"))).id).toBe(own.id);
      expect((yield* ada.answer(call("@svc"), own.id))._tag).toBe("accepted");
      // The step gets the exact process that the name meant.
      const { name } = yield* f.child(to, 3);
      const [got] = yield* f.settle(
        read(f.ledger, "inbox/" + name),
        ({ length }) => length > 0,
        "the call",
      );
      expect(got!.body).toMatchObject({
        message: { data: { who: { name: "svc", to: { room: "vault" } } } },
      });
      expect(yield* f.rows).toHaveLength(1);
    }).pipe(Effect.scoped),
  depth,
);
