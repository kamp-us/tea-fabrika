import { expect, it } from "@effect/vitest";
import { Arbitrary, Deferred, Effect, Schema } from "effect";

import { answers, around, asks, borrows, land } from "./Answer.test-support.ts";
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
  "refused",
  "cut",
  "paused",
  "away",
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
        const texts = Object.entries(files).map(([name, text]) => [name, borrows(text)] as const);
        const f = yield* answers(draw, {
          files: Object.fromEntries(texts),
          start,
          service: "public",
        });
        const { ada, noor } = f;
        const helper = yield* f.as([f.agent]);
        const way = [f.to];
        for (let i = 0; i < depth; i++) way.push(yield* f.child(way[i]!, 0));
        const owner = way.at(-1)!;
        const counts = new Map(rules.map((r) => [r, r.cap ?? 0]));
        const expected: (readonly [string, string])[] = [];
        let held: (typeof expected)[number][] = [];
        let open = 0;
        let answered = 0;
        let lost = 0;
        const refused = { person: 0, agent: 0 };
        const said = Effect.fnUntraced(function* (line: string) {
          const ask = yield* ada.ask(line);
          expect((yield* f.latest(owner)).questions).toHaveLength(open);
          const question =
            ask._tag === "confirmationRequired" ? ask.question : (ask as Several).questions?.[0];
          return question ?? (yield* Effect.die("not asked: " + JSON.stringify(ask)));
        });
        const taken = (who: string, notes: string, arrives = true) => {
          open--;
          answered++;
          if (arrives) expected.push([who, notes]);
          if (open) return;
          expected.push(...held);
          held = [];
        };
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
          ? ["changes", "changes", "changes", "failed", "cut", "refused", "refused"]
          : ["failed", "refused", "cut"];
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
            const { id } = yield* said(line);
            expect((yield* ada.answer(line, id))._tag).toBe("accepted");
            taken(f.owner, "answer" + n);
            yield* f.quiet;
          } else if (["refused", "cut", "paused", "away"].includes(event)) {
            // Between the save and the take, the job is held up, or the person who answered loses the computer they used, or both.
            if (!open) continue;
            const line = `@t7 ${input} --notes "answer${n}"`;
            const { id } = yield* said(line);
            const by = yield* f.device;
            const gone = event === "refused" || n % 2 === 0;
            // Once the script that asked has decided, its question is closed, also when the step then refuses the answer.
            const decided = event === "refused" && (n >> 1) % 2 === 1;
            const late = decided && n % way.length === depth;
            const replied = yield* Deferred.make<void>();
            const answer = Effect.gen(function* () {
              expect((yield* by.answer(line, id))._tag).toBe("accepted");
              yield* Deferred.succeed(replied, undefined);
            });
            if (event === "refused") {
              yield* f.between(
                way[n % way.length]!,
                answer,
                by.revoke,
                decided ? "decided" : "saved",
              );
            } else if (event === "cut") {
              const stop = Effect.gen(function* () {
                yield* Deferred.await(replied);
                yield* f.close;
                if (gone) yield* by.revoke;
              });
              yield* f.between(way[(n >> 1) % way.length]!, answer, stop, "taken");
              yield* f.reopen;
            } else {
              if (event === "paused") expect((yield* ada.exec("pause @t7"))._tag).toBe("accepted");
              else yield* f.unserve;
              yield* answer;
            }
            if (event === "paused" || event === "away") {
              yield* f.tick;
              expect(yield* ada.answer(line, id)).toMatchObject({ _tag: "refused" });
              if (gone) yield* by.revoke;
              if (event === "paused") expect((yield* ada.exec("resume @t7"))._tag).toBe("accepted");
              else {
                yield* f.serve;
                // A job that waits acts for whoever sent first. Somebody else's message ends the wait.
                yield* ada.submit(f.to, "awake" + n, { _tag: "@wake" });
              }
            }
            if (gone && !late) lost++;
            else taken(f.member, "answer" + n, !late);
            yield* f.quiet;
          } else yield* say(event, n);
          yield* f.quiet;
          expect(yield* f.inbox(owner), start + " " + n + " " + event).toEqual(expected);
          expect((yield* f.latest(owner)).questions ?? []).toHaveLength(open);
        }
        const state = yield* f.latest(owner);
        const caps = rules.flatMap((r) => (r.cap === undefined ? [] : [counts.get(r)!]));
        expect(state.counts.map((c) => c.remaining)).toEqual(caps);
        expect(yield* f.rows).toHaveLength(answered + lost);
        const waits = `@t7 ${input} waits for an answer.`;
        const heard = yield* noor.told;
        expect(
          heard.filter((t) => t === waits + " Press Tab to answer it. Nothing was sent."),
        ).toHaveLength(refused.person + lost);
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
        expect((yield* prompt.submit({ source: line, question: id, kind: "script" }))._tag).toBe(
          "accepted",
        );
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

/** A step can end by itself, or because its own code threw. */
const ends = { end: "ended", crash: "crashed" } as const;
type End = [keyof typeof ends, string];
for (const [how, ended] of Object.entries(ends) as End[])
  it.effect.prop(
    `Q3 a held message whose step ${ended} is refused, and only its own sender reads why`,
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
        const builder = yield* f.child(to, 0);
        const { name } = builder;
        const message = { _tag: how, data: {} };
        expect((yield* ada.submit(how === "end" ? to : builder, how, message))._tag).toBe(
          "accepted",
        );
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

it.effect.prop(
  "Q3 an answer that meets another question on its way waits behind it, in a script inside or one around",
  draws,
  (draw) =>
    Effect.gen(function* () {
      const f = yield* answers(draw, {
        files: { land: asks, outer: around(asks, "? -> @child.fix") },
        start: "outer",
      });
      const { ada, noor, to } = f;
      const inner = yield* f.child(to, 0);
      yield* f.report(inner, 1, "failed", "c4");
      const line = (by: string) => `@t7 repair --notes "from ${by}"`;
      const first = yield* ada.question(line("ada"));
      // The outer question opens before the outer script takes the answer to the inner one, or that answer comes later.
      const again = f.report(to, 1, "failed", "c5");
      const answer = Effect.gen(function* () {
        expect((yield* ada.answer(line("ada"), first.id))._tag).toBe("accepted");
      });
      yield* draw.order ? f.between(to, again, answer) : again;
      yield* f.quiet;
      if (!draw.order) {
        const outer = yield* ada.question(line("ada"));
        expect(outer.id).not.toBe(first.id);
        expect((yield* ada.answer(line("ada"), outer.id))._tag).toBe("accepted");
        yield* f.quiet;
      }
      expect(f.calls).toEqual([]);
      const second = yield* noor.question(line("noor"));
      expect((yield* noor.answer(line("noor"), second.id))._tag).toBe("accepted");
      yield* f.quiet;
      expect(f.calls).toEqual(draw.order ? ["from ada", "from noor"] : ["from noor", "from ada"]);
      expect((yield* ada.told).filter((t) => t.includes("Nothing was sent"))).toEqual([]);
    }).pipe(Effect.scoped),
  depth,
);

for (const [how, ended] of Object.entries(ends) as End[])
  it.effect.prop(
    `Q3 a person whose answer came after its step had ${ended} reads that their notes were not sent`,
    draws,
    (draw) =>
      Effect.gen(function* () {
        const land = asks + "\n@builder: ended -> gone";
        const f = yield* answers(draw, {
          files: { land, outer: around(asks) + "\n@child: gone -> gone" },
          start: draw.order ? "outer" : "land",
        });
        const { ada, noor } = f;
        const owner = draw.order ? yield* f.child(f.to, 0) : f.to;
        const line = `@t7 ${draw.order ? "repair" : "fix"} --notes "late"`;
        yield* f.report(owner, 1, "failed", "c4");
        const { id } = yield* noor.question(line);
        const builder = yield* f.child(owner, 0);
        // The answer is saved, and its step ends before the script that asked takes it.
        yield* f.between(
          owner,
          Effect.gen(function* () {
            expect((yield* noor.answer(line, id))._tag).toBe("accepted");
          }),
          Effect.gen(function* () {
            yield* ada.submit(builder, how, { _tag: how, data: {} });
            yield* f.settle(f.released(builder), Boolean, "the end");
          }),
        );
        const says = "builder ended. Your notes weren't sent.";
        yield* f.settle(noor.told, (all) => all.includes(says), "the private notice");
        yield* f.reopen;
        yield* f.quiet;
        expect((yield* noor.told).filter((t) => t === says)).toHaveLength(1);
        expect((yield* ada.told).filter((t) => t.includes("notes"))).toEqual([]);
        expect(f.calls).toEqual([]);
      }).pipe(Effect.scoped),
    depth,
  );

for (const how of ["stop", "kill"])
  it.effect.prop(
    `Q3 after a ${how} of the job, no answer and no held message reaches its step, and an answer it never took says so`,
    draws,
    (draw) =>
      Effect.gen(function* () {
        const line = '@t7 fix --notes "late"';
        const held = "@checks: changes -> @builder.fix { notes: notes }";
        const f = yield* answers(draw, {
          files: { land: asks.replace("@checks: changes -> changed", held) },
        });
        const { ada, noor, to } = f;
        yield* f.report(to, 1, "failed", "c4");
        yield* f.report(to, 1, "changes", "c4", "held", noor);
        const { id } = yield* noor.question(line);
        const ends = Effect.gen(function* () {
          expect((yield* ada.exec(how + " @t7 --yes"))._tag).toBe("ending");
          yield* f.settle(f.released(to), Boolean, "the end of the job");
        });
        const answer = Effect.gen(function* () {
          expect((yield* noor.answer(line, id))._tag).toBe("accepted");
        });
        // The question is open, or its answer is saved and the job has not taken it.
        yield* draw.order ? f.between(to, answer, ends) : ends;
        yield* f.reopen;
        yield* f.quiet;
        expect(yield* noor.answer(line, id)).toMatchObject({ _tag: "refused" });
        yield* f.quiet;
        expect(f.calls).toEqual([]);
        expect(yield* f.rows).toHaveLength(Number(draw.order));
        const told = yield* noor.told;
        expect(told).toContain("Ended @t7. The name is free.");
        const unsent = "@t7 ended. Your notes weren't sent.";
        expect(told.filter((text) => text === unsent)).toHaveLength(Number(draw.order));
        expect(told.filter((text) => /never taken|refused/u.test(text))).toEqual([]);
        expect(yield* ada.told).not.toContain(unsent);
      }).pipe(Effect.scoped),
    { ...depth, timeout: 60_000 },
  );

for (const how of ["stop", "kill"])
  it.effect.prop(
    `Q3 a ${how} while an answer, or a message held behind one, waits at the step tells its sender in plain words that it was not sent`,
    draws,
    (draw) =>
      Effect.gen(function* () {
        const fix = '@t7 fix --notes "late"';
        const held = "@checks: changes -> @builder.fix { notes: notes }";
        const f = yield* answers(draw, {
          files: { land: asks.replace("@checks: changes -> changed", held) },
        });
        const { ada, noor, to } = f;
        const builder = yield* f.child(to, 0);
        yield* f.report(to, 1, "failed", "c4");
        yield* f.report(to, 1, "changes", "c4", "held", ada);
        const { id } = yield* noor.question(fix);
        // The job took the answer and sent both on. Its step saved the first and begins neither.
        yield* f.between(
          builder,
          Effect.gen(function* () {
            expect((yield* noor.answer(fix, id))._tag).toBe("accepted");
          }),
          Effect.gen(function* () {
            yield* f.settle(f.inbox(to), (all) => all.length === 2, "both messages");
            expect((yield* ada.exec(how + " @t7 --yes"))._tag).toBe("ending");
          }),
        );
        yield* f.settle(f.released(to), Boolean, "the end of the job");
        yield* f.reopen;
        yield* f.quiet;
        expect(f.calls).toEqual([]);
        for (const [person, says] of [
          [noor, "builder ended. Your notes weren't sent."],
          [ada, "builder ended. Not sent: checks changes."],
        ] as const) {
          const told = yield* person.told;
          expect(told.filter((text) => text.includes("sent"))).toEqual([says]);
          expect(told.filter((text) => text.includes("never taken"))).toEqual([]);
        }
      }).pipe(Effect.scoped),
    { ...depth, timeout: 60_000 },
  );
