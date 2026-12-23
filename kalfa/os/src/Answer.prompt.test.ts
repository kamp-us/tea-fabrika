import { expect, it } from "@effect/vitest";
import { Arbitrary, Effect, Equal, Schema } from "effect";

import { answers, asks } from "./Answer.test-support.ts";
import { read } from "./Send.test-support.ts";
import { enter, key, screen, type } from "./Terminal.test-support.ts";
import { depth, draws } from "./Tree.test-support.ts";

const tab = key("tab");
const clear = key("c", undefined, true);
const Move = Schema.Literals([
  "enter",
  "enter",
  "enter",
  "tab",
  "tab",
  "back",
  "draft",
  "bare",
  "second",
]);
const decodeMail = Schema.decodeUnknownSync(
  Schema.Struct({
    senders: Schema.Array(Schema.Struct({ id: Schema.String })),
    message: Schema.Struct({ _tag: Schema.String }),
  }),
);
const moves = Arbitrary.schema(
  Schema.Array(Move).check(Schema.isMinLength(1), Schema.isMaxLength(6)),
);

const left = Arbitrary.schema(Schema.UndefinedOr(Schema.Literals(["draft", "tab"])));
// `end` takes no notes, so what Tab puts in the prompt is a whole answer to it. `fix` needs some.
for (const [input, notes] of [
  ["end", ""],
  ["fix", ' --notes "mine"'],
] as const)
  it.effect.prop(
    `P1 a prompt shows a typed input's question, and no key there answers it or sends its line anywhere: ${input}`,
    { ...draws, moves, left },
    (draw) =>
      Effect.gen(function* () {
        const f = yield* answers(draw, {
          files: { land: asks.replace("-> ? -> @builder.fix", `-> ? -> @builder.${input}`) },
        });
        const { ada, noor, to } = f;
        const bare = "@t7 " + input;
        yield* f.report(to, 1, "failed", "c1");
        const asked = yield* ada.question(bare + notes);
        const s = yield* screen(ada, ada.client, "/public", true, 16);
        const press = Effect.fnUntraced(function* (...keys: Parameters<typeof s.send>) {
          yield* s.send(...keys);
          yield* f.quiet;
        });
        const mail = Effect.map(read(f.ledger, "inbox/" + to.name), (rows) =>
          rows.map((row) => decodeMail(row.body)),
        );
        // This prompt's person started the job. Its host wakes it in their name, and they press nothing for that.
        const [wake] = yield* mail;
        const mine = Effect.map(mail, (rows) =>
          rows.filter(
            ({ senders, message }) =>
              message._tag !== "@wake" && Equal.equals(senders, wake!.senders),
          ),
        );
        let open = 1;
        const two = draw.word % 2 === 1;
        if (two) yield* f.report(to, 1, "failed", "c" + ++open);
        yield* press(type(bare + notes), enter);
        const says = two ? "2 questions take " + bare : asked.details[0]!;
        expect(s.output.some((frame) => frame.includes(says))).toBe(true);
        // At last, a line that this person typed, or the one that Tab puts there. Or this person did nothing more.
        const { left } = draw;
        const more = left && ([...draw.moves, "clear", "tab", "enter", "clear", left] as const);
        for (const move of more || []) {
          if (move === "enter") yield* press(enter);
          else if (move === "tab") yield* press(tab);
          else if (move === "back") yield* press({ ...tab, key: { ...tab.key, shift: true } });
          else if (move === "clear") yield* press(clear);
          else if (move === "second") yield* f.report(to, 1, "failed", "c" + ++open);
          else yield* press(clear, type(move === "bare" ? "@t7  " + input : bare + notes));
        }
        expect(yield* f.rows).toEqual([]);
        expect(yield* mine).toEqual([]);
        expect(yield* f.inbox(to)).toEqual([]);
        expect((yield* f.latest(to)).questions).toHaveLength(open);
        // Somebody else answers everything from outside this prompt. The line in it was for that, and goes nowhere.
        const line = input === "end" ? bare : bare + ' --notes "noor"';
        let answered = 0;
        for (; (yield* f.latest(to)).questions?.length; answered++) {
          const reply = yield* noor.ask(line);
          const shown = "questions" in reply ? reply.questions?.[0] : undefined;
          const { id } = shown ?? (yield* noor.question(line));
          expect((yield* noor.answer(line, id))._tag).toBe("accepted");
          yield* f.quiet;
          if (input === "end") break;
        }
        // The prompt reads its question again by itself here. That sends nothing either.
        expect(yield* mine).toEqual([]);
        yield* press(enter);
        yield* press(clear, type(`@t7  ${input}${notes}`), enter);
        yield* press(enter);
        expect(yield* mine).toEqual([]);
        expect(yield* f.rows).toHaveLength(input === "end" ? 1 : answered);
      }).pipe(Effect.scoped),
    depth,
  );
