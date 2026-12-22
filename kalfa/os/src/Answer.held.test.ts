import { expect, it } from "@effect/vitest";
import { Arbitrary, Effect, Schema } from "effect";

import { answers, around, asks, land } from "./Answer.test-support.ts";
import { depth, draws } from "./Tree.test-support.ts";

/** One line of a script, as the test understands it: what it hears, and what it does with it. */
interface Rule {
  readonly on: string;
  readonly act: "send" | "ask";
  readonly cap?: number;
  readonly refill?: string;
  readonly spent?: "ask";
}
interface Script {
  readonly files: Readonly<Record<string, string>>;
  readonly start: string;
  readonly input: string;
  /** How deep the question's own script sits, and which step says the outer script's event. */
  readonly depth: number;
  readonly rules: readonly Rule[];
}
const both = (order: boolean) => {
  const lines = [
    "@checks: failed -> ? -> @builder.fix",
    "@checks: failed -> @builder.fix { notes: notes }",
  ];
  return asks.replace(lines[0]!, (order ? lines : lines.toReversed()).join("\n"));
};
const ci: Rule = { on: "failed", act: "send", cap: 3, refill: "changes" };
const review: Rule = { on: "changes", act: "send", cap: 2, spent: "ask" };
/** `land`'s lines from the page, one event with two lines in either order, and the question one or two scripts down. */
const scripts = (order: boolean): readonly Script[] => [
  { files: { land }, start: "land", input: "fix", depth: 0, rules: [ci, review] },
  {
    files: { land: both(order) },
    start: "land",
    input: "fix",
    depth: 0,
    rules: [
      { on: "failed", act: "ask" },
      { on: "failed", act: "send" },
    ],
  },
  {
    files: { land, outer: around(land, "@child.fix { notes: notes }") },
    start: "outer",
    input: "repair",
    depth: 1,
    rules: [ci, review, { on: "outside", act: "send" }],
  },
  {
    files: {
      land,
      outer: around(land),
      top: around(land, "@child.repair { notes: notes }", ["outer", "repair"]),
    },
    start: "top",
    input: "repair",
    depth: 2,
    rules: [ci, review, { on: "outside", act: "send" }],
  },
];

const Event = Schema.Literals([
  "failed",
  "changes",
  "changes",
  "outside",
  "person",
  "agent",
  "answer",
  "answer",
  "reopen",
]);
const events = Arbitrary.schema(
  Schema.Array(Event).check(Schema.isMinLength(6), Schema.isMaxLength(12)),
);

const names = ["the page's lines", "one event with two lines", "one script around", "two around"];
for (const [at, name] of names.entries())
  it.effect.prop(
    `Q3 a waiting input takes only its saved answer, and what a line sent goes on behind it once, in order, with its own sender: ${name}`,
    { ...draws, events },
    (draw) =>
      Effect.gen(function* () {
        const { files, start, input, depth, rules } = scripts(draw.order)[at]!;
        const f = yield* answers(draw, { files, start });
        const { ada, noor } = f;
        const helper = yield* f.as([f.agent]);
        let owner = f.to;
        for (let i = 0; i < depth; i++) owner = yield* f.child(owner, 0);
        const counts = new Map(rules.map((r) => [r, r.cap ?? 0]));
        const expected: (readonly [string, string])[] = [];
        let held: (typeof expected)[number][] = [];
        let open = 0;
        let answered = 0;
        const refused = { person: 0, agent: 0 };
        const say = Effect.fnUntraced(function* (event: string, n: number) {
          const by = n % 2 ? ada : noor;
          const who = n % 2 ? f.owner : f.member;
          const notes = event + n;
          if (event === "outside") yield* f.report(f.to, 1, "failed", "c" + n, notes, by);
          else yield* f.report(owner, 1, event, "c" + n, notes, by);
          for (const r of rules) if (r.refill === event) counts.set(r, r.cap!);
          const heard = rules
            .filter((r) => r.on === event)
            .map((r) => {
              if (r.cap === undefined) return r.act;
              const left = counts.get(r)!;
              counts.set(r, Math.max(0, left - 1));
              return left ? r.act : r.spent;
            });
          open += heard.filter((act) => act === "ask").length;
          for (const act of heard) if (act === "send") (open ? held : expected).push([who, notes]);
        });
        // Every run reaches a question with a message behind it, whatever the drawn events do.
        const first = rules.includes(review)
          ? ["changes", "changes", "changes", "failed"]
          : ["failed"];
        for (const [n, event] of [...first, ...draw.events, "answer"].entries()) {
          if (event === "outside" && !depth) continue;
          if (event === "reopen") {
            yield* f.quiet;
            yield* f.reopen;
          } else if (event === "person" || event === "agent") {
            const by = event === "agent" ? helper : noor;
            const notes = "typed" + n;
            const reply = yield* by.submit(f.to, notes, { _tag: input, data: { notes: notes } });
            expect(reply._tag).toBe("accepted");
            if (open) refused[event]++;
            else expected.push([event === "agent" ? f.agent.id : f.member, notes]);
            yield* f.quiet;
          } else if (event === "answer") {
            if (!open) continue;
            const line = `@t7 ${input} --notes "answer${n}"`;
            const ready = yield* f.latest(owner);
            const ask = yield* ada.ask(line);
            const question =
              ask._tag === "confirmationRequired" ? ask.question : (ask as Several).questions?.[0];
            expect(ready.questions).toHaveLength(open);
            if (!question) return yield* Effect.die("not asked: " + JSON.stringify(ask));
            expect((yield* ada.answer(line, question.id))._tag).toBe("accepted");
            open--;
            answered++;
            expected.push([f.owner, "answer" + n]);
            if (!open) {
              expected.push(...held);
              held = [];
            }
            yield* f.quiet;
          } else yield* say(event, n);
          yield* f.quiet;
          expect(yield* f.inbox(owner), start + " " + n + " " + event).toEqual(expected);
          expect((yield* f.latest(owner)).questions ?? []).toHaveLength(open);
        }
        const state = yield* f.latest(owner);
        const caps = rules.flatMap((r) => (r.cap === undefined ? [] : [counts.get(r)!]));
        expect(state.counts.map((c) => c.remaining)).toEqual(caps);
        expect(yield* f.rows).toHaveLength(answered);
        const waits = `@t7 ${input} waits for an answer.`;
        const heard = yield* noor.told;
        expect(
          heard.filter((t) => t === waits + " Press Tab to answer it. Nothing was sent."),
        ).toHaveLength(refused.person);
        expect((yield* helper.told).filter((t) => t === waits + " Nothing was sent.")).toHaveLength(
          refused.agent,
        );
      }).pipe(Effect.scoped),
    { ...depth, timeout: 120_000 },
  );
it.effect.prop(
  "Q3 each answer closes the question it was saved for, whichever of two comes first",
  draws,
  (draw) =>
    Effect.gen(function* () {
      const f = yield* answers(draw);
      const { ada, to } = f;
      yield* f.report(to, 1, "failed", "c4");
      yield* f.report(to, 1, "failed", "c5");
      const line = '@t7 fix --notes "same"';
      const both = ((yield* ada.ask(line)) as Several).questions!;
      const order = draw.order ? both : both.toReversed();
      const commits = draw.order ? ["c4", "c5"] : ["c5", "c4"];
      // Both answers wait in the inbox, from one prompt, when the job opens again.
      yield* f.close;
      const prompt = yield* ada.prompt;
      for (const { id } of order)
        expect((yield* prompt.submit({ source: line, question: id }))._tag).toBe("accepted");
      yield* f.reopen;
      yield* f.quiet;
      const open = (yield* f.states(to)).map(({ state }) =>
        (state.questions ?? []).map((q) => (q.trigger as Asked).event.data.commit),
      );
      expect(f.calls).toEqual(["same", "same"]);
      // Between the two, the second one is still open.
      expect(open.at(-1)).toEqual([]);
      expect(open.findLast((all) => all.length)).toEqual([commits[1]]);
    }).pipe(Effect.scoped),
  depth,
);
type Asked = { readonly event: { readonly data: { readonly commit: string } } };
type Several = { readonly questions?: readonly { readonly id: string }[] };

it.effect.prop(
  "Q3 a held message whose step ended is refused, and only its own sender reads why",
  draws,
  (draw) =>
    Effect.gen(function* () {
      const f = yield* answers(draw, {
        files: {
          land:
            asks.replace(
              "@checks: changes -> changed",
              "@checks: changes -> @builder.fix { notes: notes }",
            ) + "\n@builder: ended -> gone",
        },
      });
      const { ada, noor, to } = f;
      yield* f.report(to, 1, "failed", "c4");
      yield* f.report(to, 1, "changes", "c4", "late", noor);
      yield* f.quiet;
      expect(yield* f.inbox(to)).toEqual([]);
      const { name } = yield* f.child(to, 0);
      expect((yield* ada.submit(to, "end", { _tag: "end", data: {} }))._tag).toBe("accepted");
      yield* f.settle(
        noor.told,
        (all) => all.includes("builder ended. Not sent: checks changes."),
        "the private notice of " + name,
      );
      expect((yield* ada.told).filter((t) => t.includes("Not sent"))).toEqual([]);
      yield* f.reopen;
      yield* f.quiet;
      expect((yield* noor.told).filter((t) => t.includes("Not sent"))).toHaveLength(1);
      expect(f.calls).toEqual([]);
    }).pipe(Effect.scoped),
  depth,
);
