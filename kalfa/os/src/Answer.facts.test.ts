import { NodeServices } from "@effect/platform-node";
import { expect, it } from "@effect/vitest";
import { EntryId, TooBig } from "@kalfa/ledger";
import { Process, Program } from "@kalfa/program";
import { ProcessLedger } from "@kalfa/program/ledger";
import { Arbitrary, Effect, Option, Result, Schema } from "effect";
import { Command } from "effect/cli";
import { TestConsole } from "effect/testing";

import { answers, around, asks, borrows, costs, land } from "./Answer.test-support.ts";
import { native, script, version } from "./Pack.test-support.ts";
import { read, wrap } from "./Send.test-support.ts";
import { depth, draws } from "./Tree.test-support.ts";

const fix = '@t7 fix --notes "rename the flag"';
const paid = { actions: ["turn"], description: "Start a paid turn." };
const questionOf = (reply: { readonly question?: Shown | undefined } | object) =>
  "question" in reply ? (reply.question as Shown | undefined) : undefined;
type Shown = { readonly id: string; readonly details: readonly string[] };
const questionsOf = (reply: object) =>
  "questions" in reply ? (reply.questions as readonly Shown[]) : [];
const between = (minimum: number, maximum: number) =>
  Arbitrary.schema(Schema.Int.check(Schema.isBetween({ minimum, maximum })));

it.effect.prop(
  "Q2 whoever answers at the same moment, one answer is saved and sent, on the facts its person read",
  { ...draws, people: between(2, 4) },
  Effect.fnUntraced(function* (draw) {
    for (const change of [false, true]) {
      const book = costs({ payer: "ada", amount: 20 });
      const f = yield* answers(draw, { work: paid, authority: book.authority });
      const { ada, noor, to } = f;
      yield* f.report(to, 1, "failed", "c4");
      const people = [ada, noor, yield* f.as([f.host]), yield* f.as([yield* f.neighbor])].slice(
        0,
        draw.people,
      );
      const read = yield* Effect.forEach(people, (p) => p.question(fix));
      for (const q of read) expect(q.details).toContain("ada pays · $20");
      if (change) book.set({ payer: "ada", amount: 40 });
      const send = (who: number, id: string) =>
        people[who]!.answer(`@t7 fix --notes "from ${who}"`, id);
      let replies = yield* Effect.forEach(people, (_, i) => send(i, read[i]!.id), {
        concurrency: "unbounded",
      });
      if (change) {
        // Nobody had read the new amount, so nobody's answer stands.
        expect(yield* f.rows).toEqual([]);
        for (const reply of replies)
          expect(reply).toMatchObject({
            question: { details: expect.arrayContaining(["ada pays · $40"]) },
          });
        replies = yield* Effect.forEach(
          replies,
          (reply, i) =>
            send(i, reply._tag === "confirmationRequired" ? reply.question!.id : "none"),
          { concurrency: "unbounded" },
        );
      }
      const won = replies.flatMap((reply, i) => (reply._tag === "accepted" ? [i] : []));
      expect(won).toHaveLength(1);
      const who = won[0]! % 2 ? f.member : f.owner;
      for (const [i, reply] of replies.entries())
        if (i !== won[0])
          expect(reply).toMatchObject({
            _tag: "refused",
            fault: { explanation: who + " answered @t7 fix for c4. Your notes weren't sent." },
          });
      yield* f.quiet;
      expect(yield* f.inbox(to)).toEqual([[who, "from " + won[0]]]);
      expect(yield* f.rows).toHaveLength(1);
      expect((yield* f.rows)[0]).toMatchObject({
        type: "input",
        body: { owner: { id: to.id }, input: "fix", senders: [{ id: who }] },
      });
    }
  }, Effect.scoped),
  depth,
);

it.effect.prop(
  "Q4 a question keeps its id through a restart, and the same words asked again are a new question",
  draws,
  (draw) =>
    Effect.gen(function* () {
      const f = yield* answers(draw);
      const { ada, noor, to } = f;
      yield* f.report(to, 1, "failed", "c4", "same");
      const before = yield* ada.question(fix);
      const since = (yield* f.latest(to)).questions;
      yield* f.quiet;
      yield* f.reopen;
      yield* f.quiet;
      expect(yield* noor.question(fix)).toMatchObject({ id: before.id });
      expect((yield* f.latest(to)).questions).toEqual(since);
      expect((yield* noor.answer(fix, before.id))._tag).toBe("accepted");
      yield* f.quiet;
      yield* f.report(to, 1, "failed", "c4", "same");
      const next = yield* ada.question(fix);
      expect(next.details).toEqual(before.details);
      expect(next.id).not.toBe(before.id);
      expect(yield* ada.answer(fix, before.id)).toMatchObject({
        _tag: "refused",
        fault: { explanation: f.member + " answered @t7 fix for c4. Your notes weren't sent." },
      });
      yield* f.quiet;
      expect(f.calls).toEqual(["rename the flag"]);
    }).pipe(Effect.scoped),
  depth,
);

// A drawn script: each node acts or not, and says two words and that it ended. Each goes on to a later node, a notice, a question or a capped line.
const Node = Schema.Struct({
  acts: Schema.Boolean,
  nested: Schema.Boolean,
  hears: Schema.Boolean,
  lines: Schema.Tuple([Schema.Natural, Schema.Natural, Schema.Natural]),
});
const nodes = Arbitrary.schema(
  Schema.Array(Node).check(Schema.isMinLength(3), Schema.isMaxLength(5)),
);
const blank = { args: {}, outputs: {}, startup: { actions: [] }, needs: [] };
const empty = Schema.Struct({});
const worker = (name: string, acts: boolean) => {
  const declaration = Program.make(name, {
    ...blank,
    inputs: {
      go: empty.annotate({
        actions: acts ? ["act"] : [],
        ...(acts ? { description: "Write to a file." } : {}),
      }),
    },
    events: { a: empty, b: empty },
  });
  const implementation = Program.implement(declaration, { inputs: { go: () => Effect.void } });
  return { declaration, implementation };
};

it.effect.prop(
  "Q5 the question names every action its answer can reach, however deep, and what is left of each capped line",
  { ...draws, nodes, parked: between(0, 2) },
  (draw) =>
    Effect.gen(function* () {
      const { nodes } = draw;
      const lines: string[] = [];
      const reach: (readonly { to?: number; cap?: number; word: string }[])[] = [];
      for (const [i, node] of nodes.entries())
        reach.push(
          node.lines.map((draw, w) => {
            const word = ["a", "b", "ended"][w]!;
            // A script inside that hears its step end says `a` for it, and nobody around it hears an end.
            const told = w < 2 || !node.nested || !node.hears;
            // An ended step takes nothing more, so its end goes only to a later one.
            const kind = w < 2 ? draw % 5 : draw % 3;
            const later = i + 1 + (Math.floor(draw / 5) % 3);
            const from = `@s${i}: ${word} -> `;
            if (kind < 3 && later < nodes.length) {
              lines.push(from + `@s${later}.go`);
              return told ? { to: later, word } : { word };
            }
            if (kind === 3) {
              const cap = 1 + (draw % 4);
              const back = draw % (i + 1);
              lines.push(from + `@s${back}.go max ${cap} then -> note${i}${word}`);
              return told ? { to: back, cap, word } : { word };
            }
            lines.push(from + (kind === 4 ? "? -> @s0.go" : `note${i}${word}`));
            return { word };
          }),
        );
      const steps = nodes.map((node, i) =>
        node.nested ? `box${i} as s${i}` : `${node.acts ? "doer" : "quiet"} as s${i}`,
      );
      const boxes = nodes.flatMap((node, i) =>
        node.nested
          ? [
              script(
                "box" + i,
                [
                  "from . use " + (node.acts ? "doer" : "quiet"),
                  `inputs go in${i}.go`,
                  `${node.acts ? "doer" : "quiet"} as in${i}`,
                  `@in${i}: a -> a`,
                  `@in${i}: b -> b`,
                  ...(node.hears ? [`@in${i}: ended -> a`] : []),
                ].join("\n"),
              ),
            ]
          : [],
      );
      const used = [
        ...new Set(nodes.map((n, i) => (n.nested ? "box" + i : n.acts ? "doer" : "quiet"))),
      ];
      const f = yield* answers(draw, {
        extra: [
          native("doer", worker("doer", true), version(5)),
          native("quiet", worker("quiet", false), version(6)),
          ...boxes,
        ],
        files: {
          land: [
            "from . use verify, " + used.join(", "),
            "inputs fix s0.go",
            "       report checks.report",
            ...(draw.parked ? [`       other s${draw.parked}.go`] : []),
            ...steps,
            "verify as checks",
            "@checks: failed -> ? -> @s0.go",
            // Another question can wait at a step on the way. It can be answered first, so it hides nothing behind it.
            draw.parked
              ? `@checks: changes -> ? -> @s${draw.parked}.go`
              : "@checks: changes -> fixed",
            "@checks: landed -> fixed",
            ...lines,
          ]
            .join("\n")
            .replace("inputs fix", "inputs go"),
        },
      });
      if (draw.parked) yield* f.report(f.to, nodes.length, "changes", "c3");
      yield* f.report(f.to, nodes.length, "failed", "c4");
      const { details } = yield* f.ada.question("@t7 go");
      // The second walk: only the drawn table, never the script or its checker.
      const seen = new Set([0]);
      const rounds = new Set<string>();
      for (const at of seen)
        for (const { to, cap, word } of reach[at]!) {
          if (cap)
            rounds.add(
              `After s${at} ${word}: up to ${cap} more ${cap === 1 ? "try" : "tries"} without asking.`,
            );
          if (to !== undefined) seen.add(to);
        }
      const acts = [...seen]
        .filter((i) => nodes[i]!.acts)
        .map((i) => (nodes[i]!.nested ? "in" + i : "s" + i) + " may write to a file.");
      expect(details.filter((d) => d.includes(" may ") && !d.includes(" answer")).sort()).toEqual(
        acts.sort(),
      );
      expect(details.filter((d) => d.startsWith("After ")).sort()).toEqual([...rounds].sort());
    }).pipe(Effect.scoped),
  depth,
);

it.effect.prop(
  "Q5 land's question says what its answer does, and what waits behind it",
  draws,
  (draw) =>
    Effect.gen(function* () {
      const f = yield* answers(draw, { files: { land } });
      const { ada, noor, to } = f;
      for (const c of ["c1", "c2", "c4"]) yield* f.report(to, 1, "changes", c);
      yield* f.quiet;
      const first = yield* ada.question(fix);
      expect(first.line).toBe("@t7 fix");
      expect(first.details).toEqual([
        `Answer @t7 fix · c4 · started by ${f.owner}`,
        `Job ${to.id.slice(0, 8)} · asked by checks, changes`,
        `You or ${f.member} may answer.`,
        "builder may push a commit.",
        "deliver may queue this commit for merge.",
      ]);
      // A failed check spends one of its three tries, and its message waits behind the answer.
      yield* f.report(to, 1, "failed", "c4", "late", noor);
      yield* f.quiet;
      const stale = yield* ada.answer(fix, first.id);
      expect(stale).toMatchObject({
        _tag: "confirmationRequired",
        question: {
          details: expect.arrayContaining([
            "Then builder also gets 1 held message: checks failed.",
          ]),
        },
      });
      yield* f.quiet;
      expect(f.calls).toEqual(["", ""]);
      if (stale._tag !== "confirmationRequired" || !stale.question)
        return yield* Effect.die("not asked again");
      expect((yield* ada.answer(fix, stale.question.id))._tag).toBe("accepted");
      yield* f.quiet;
      expect(f.calls).toEqual(["", "", "rename the flag", "late"]);
      expect((yield* f.latest(to)).counts).toEqual([
        { line: 1, remaining: 2 },
        { line: 2, remaining: 0 },
      ]);
    }).pipe(Effect.scoped),
  depth,
);

it.effect.prop(
  "Q5 an answer that leads to a waiting input shows, and is blocked by, what that input goes on to do",
  draws,
  (draw) =>
    Effect.gen(function* () {
      const book = costs({ payer: "ada", amount: 20 });
      const text = asks
        .replace("verify as checks", "verify as checks\nverify as prep")
        .replace("       end builder.end", "       go prep.report")
        .replace(
          "@checks: changes -> changed",
          "@checks: changes -> ? -> @prep.report\n@prep: failed -> @builder.fix { notes: notes }\n@prep: changes -> seen\n@prep: landed -> seen",
        );
      const files = { land: text };
      const f = yield* answers(draw, { files, work: paid, authority: book.authority });
      const { ada, noor, to } = f;
      const go = "@t7 go --event failed --commit c --notes again";
      yield* f.add("public", "vault", "vault", "own");
      yield* f.setup("vault");
      yield* f.report(to, 1, "changes", "c4");
      const alone = yield* ada.question(go);
      expect(alone.details.slice(3)).toEqual([
        "ada pays · $20",
        "builder may start a paid turn.",
        "deliver may queue this commit for merge.",
      ]);
      yield* f.report(to, 1, "failed", "c4");
      expect(yield* ada.question(go)).toEqual(alone);
      book.set(undefined);
      expect((yield* ada.question(go)).details).toContain(
        "The payer and cost are not available yet, so @t7 go cannot be answered.",
      );
      book.set({ payer: "ada", amount: 20, room: "vault" });
      expect((yield* noor.question(go)).details).toEqual([
        "You can't answer this. It can do something you may not see.",
      ]);
      book.set({ payer: "ada", amount: 20 });
      // The other answer is saved and its job has not taken it.
      yield* f.close;
      const other = yield* noor.question(fix);
      expect((yield* noor.answer(fix, other.id))._tag).toBe("accepted");
      expect(yield* ada.question(go)).toEqual(alone);
      expect((yield* ada.answer(go, alone.id))._tag).toBe("accepted");
      yield* f.reopen;
      yield* f.quiet;
      expect(f.calls).toEqual(["rename the flag", "again"]);
    }).pipe(Effect.scoped),
  depth,
);

/** A step that a push goes on to, and that can send the builder back to work. */
const probe = Program.make("probe", {
  ...blank,
  inputs: {
    look: Schema.Struct({ commit: Schema.String }).annotate({ actions: [] }),
    report: Schema.Struct({
      event: Schema.Literals(["red", "fine"]),
      commit: Schema.String,
      notes: Schema.String,
    }).annotate({ actions: [] }),
  },
  events: {
    red: Schema.Struct({ notes: Schema.String }),
    fine: Schema.Struct({ commit: Schema.String }),
  },
});
it.effect.prop(
  "Q5 a payer hears the notes only for the step they go to, and held messages are told with the paid turns they start",
  draws,
  (draw) =>
    Effect.gen(function* () {
      const asked: unknown[] = [];
      const book = costs({ payer: "ada", amount: 20 });
      const file =
        asks
          .replace("build as builder", "build as builder\nbuild as second")
          .replace(
            "@checks: failed -> ? -> @builder.fix",
            "@checks: failed -> ? -> @builder.fix\n@checks: failed -> @builder.fix { notes: notes }",
          ) + "\n@builder: pushed -> @second.fix { notes: commit }\n@second: pushed -> changed";
      // The same steps, also with the input that takes the answer one script further down.
      const inner = file.replace("@checks: failed -> ? -> @builder.fix\n", "");
      const f = yield* answers(draw, {
        files: draw.order
          ? { land: file }
          : {
              land: inner,
              outer: around(
                asks,
                "? -> @child.fix\n@checks: failed -> @child.fix { notes: notes }",
              ),
            },
        start: draw.order ? "land" : "outer",
        work: paid,
        authority: () => ({
          ...book.authority(),
          cost: (_step, _input, data) => {
            asked.push(data);
            return { payer: "ada", amount: 20 };
          },
        }),
      });
      const { ada, to } = f;
      const [line, step, at] = draw.order ? ["@t7 fix", "builder", 2] : ["@t7 repair", "child", 1];
      const say = line + ' --notes "rename the flag"';
      yield* f.report(to, at, "failed", "c4");
      asked.length = 0;
      const first = yield* ada.question(say);
      expect(asked).toEqual([{ notes: "rename the flag" }, undefined]);
      const turns = "It may start another paid turn.";
      expect(first.details.at(-1)).toBe(
        `Then ${step} also gets 1 held message: checks failed. ${turns}`,
      );
      yield* f.report(to, at, "failed", "c5");
      const both = questionsOf(yield* ada.ask(say));
      const open = `another question about ${line} is still open.`;
      expect(both.map((q) => q.details.at(-1))).toEqual([
        `2 held messages stay: ${open}`,
        `2 held messages stay: ${open}`,
      ]);
      // An answer that is saved closes its question, before its job takes it.
      yield* f.close;
      expect((yield* ada.answer(say, both[0]!.id))._tag).toBe("accepted");
      expect((yield* ada.question(say)).details.at(-1)).toBe(
        `Then ${step} also gets 2 held messages: checks failed, checks failed. ${turns}`,
      );
      yield* f.reopen;
      yield* f.quiet;
      expect(f.calls[0]).toBe("rename the flag");
    }).pipe(Effect.scoped),
  depth,
);

const probing = native(
  "probe",
  {
    declaration: probe,
    implementation: Program.implement(probe, {
      inputs: {
        look: () => Effect.void,
        report: ({ event, commit, notes }) =>
          event === "red"
            ? Program.emit(probe, "red", { notes })
            : Program.emit(probe, "fine", { commit }),
      },
    }),
  },
  version(8),
);
/** A script around `land` that passes everything on. */
const outer = `from . use land
inputs fix child.fix
       report child.report
       told child.told
outputs done { commit }
land as child
@child: changed -> changed
@child: seen -> seen
@child: stuck -> stuck
@child: done -> done!`;
/** What is left of a line's tries, by hand, and the word that fills them again. */
const tries = (n: number, again = "") =>
  `up to ${n} more ${n === 1 ? "try" : "tries"} without asking${again}.`;

// Plants: say nothing of the word; say what is left in place of the line's own count; or name the step that the line hears.
it.effect.prop(
  "Q5 the question shows how many tries its answer has left, and which word gives them back, whoever says that",
  { ...draws, spent: between(0, 3), nested: Arbitrary.schema(Schema.Boolean) },
  Effect.fnUntraced(function* ({ spent, nested, ...draw }) {
    for (const refill of ["@checks: changes", "@probe: fine", undefined]) {
      const land = `from . use build, verify, probe
inputs fix builder.fix
       report checks.report
       told probe.report
outputs done { commit }
build as builder
verify as checks
probe as probe
@checks: failed -> ? -> @builder.fix
@checks: changes -> changed
@checks: landed -> seen
@builder: pushed -> @probe.look
@probe: red -> @builder.fix { notes: notes } max 3${refill ? " per " + refill : ""} then -> stuck
@probe: fine -> done!`;
      const f = yield* answers(draw, {
        extra: [probing],
        files: { land, outer },
        start: nested ? "outer" : "land",
      });
      const { ada, to } = f;
      const job = nested ? yield* f.child(to, 0) : to;
      for (let i = 0; i < spent; i++) yield* f.report(job, 2, "red", "c" + i);
      yield* f.report(job, 1, "failed", "c4");
      const says = (n: number) =>
        "After probe red: " + tries(n, refill ? `, and 3 again after each ${refill}` : "");
      const first = yield* ada.question(fix);
      expect(first.details.slice(3)).toEqual(["builder may push a commit.", says(3 - spent)]);
      // The tries fill again under the person who read, so their Enter shows the new number and sends nothing.
      if (!spent || refill !== "@checks: changes") continue;
      yield* f.report(job, 1, "changes", "c5");
      expect(yield* ada.answer(fix, first.id)).toMatchObject({
        question: { details: expect.arrayContaining([says(3)]) },
      });
      expect(yield* f.rows).toEqual([]);
    }
  }, Effect.scoped),
  { ...depth, timeout: 60_000 },
);

it.effect.prop(
  "Q5 the CI line of the guideline page says its count, its own limit and the review that gives it back",
  { ...draws, spent: between(0, 3) },
  ({ spent, ...draw }) =>
    Effect.gen(function* () {
      const land = `from . use build, verify
inputs fix builder.fix
       report checks.report
outputs done { commit }
build as builder
verify as checks
@builder: pushed -> @checks.report { event: commit, commit: commit, notes: commit }
@checks: failed -> @builder.fix { notes: notes } max 3 per @checks: changes then -> stuck
@checks: changes -> @builder.fix { notes: notes } max 2 then -> ? -> @builder.fix
@checks: landed -> done!`;
      const f = yield* answers(draw, { files: { land } });
      for (const n of [1, 2, 3]) yield* f.report(f.to, 1, "changes", "c" + n);
      for (let i = 0; i < spent; i++) yield* f.report(f.to, 1, "failed", "d" + i);
      const { details } = yield* f.ada.question(fix);
      expect(details.filter((text) => text.startsWith("After "))).toEqual([
        "After checks failed: " + tries(3 - spent, ", and 3 again after each @checks: changes"),
        "After checks changes: " + tries(0),
      ]);
    }).pipe(Effect.scoped),
  depth,
);

/** The step whose word would fill a line again. It can be over before the question is asked. */
it.effect.prop(
  "Q5 a line that only a step that is over could fill again counts as one that nothing fills",
  { ...draws, spent: Arbitrary.schema(Schema.Boolean) },
  ({ spent, ...draw }) =>
    Effect.gen(function* () {
      const land = `from . use build, verify, deliver, probe
inputs fix builder.fix
       report checks.report
       told probe.report
       end filler.end
outputs done { commit }
build as builder
verify as checks
probe as probe
deliver as deliver
build as filler
@checks: failed -> ? -> @builder.fix
@checks: changes -> changed
@checks: landed -> seen
@builder: pushed -> @probe.look
@probe: red -> @deliver.ready { commit: notes } max 1 per @filler: pushed then -> stuck
@probe: fine -> done!
@filler: pushed -> filled
@filler: ended -> quiet
@deliver: landed -> seen`;
      const f = yield* answers(draw, { extra: [probing], files: { land } });
      const { ada, to } = f;
      if (spent) yield* f.report(to, 2, "red", "c1", "n1");
      yield* f.report(to, 1, "failed", "c4");
      const does = "deliver may queue this commit for merge.";
      const left = spent ? 0 : 1;
      const before = yield* ada.question(fix);
      expect(before.details.slice(4)).toEqual([
        does,
        "After probe red: " + tries(left, ", and 1 again after each @filler: pushed"),
      ]);
      const filler = yield* f.child(to, 4);
      yield* ada.submit(filler, "over", { _tag: "end", data: {} });
      yield* f.settle(f.released(filler), Boolean, "the end of a step");
      yield* f.quiet;
      const after = yield* ada.question(fix);
      expect(after.details.slice(4)).toEqual([
        ...(spent ? [] : [does]),
        "After probe red: " + tries(left),
      ]);
      expect((yield* ada.answer(fix, before.id))._tag).toBe("confirmationRequired");
      expect((yield* ada.answer(fix, after.id))._tag).toBe("accepted");
    }).pipe(Effect.scoped),
  { ...depth, timeout: 60_000 },
);

it.effect.prop(
  "Q5 what a spent line starts is left out only when nothing can ever fill that line, whoever it would be",
  {
    ...draws,
    spent: Arbitrary.schema(Schema.Boolean),
    nested: Arbitrary.schema(Schema.Boolean),
  },
  Effect.fnUntraced(function* ({ spent, nested, ...draw }) {
    // The first word comes from somebody else, also after the answer is accepted. The second one can follow from the answer. The last line
    // has no word that fills it.
    for (const refill of [" per @checks: changes", " per @probe: fine", ""]) {
      const land = `from . use build, verify, deliver, probe
inputs fix builder.fix
       report checks.report
       told probe.report
outputs done { commit }
build as builder
verify as checks
probe as probe
deliver as deliver
@checks: failed -> ? -> @builder.fix
@checks: changes -> changed
@checks: landed -> seen
@builder: pushed -> @probe.look
@probe: red -> @deliver.ready { commit: notes } max 1${refill} then -> stuck
@deliver: landed -> seen
@probe: fine -> done!`;
      const f = yield* answers(draw, {
        extra: [probing],
        files: { land, outer },
        start: nested ? "outer" : "land",
      });
      const { ada, noor, to } = f;
      const job = nested ? yield* f.child(to, 0) : to;
      if (spent) yield* f.report(job, 2, "red", "c1", "n1");
      yield* f.report(job, 1, "failed", "c4");
      const does = "deliver may queue this commit for merge.";
      const shown = yield* ada.question(fix);
      const open = !spent || !!refill;
      expect(shown.details.filter((text) => text === does)).toHaveLength(Number(open));
      expect(yield* ada.answer(fix, shown.id)).toMatchObject({
        _tag: "accepted",
      });
      if (refill === " per @probe: fine") continue;
      // What was shown can come true after the answer, and what was left out cannot.
      yield* f.report(job, 1, "changes", "c5", "", noor);
      yield* f.report(job, 2, "red", "c6", "n2");
      yield* f.quiet;
      const { name } = yield* f.child(job, 3);
      const got = yield* read(f.ledger, "inbox/" + name);
      expect(got).toHaveLength(Number(spent) + Number(open));
    }
  }, Effect.scoped),
  { ...depth, timeout: 60_000 },
);

it.effect.prop(
  "Q6 a payer, a cost or an effect that nobody can name is said, and only an unreported cost can be accepted",
  draws,
  (draw) =>
    Effect.gen(function* () {
      const wide = asks
        .replace(
          "@builder: pushed -> @deliver.ready",
          "@builder: pushed -> @deliver.ready\n@builder: pushed -> @mute.act",
        )
        .replace("use build, verify, deliver", "use build, verify, deliver, mute")
        .replace("deliver as deliver", "deliver as deliver\nmute as mute");
      const mute = Program.make("mute", {
        ...blank,
        inputs: { act: Schema.Struct({ commit: Schema.String }).annotate({ actions: ["act"] }) },
        events: {},
      });
      const extra = [
        native(
          "mute",
          {
            declaration: mute,
            implementation: Program.implement(mute, { inputs: { act: () => Effect.void } }),
          },
          version(7),
        ),
      ];
      const payer = "The payer and cost are not available yet, so @t7 fix cannot be answered.";
      const cases = [
        { say: payer, work: paid, cost: undefined, ok: false },
        {
          say: "ada pays · cost not reported",
          work: paid,
          cost: { payer: "ada", amount: null },
          ok: true,
        },
        { say: "ada pays · $0", work: paid, cost: { payer: "ada", amount: 0 }, ok: true },
        {
          say: "ada pays · $20 to $40",
          work: paid,
          cost: { payer: "ada", amount: null, budget: { from: 20, to: 40 } },
          ok: true,
        },
        {
          say: "mute does not say what act does. This cannot be answered yet.",
          files: { land: wide },
          extra,
          ok: false,
        },
        {
          say: "builder does not say what fix does. This cannot be answered yet.",
          work: { description: "" },
          ok: false,
        },
      ];
      for (const { say, ok, cost, ...options } of cases) {
        const f = yield* answers(draw, { ...options, ...costs(cost) });
        yield* f.report(f.to, 1, "failed", "c4");
        const shown = yield* f.ada.question(fix);
        expect(shown.details, say).toContain(say);
        const reply = yield* f.ada.answer(fix, shown.id);
        yield* f.quiet;
        expect(f.calls, say).toEqual(ok ? ["rename the flag"] : []);
        expect(yield* f.rows, say).toHaveLength(ok ? 1 : 0);
        if (ok) expect(reply._tag, say).toBe("accepted");
        else expect(reply, say).toEqual({ _tag: "confirmationRequired", question: shown });
      }
    }).pipe(Effect.scoped),
  { ...depth, timeout: 60_000 },
);

it.effect.prop(
  "Q6 a version that is not installed is named, and the question it blocks stays open",
  draws,
  (draw) =>
    Effect.gen(function* () {
      const absent: { program?: string } = {};
      const f = yield* answers(draw, { absent });
      const { ada, to } = f;
      yield* f.report(to, 1, "failed", "c4");
      const ready = yield* ada.question(fix);
      const says = (step: string) =>
        `The version of ${step} this job uses is not installed, so @t7 fix cannot be answered.`;
      for (const [program, step] of [
        ["deliver", "deliver"],
        ["build", "builder"],
      ] as const) {
        absent.program = "/packs/sample/" + program;
        const shown = yield* ada.question(fix);
        expect(shown.details.slice(3)).toEqual([says(step)]);
        for (const { id } of [ready, shown])
          expect(yield* ada.answer(fix, id)).toEqual({
            _tag: "confirmationRequired",
            question: shown,
          });
      }
      absent.program = "/packs/sample/land";
      expect(yield* ada.answer(fix, ready.id)).toMatchObject({
        _tag: "refused",
        fault: { code: "question", explanation: says("t7") },
      });
      yield* f.quiet;
      expect(f.calls).toEqual([]);
      expect(yield* f.rows).toEqual([]);
      delete absent.program;
      expect(yield* ada.question(fix)).toEqual(ready);
      expect((yield* ada.answer(fix, ready.id))._tag).toBe("accepted");
      // The script inside asked, and it did not end: this host only cannot read it.
      const g = yield* answers(draw, {
        absent,
        files: { land: asks, outer: around(asks) },
        start: "outer",
      });
      yield* g.report(yield* g.child(g.to, 0), 1, "failed", "c4");
      const line = '@t7 repair --notes "rename the flag"';
      const { id } = yield* g.ada.question(line);
      absent.program = "/packs/sample/land";
      expect(yield* g.ada.answer(line, id)).toMatchObject({
        _tag: "refused",
        fault: { explanation: says("child").replace("fix", "repair") },
      });
      delete absent.program;
      expect((yield* g.ada.answer(line, id))._tag).toBe("accepted");
      if (draw.order) yield* g.quiet;
      expect(yield* g.noor.answer(line, id)).toMatchObject({
        fault: {
          explanation: g.owner + " answered @t7 repair for c4. Your notes weren't sent.",
        },
      });
    }).pipe(Effect.scoped),
  depth,
);

it.effect.prop(
  "Q7 nobody answers through an agent, and a person who lost the room before the save does not answer",
  { ...draws, place: between(0, 2) },
  (draw) =>
    Effect.gen(function* () {
      const f = yield* answers(draw);
      const { ada, to } = f;
      yield* f.report(to, 1, "failed", "c4");
      const shown = yield* ada.question(fix);
      const chain = [f.guest, f.host];
      chain.splice(draw.place, 0, f.agent as never);
      const [first, ...rest] = chain;
      const mixed = yield* f.as([first!, ...rest]);
      expect(yield* mixed.answer(fix, shown.id)).toMatchObject({
        _tag: "refused",
        fault: { explanation: f.agent.name + " may not answer @t7 fix." },
      });
      expect(yield* mixed.ask(fix)).toMatchObject({
        _tag: "refused",
        fault: { explanation: "@t7 fix waits for an answer. Nothing was sent." },
      });
      const leaver = yield* f.as([f.guest]);
      expect((yield* leaver.question(fix)).details).toEqual(
        shown.details.map((d) => (d.startsWith("You or") ? `You or ${f.owner} may answer.` : d)),
      );
      if (draw.order) yield* f.revoke;
      else yield* f.evict;
      expect((yield* leaver.answer(fix, shown.id))._tag).toBe("refused");
      yield* f.quiet;
      expect(f.calls).toEqual([]);
      expect(yield* f.rows).toEqual([]);
      expect((yield* ada.question(fix)).details).toContain(
        // One computer is gone in the first case. She may still answer from another.
        draw.order ? `You or ${f.member} may answer.` : "Only you may answer.",
      );
      expect((yield* ada.answer(fix, shown.id))._tag).toBe("accepted");
    }).pipe(Effect.scoped),
  depth,
);

it.effect.prop(
  "Q6 a look at an input where no question waits any more says so, sends nothing, and tells a person without access nothing",
  draws,
  (draw) =>
    Effect.gen(function* () {
      const f = yield* answers(draw, { home: true });
      for (const relation of ["reader", "user"]) yield* f.grant("person", relation);
      const { ada, noor, to } = f;
      const over = (line: string) => ({
        _tag: "over",
        why: line + " is not waiting for an answer now.",
      });
      yield* f.report(to, 1, "failed", "c4");
      const shown = yield* ada.question(fix);
      expect(yield* ada.look(fix)).toEqual({ _tag: "open", question: shown });
      const input = { _tag: "fix", data: { notes: "" } };
      // A look sends nothing, also with the very facts that an answer would have.
      const looked = yield* ada.arrives(to, input, { question: shown.id, look: true });
      expect(looked.verdict).toEqual({ _tag: "confirmationRequired", question: shown });
      // An answer that the inbox did not take is not saved as one, so the question stays.
      const { verdict } = yield* ada.arrives(to, input, { question: shown.id });
      expect(verdict).toMatchObject({ success: { _tag: "refused", reason: "invalid" } });
      expect(yield* f.rows).toEqual([]);
      expect(yield* ada.look(fix)).toEqual({ _tag: "open", question: shown });
      // An input that nobody asked about gets the same words.
      expect(yield* ada.look("@t7 end")).toEqual(over("@t7 end"));
      expect((yield* noor.answer(fix, shown.id))._tag).toBe("accepted");
      if (draw.order) yield* f.quiet;
      expect(yield* ada.look(fix)).toEqual(over("@t7 fix"));
      // Her answer goes in, and then she may still read the room and use nothing there.
      yield* f.quiet;
      yield* f.grant("person", "user", f.them, "Delete");
      expect(yield* noor.look(fix)).toEqual({
        _tag: "over",
        why: "The accepting computer refused this request.",
      });
      // No fact of the job is in the reason. A line that is no answer is left to the check of every line.
      for (const asked of [{ question: shown.id }, { look: true }])
        expect((yield* noor.arrives(to, input, asked)).verdict).toEqual({
          _tag: "refused",
          reason: "question",
          why: { _tag: "denied" },
        });
      expect((yield* noor.arrives(to, input, {})).verdict).toBeUndefined();
      yield* f.quiet;
      expect(f.calls).toEqual(["rename the flag"]);
      expect(yield* f.rows).toHaveLength(1);
      // So she is not named as one who may answer the next question.
      yield* f.report(to, 1, "failed", "c5", "", ada);
      expect((yield* ada.question(fix)).details[2]).toBe("Only you may answer.");
    }).pipe(Effect.scoped),
  depth,
);

it.effect.prop(
  "Q10 what an answer can do in a room its person cannot read blocks it, and nothing sent to that person tells which",
  draws,
  (draw) =>
    Effect.gen(function* () {
      const only = "You can't answer this. It can do something you may not see.";
      const book = costs({ payer: "ada", amount: 20 });
      const f = yield* answers(draw, {
        files: {
          land: asks,
          outer: around(asks),
          top: around(asks, undefined, ["outer", "repair"]),
        },
        start: "top",
        work: paid,
        authority: book.authority,
      });
      yield* f.add("public", "vault", "vault", "own");
      yield* f.setup("vault");
      const inner = yield* f.child(yield* f.child(f.to, 0), 0);
      yield* f.report(inner, 1, "failed", "c4");
      const line = '@t7 repair --notes "rename the flag"';
      const open = yield* f.noor.question(line);
      expect(open.details).toContain("ada pays · $20");
      const builder = yield* f.child(inner, 0);
      const checks = yield* f.child(inner, 1);
      const deliver = yield* f.child(inner, 2);
      // The same project, read by the same person, with one step's room out of reach. What is in there differs by `secret`.
      const hidden = (name: string, secret: string) =>
        f.as(
          [f.guest],
          wrap(f.ledger, (tx) => ({
            ...tx,
            read: (stream, after, options) => {
              const page = tx.read(stream, after, options);
              if (stream !== "processes/" + name) return page;
              return {
                ...page,
                entries: page.entries.map((row) => {
                  const body = Schema.decodeUnknownSync(Schema.JsonObject)(row.body);
                  return body.room === undefined
                    ? row
                    : { ...row, body: { ...body, room: "vault", version: secret } };
                }),
              };
            },
          })),
        );
      const replies: unknown[] = [];
      for (const step of [builder, checks, deliver])
        for (const secret of [version(8), version(9)]) {
          // Whether anybody can say who pays is a hidden fact too.
          book.set(secret === version(8) ? { payer: "ada", amount: 20 } : undefined);
          const blind = yield* hidden(step.name, secret);
          const shown = yield* blind.question(line);
          replies.push(shown);
          replies.push(questionOf(yield* blind.answer(line, shown.id)));
          // Taken away between the frame and Enter.
          replies.push(questionOf(yield* blind.answer(line, open.id)));
        }
      for (const cost of [
        { payer: "ada", amount: 20, room: "vault" },
        { payer: "noor", amount: null, room: "vault" },
      ]) {
        book.set(cost);
        replies.push(yield* f.noor.question(line));
      }
      expect(replies[0]).toMatchObject({ line: "@t7 repair", details: [only] });
      for (const reply of replies) expect(JSON.stringify(reply)).toBe(JSON.stringify(replies[0]));
      yield* f.quiet;
      expect(f.calls).toEqual([]);
      expect(yield* f.rows).toEqual([]);
    }).pipe(Effect.scoped),
  { ...depth, timeout: 60_000 },
);

it.effect.prop(
  "Q6 two questions for one line are never answered without a choice, and exec prints the line that chooses",
  draws,
  (draw) =>
    Effect.gen(function* () {
      const f = yield* answers(draw);
      const { ada, to } = f;
      yield* f.report(to, 1, "failed", "c4");
      const cli = Command.runWith(ada.client.command, { version: "0.0.0", renderErrors: false });
      const run = Effect.fnUntraced(function* (line: string) {
        const before = (yield* TestConsole.logLines).length;
        const result = yield* Effect.result(
          ada
            .run(cli(["fabsh", "exec", "--room", "/public", line]))
            .pipe(Effect.provide(NodeServices.layer)),
        );
        const text = (yield* TestConsole.logLines).slice(before).map(String).join("\n");
        return { ok: result._tag === "Success", lines: text.split("\n") };
      });
      const shown = yield* ada.question(fix);
      const one = yield* run(fix);
      expect(one).toEqual({ ok: false, lines: [...shown.details, `${fix} --answer ${shown.id}`] });
      yield* f.report(to, 1, "failed", "c5");
      expect(yield* ada.ask(fix)).toMatchObject({
        _tag: "refused",
        fault: { explanation: "2 questions take @t7 fix. Press Tab to choose one." },
      });
      const two = yield* run(fix);
      const choices = two.lines.filter((line) => line.startsWith(fix));
      expect(choices).toHaveLength(2);
      expect(two.ok).toBe(false);
      yield* f.quiet;
      expect(f.calls).toEqual([]);
      const second = choices[1]!;
      expect((yield* run(second)).ok).toBe(true);
      yield* f.quiet;
      expect(f.calls).toEqual(["rename the flag"]);
      expect((yield* f.latest(to)).questions).toMatchObject([
        { trigger: { event: { data: { commit: "c4" } } } },
      ]);
      expect((yield* run(second)).ok).toBe(false);
      yield* f.quiet;
      expect(f.calls).toEqual(["rename the flag"]);
    }).pipe(Effect.scoped),
  depth,
);

it.effect.prop(
  "Q6 an ended job and one between two lives save no answer, and each says so",
  draws,
  (draw) =>
    Effect.gen(function* () {
      const f = yield* answers(draw);
      const { ada, noor, to } = f;
      yield* f.report(to, 1, "failed", "c4");
      const shown = yield* ada.question(fix);
      yield* f.report(to, 1, "failed", "c5");
      const land = { _tag: "ready", data: { commit: "land" } };
      yield* noor.submit(yield* f.child(to, 2), "land", land);
      yield* f.settle(f.released(to), Boolean, "the end");
      for (const id of [shown.id, shown.id])
        expect(yield* ada.answer(fix, id)).toMatchObject({
          _tag: "refused",
          fault: { explanation: "@t7 ended. Your notes weren't sent." },
        });
      const g = yield* answers(draw);
      yield* g.report(g.to, 1, "failed", "c4");
      const asked = yield* g.ada.question(fix);
      yield* g.crash(g.to);
      expect(yield* g.ada.answer(fix, asked.id)).toMatchObject({
        _tag: "refused",
        fault: { explanation: "@t7 is restarting. Nothing was sent." },
      });
      // Its question may wait again, so a prompt keeps it. One that ended is over.
      expect(yield* g.ada.look(fix, asked.id)).toEqual({
        _tag: "away",
        why: "@t7 is restarting. Nothing was sent.",
      });
      expect(yield* ada.look(fix, shown.id)).toEqual({
        _tag: "over",
        why: "@t7 ended. Your notes weren't sent.",
      });
      for (const h of [f, g]) {
        expect(h.calls).toEqual([]);
        expect(yield* h.rows).toEqual([]);
      }
    }).pipe(Effect.scoped),
  depth,
);

for (const end of ["replaced", "stop", "kill", "over"])
  it.effect.prop(
    `Q6 an answer or a look that reaches a job which ended on the way says so, and an ordinary line is no answer: ${end}`,
    draws,
    (draw) =>
      Effect.gen(function* () {
        const f = yield* answers(draw);
        const { ada, noor, to } = f;
        yield* f.report(to, 1, "failed", "c4");
        const { id } = yield* ada.question(fix);
        const input = { _tag: "fix", data: { notes: "rename the flag" } };
        const says = Effect.fnUntraced(function* (job: typeof to) {
          const ended = { _tag: "refused", why: { _tag: "ended", who: "@t7" } };
          for (const asked of [{ question: id }, { look: true }])
            expect((yield* ada.arrives(job, input, asked)).verdict).toMatchObject(ended);
          expect((yield* ada.arrives(job, input, {})).verdict).toBeUndefined();
        });
        // Another job has the name now.
        const other = Process.Id.make("00000000-0000-4000-8000-000000000000");
        if (end === "replaced") return yield* says({ ...to, id: other });
        if (end === "over") {
          // Its name is about to be given back.
          const body = { _tag: "closing", process: to.name, id: to.id };
          const entry = { type: "closing", body };
          yield* f.runner.append(ProcessLedger.streamOf(to.name), EntryId.make("over"), entry);
          return yield* says(to);
        }
        // It still has something to take, so its end is saved and has not happened.
        yield* f.between(
          to,
          noor.submit(to, "again", {
            _tag: "report",
            data: { event: "failed", commit: "c5", notes: "" },
          }),
          Effect.gen(function* () {
            expect((yield* ada.exec(end + " @t7 --yes"))._tag).toBe("ending");
            yield* says(to);
          }),
        );
      }).pipe(Effect.scoped),
    depth,
  );

for (const kind of ["a step", "a script"])
  it.effect.prop(
    `Q5 ${kind} that ended is left out of the question, and the answer still goes to the one that waits`,
    draws,
    (draw) =>
      Effect.gen(function* () {
        const nested = kind === "a script";
        const land = asks
          .replace(
            "use build, verify, deliver",
            "use build, verify, deliver" + (nested ? ", shelf" : ""),
          )
          .replace(
            "@builder: pushed -> @deliver.ready",
            "@builder: pushed -> @deliver.ready\n@builder: pushed -> @book.fix { notes: commit }\n@book: pushed -> also\n@book: ended -> gone",
          )
          .replace(
            "deliver as deliver",
            `deliver as deliver\n${nested ? "shelf" : "build"} as book`,
          );
        const shelf = `from . use build
inputs fix page.fix
build as page
@page: pushed -> pushed`;
        const f = yield* answers(draw, { files: nested ? { land, shelf } : { land } });
        const { ada, noor, to } = f;
        yield* f.report(to, 1, "failed", "c4");
        const before = yield* ada.question(fix);
        const does = (nested ? "page" : "book") + " may push a commit.";
        expect(before.details).toContain(does);
        const book = yield* f.child(to, 3);
        const how = draw.order ? "end" : "crash";
        yield* ada.submit(nested ? yield* f.child(book, 0) : book, how, { _tag: how, data: {} });
        yield* f.settle(f.released(book), Boolean, "the end of the book");
        yield* f.quiet;
        const after = yield* noor.question(fix);
        expect(after.details.slice(3)).toEqual(before.details.slice(3).filter((d) => d !== does));
        // The person read more than it can do now, so they are asked once more.
        expect(yield* ada.answer(fix, before.id)).toMatchObject({
          _tag: "confirmationRequired",
          question: { id: after.id },
        });
        expect((yield* ada.answer(fix, after.id))._tag).toBe("accepted");
        yield* f.quiet;
        expect(f.calls).toEqual(["rename the flag"]);
        expect((yield* f.latest(to)).questions).toEqual([]);
      }).pipe(Effect.scoped),
    { ...depth, timeout: 60_000 },
  );

it.effect.prop(
  "Q6 an answer to a step whose end is saved, before its script has heard of it, says that the step ended and sends nothing",
  draws,
  (draw) =>
    Effect.gen(function* () {
      const f = yield* answers(draw);
      const { ada, to } = f;
      yield* f.report(to, 1, "failed", "c4");
      const { id } = yield* ada.question(fix);
      const builder = yield* f.child(to, 0);
      const body = { _tag: "closing", process: builder.name, id: builder.id };
      const entry = { type: "closing", body };
      yield* f.runner.append(ProcessLedger.streamOf(builder.name), EntryId.make("over"), entry);
      expect((yield* f.latest(to)).questions).toHaveLength(1);
      expect(yield* ada.answer(fix, id)).toMatchObject({
        _tag: "refused",
        fault: { explanation: "builder ended. Your notes weren't sent." },
      });
      expect(f.verdicts.at(-1)).toMatchObject({ why: { _tag: "ended", who: "builder" } });
      yield* f.quiet;
      expect(f.calls).toEqual([]);
      expect(yield* f.rows).toEqual([]);
    }).pipe(Effect.scoped),
  depth,
);

it.effect.prop(
  "Q2 an answer that cannot be saved sends nothing, and a row that this decision did not write is no answer",
  draws,
  (draw) =>
    Effect.gen(function* () {
      const f = yield* answers(draw);
      const { ada, to } = f;
      const stream = "os/question-answers";
      yield* f.report(to, 1, "failed", "c4");
      const { id } = yield* ada.question(fix);
      const full = yield* f.as(
        [f.host],
        wrap(f.ledger, (tx) => ({
          ...tx,
          append: (at, ...rest) =>
            at === stream
              ? Result.fail(new TooBig({ bytes: 2, limit: 1 }))
              : tx.append(at, ...rest),
        })),
      );
      expect(yield* full.answer(fix, id)).toEqual({ _tag: "pending" });
      yield* f.quiet;
      expect(yield* f.inbox(to)).toEqual([]);
      expect(yield* ada.question(fix)).toMatchObject({ id });
      expect((yield* f.noor.answer(fix, id))._tag).toBe("accepted");
      yield* f.quiet;
      const says = {
        fault: { explanation: f.member + " answered @t7 fix for c4. Your notes weren't sent." },
      };
      expect(yield* ada.answer(fix, id)).toMatchObject(says);
      for (const changed of [
        { type: "other" },
        { metadata: { writer: { _tag: "person" } } },
        { body: { question: "another" } },
      ]) {
        const other = yield* f.as(
          [f.host],
          wrap(f.ledger, (tx) => ({
            ...tx,
            get: (at, key) =>
              Option.map(tx.get(at, key), (row) => {
                if (at !== stream) return row;
                const body = Schema.decodeUnknownSync(Schema.JsonObject)(row.body);
                return {
                  ...row,
                  ...changed,
                  body: { ...body, ...changed.body },
                  metadata: { ...row.metadata, ...changed.metadata },
                };
              }),
          })),
        );
        expect(yield* other.answer(fix, id)).toEqual({ _tag: "pending" });
      }
      expect(f.calls).toEqual(["rename the flag"]);
    }).pipe(Effect.scoped),
  depth,
);

it.effect.prop(
  "Q5 a job that the project's own start file started has no person to name",
  draws,
  (draw) =>
    Effect.gen(function* () {
      const f = yield* answers(draw);
      yield* f.report(f.to, 1, "failed", "c4");
      const { details } = yield* f.noor.question(fix);
      expect(details[0]).toBe(`Answer @t7 fix · c4 · started by ${f.owner}`);
      const stream = ProcessLedger.streamOf(f.to.name);
      const own = yield* f.as(
        [f.guest],
        wrap(f.ledger, (tx) => ({
          ...tx,
          read: (at, after, options) => {
            const page = tx.read(at, after, options);
            if (at !== stream) return page;
            const entries = page.entries.map((row) => {
              const { parent, ...body } = Schema.decodeUnknownSync(Schema.JsonObject)(row.body);
              if (!parent) return row;
              const identity = { _tag: "project", project: f.project, program: "root" };
              return {
                ...row,
                body:
                  row.type === "starting"
                    ? { ...body, role: "root", request: JSON.stringify(["app", "t7"]) }
                    : body,
                metadata: { ...row.metadata, identity },
              };
            });
            return { ...page, entries };
          },
        })),
      );
      const { verdict } = yield* own.arrives(f.to, { _tag: "fix", data: { notes: "" } }, {});
      expect(verdict).toMatchObject({
        question: {
          details: ["Answer @t7 fix · c4 · started by the start file", ...details.slice(1)],
        },
      });
    }).pipe(Effect.scoped),
  depth,
);

it.effect.prop(
  "Q2 a step that runs another version asks again, though every line reads the same",
  draws,
  (draw) =>
    Effect.gen(function* () {
      const known = new Map([
        [version(20), version(2)],
        [version(30), version(3)],
      ]);
      const f = yield* answers(draw, { known });
      yield* f.report(f.to, 1, "failed", "c4");
      const before = yield* f.ada.question(fix);
      for (const [slot, next] of [
        [0, version(20)],
        [2, version(30)],
      ] as const) {
        const { name } = yield* f.child(f.to, slot);
        const later = yield* f.as(
          [f.host],
          wrap(f.ledger, (tx) => ({
            ...tx,
            read: (stream, after, options) => {
              const page = tx.read(stream, after, options);
              if (stream !== "processes/" + name) return page;
              const entries = page.entries.map((row) => {
                const body = Schema.decodeUnknownSync(Schema.JsonObject)(row.body);
                return body.version === undefined
                  ? row
                  : { ...row, body: { ...body, version: next } };
              });
              return { ...page, entries };
            },
          })),
        );
        const reply = questionOf(yield* later.answer(fix, before.id));
        expect(reply?.details).toEqual(before.details);
        expect(reply?.id).not.toBe(before.id);
      }
      expect(yield* f.rows).toEqual([]);
      expect((yield* f.ada.answer(fix, before.id))._tag).toBe("accepted");
    }).pipe(Effect.scoped),
  depth,
);

it.effect.prop(
  "Q6 an answer that goes on to a script whose own lines cannot be read here yet is shown, and is blocked",
  draws,
  (draw) =>
    Effect.gen(function* () {
      const f = yield* answers(draw, {
        files: { land: asks, outer: around(asks, "? -> @child.fix") },
        start: "outer",
      });
      yield* f.report(f.to, 1, "failed", "c4");
      const child = yield* f.child(f.to, 0);
      const line = '@t7 repair --notes "rename the flag"';
      const ready = yield* f.noor.question(line);
      // The script is there, and nothing of what it saved is.
      const without = ({ name, id }: typeof child) =>
        f.as(
          [f.guest],
          wrap(f.ledger, (tx) => ({
            ...tx,
            read: (stream, after, options) => {
              const page = tx.read(stream, after, options);
              return stream === "journal/" + name + "#" + id ? { ...page, entries: [] } : page;
            },
          })),
        );
      const early = yield* without(child);
      const shown = yield* early.question(line);
      expect(shown.details.slice(3)).toEqual([
        "child does not say what fix does. This cannot be answered yet.",
      ]);
      for (const question of [shown.id, ready.id])
        expect((yield* early.answer(line, question))._tag).toBe("confirmationRequired");
      // The same for the job itself: it did not end, so its person can try again.
      const input = { _tag: "repair", data: { notes: "" } };
      const first = yield* (yield* without(f.to)).arrives(f.to, input, { question: ready.id });
      expect(first.verdict).toMatchObject({ why: { _tag: "restarting", job: "t7" } });
      yield* f.quiet;
      expect(f.calls).toEqual([]);
      expect((yield* f.noor.answer(line, ready.id))._tag).toBe("accepted");
    }).pipe(Effect.scoped),
  depth,
);

it.effect.prop(
  "Q10 a service that a step borrows from a room its person cannot read blocks the answer",
  draws,
  Effect.fnUntraced(function* (draw) {
    const hidden = ["You can't answer this. It can do something you may not see."];
    const line = "@builder: pushed -> @deliver.ready";
    const more = line + "\n@builder: pushed -> @watch.go";
    // In the last one no answer starts the step that borrows it. The job still takes nothing from a person who may not use the service.
    for (const [service, lines, blocked] of [
      ["public", more, false],
      ["vault", more, true],
      ["vault", line, true],
    ] as const) {
      const f = yield* answers(draw, {
        files: { land: borrows(asks).replace(line, lines) },
        service,
      });
      yield* f.report(f.to, 1, "failed", "c4");
      const shown = yield* f.noor.question(fix);
      if (blocked) expect(shown.details).toEqual(hidden);
      else expect(shown.details).toContain("builder may push a commit.");
      expect((yield* f.noor.answer(fix, shown.id))._tag).toBe(
        blocked ? "confirmationRequired" : "accepted",
      );
      expect((yield* f.ada.ask(fix))._tag).toBe(blocked ? "confirmationRequired" : "accepted");
    }
    // The script on the way there can be the one that borrows it.
    const f = yield* answers(draw, {
      files: {
        land: asks,
        outer: around(asks)
          .replace("use land, verify", "use land, verify, watch")
          .replace("verify as checks", "verify as checks\nwatch as watch"),
      },
      start: "outer",
      service: "vault",
    });
    yield* f.report(yield* f.child(f.to, 0), 1, "failed", "c4");
    expect((yield* f.noor.question(fix.replace("fix", "repair"))).details).toEqual(hidden);
  }, Effect.scoped),
  depth,
);

/** Where a service is borrowed: by a step that the answer starts, by one that it does not, or in the script around the question. */
const lends = (place: number) => {
  const line = "@builder: pushed -> @deliver.ready";
  const more = line + "\n@builder: pushed -> @watch.go";
  const outer = around(asks)
    .replace("use land, verify", "use land, verify, watch")
    .replace("verify as checks", "verify as checks\nwatch as watch");
  const files: Record<string, string> =
    place === 2
      ? { land: asks, outer }
      : { land: place ? borrows(asks) : borrows(asks).replace(line, more) };
  const text = place === 2 ? fix.replace("fix", "repair") : fix;
  return { files, text, start: place === 2 ? "outer" : "land" };
};

it.effect.prop(
  "Q10 a person who may read a borrowed service and not use it is told so before Enter, and nobody says that they may answer",
  { ...draws, place: between(0, 2) },
  (draw) =>
    Effect.gen(function* () {
      const { text, ...options } = lends(draw.place);
      const f = yield* answers(draw, { ...options, service: "vault" });
      const { ada, noor } = f;
      yield* f.report(draw.place === 2 ? yield* f.child(f.to, 0) : f.to, 1, "failed", "c4");
      const unseen = "You can't answer this. It can do something you may not see.";
      const unusable = "You can't answer this. It needs something you may not use.";
      const alone = yield* ada.question(text);
      expect(alone.details).toContain("Only you may answer.");
      const away = yield* noor.question(text);
      expect(away.details).toEqual([unseen]);
      yield* f.grant("vault", "reader");
      const { id, details } = yield* noor.question(text);
      expect((f.verdicts.at(-1) as { blocked: unknown }).blocked).toEqual({ _tag: "noUse" });
      expect(details.at(-1)).toBe(unusable);
      expect(details.filter((text) => text.includes("may answer"))).toEqual([]);
      for (const question of [away.id, id, alone.id])
        expect((yield* noor.answer(text, question))._tag).toBe("confirmationRequired");
      expect((yield* ada.question(text)).details).toEqual(alone.details);
      expect(yield* f.rows).toEqual([]);
      // With use as well, both may.
      yield* f.grant("vault", "user");
      expect((yield* noor.question(text)).details).toContain(`You or ${f.owner} may answer.`);
      const both = yield* ada.question(text);
      expect(both.details).toContain(`You or ${f.member} may answer.`);
      expect(yield* ada.answer(text, alone.id)).toMatchObject({ _tag: "accepted" });
    }).pipe(Effect.scoped),
  depth,
);

/** What a person needs for an answer that goes through a borrowed service: the folder on the way, the job's own room, and the service's. */
const needs = [
  ["person", "reader"],
  ["home", "reader"],
  ["home", "user"],
  ["vault", "reader"],
  ["vault", "user"],
] as const;
it.effect.prop(
  "Q10 no answer that is accepted is dropped afterwards: whatever its person may read or use, its step gets it once",
  {
    ...draws,
    place: between(0, 2),
    ended: Arbitrary.schema(Schema.Boolean),
    /** What she may do in the end, one bit for each of the above. */
    rights: between(0, 2 ** needs.length - 1),
  },
  (draw) =>
    Effect.gen(function* () {
      const { text, files, start } = lends(draw.place);
      const land = files["land"]!.replace(
        "use build, verify, deliver",
        "use build, verify, deliver, shelf",
      )
        .replace("deliver as deliver", "deliver as deliver\nshelf as book")
        .replace(
          "@builder: pushed -> @deliver.ready",
          "@builder: pushed -> @deliver.ready\n@builder: pushed -> @book.fix { notes: commit }\n@book: pushed -> also\n@book: ended -> gone",
        );
      const shelf = `from . use build
inputs fix page.fix
build as page
@page: pushed -> pushed`;
      const outer = files["outer"]?.replace(
        "@child: done -> done!",
        "@child: also -> also\n@child: gone -> gone\n@child: done -> done!",
      );
      const f = yield* answers(draw, {
        files: { land, shelf, ...(outer && { outer }) },
        start,
        service: "vault",
        home: "own",
      });
      const { ada, noor, to } = f;
      const owner = draw.place === 2 ? yield* f.child(to, 0) : to;
      yield* f.report(owner, 1, "failed", "c4", "", ada);
      if (draw.ended) {
        const book = yield* f.child(owner, 3);
        yield* ada.submit(yield* f.child(book, 0), "end", { _tag: "end", data: {} });
        yield* f.settle(f.released(book), Boolean, "the end of the book");
        yield* f.quiet;
      }
      const hers = text.replace("rename the flag", "hers");
      const { id } = yield* ada.question(text);
      const before = new Set<(typeof needs)[number]>();
      /** Give her these rights and no other. She tries what ada read, and then what she reads herself. */
      const tries = Effect.fnUntraced(function* (rights: readonly (typeof needs)[number][]) {
        for (const need of needs) {
          const now = rights.includes(need);
          if (now === before.has(need)) continue;
          yield* f.grant(need[0], need[1], f.them, now ? "Write" : "Delete");
          if (now) before.add(need);
          else before.delete(need);
        }
        const may = rights.length === needs.length;
        const has = JSON.stringify(rights);
        // What ada reads of her is as true.
        const who = may ? `You or ${f.member} may answer.` : "Only you may answer.";
        expect((yield* ada.question(text)).details, has).toContain(who);
        const own = yield* Effect.exit(noor.question(hers));
        let accepted = 0;
        for (const question of [id, ...(own._tag === "Success" ? [own.value.id] : [])]) {
          const reply = yield* Effect.exit(noor.answer(hers, question));
          if (reply._tag !== "Success" || reply.value._tag !== "accepted") continue;
          accepted++;
          break;
        }
        if (accepted) yield* f.quiet;
        expect(f.calls, has).toEqual(accepted ? ["hers"] : []);
        expect((yield* f.latest(owner)).questions, has).toHaveLength(accepted ? 0 : 1);
        expect(accepted, has).toBe(Number(may));
        return may;
      });
      for (const lacks of needs) yield* tries(needs.filter((need) => need !== lacks));
      if (yield* tries(needs.filter((_, i) => (draw.rights >> i) & 1))) return;
      expect((yield* ada.answer(text, id))._tag).toBe("accepted");
      yield* f.quiet;
      expect(f.calls).toEqual(["rename the flag"]);
    }).pipe(Effect.scoped),
  { ...depth, timeout: 60_000 },
);

const Hex = (length: number) =>
  Schema.String.check(Schema.isPattern(new RegExp(`^[0-9a-f]{${length}}$`, "u")));
const Other = Schema.Union([
  Schema.Literals(["42", "fade", "1.5", "yes", "."]),
  Schema.TemplateLiteral([Hex(32), ".", Hex(15)]),
  Schema.TemplateLiteral([Hex(31), ".", Hex(16)]),
  Schema.TemplateLiteral([Hex(32), ".", Hex(17)]),
  Hex(32),
]);
it.effect.prop(
  "Q6 exec leaves a program its own answer, unless it has the form of a question's id",
  { ...draws, value: Arbitrary.schema(Other) },
  (draw) =>
    Effect.gen(function* () {
      const got: string[] = [];
      const poll = Program.make("poll", {
        ...blank,
        inputs: { vote: Schema.Struct({ answer: Schema.String }).annotate({ actions: [] }) },
        events: {},
      });
      const implementation = Program.implement(poll, {
        inputs: { vote: ({ answer }) => Effect.sync(() => void got.push(answer)) },
      });
      const f = yield* answers(draw, {
        extra: [native("poll", { declaration: poll, implementation }, version(11))],
        files: {
          land: asks
            .replace("use build, verify, deliver", "use build, verify, deliver, poll")
            .replace("       end builder.end", "       vote poll.vote")
            .replace("deliver as deliver", "deliver as deliver\npoll as poll"),
        },
      });
      for (const value of ["42", draw.value])
        expect(yield* f.ada.exec("@t7 vote --answer " + value)).toMatchObject({ _tag: "accepted" });
      yield* f.quiet;
      expect(got).toEqual(["42", draw.value]);
    }).pipe(Effect.scoped),
  depth,
);

/** A step that says the same event for two heads in one turn, and two inputs that do the same thing. */
const twins = (() => {
  const head = Schema.Struct({ head: Schema.String });
  const tell = Schema.Struct({ commit: Schema.String }).annotate({
    actions: ["note"],
    description: "Tell the pull request.",
  });
  const declaration = Program.make("twins", {
    ...blank,
    inputs: { say: head.annotate({ actions: [] }), one: tell, two: tell },
    events: { failed: head },
  });
  const implementation = Program.implement(declaration, {
    inputs: {
      say: Effect.fnUntraced(function* ({ head }) {
        yield* Program.emit(declaration, "failed", { head: head + "1" });
        yield* Program.emit(declaration, "failed", { head: head + "2" });
      }),
      one: () => Effect.void,
      two: () => Effect.void,
    },
  });
  return native("twins", { declaration, implementation }, version(8));
})();

it.effect.prop(
  "Q2 each event of one turn and each line it reaches asks a question of its own, about its own head, and says once what two inputs do alike",
  draws,
  (draw) =>
    Effect.gen(function* () {
      const land =
        asks
          .replace("use build, verify, deliver", "use build, verify, deliver, twins")
          .replace("inputs fix builder.fix", "inputs fix builder.fix\n       tell twins.one")
          .replace("deliver as deliver", "deliver as deliver\ntwins as twins")
          .replace(
            "@checks: changes -> changed",
            "@checks: changes -> @builder.fix { notes: notes }",
          ) +
        "\n@twins: failed -> ? -> @builder.fix\n@twins: failed -> ? -> @twins.one" +
        "\n@builder: pushed -> @twins.one\n@builder: pushed -> @twins.two";
      const f = yield* answers(draw, { files: { land }, extra: [twins] });
      const { ada, noor, to } = f;
      const step = yield* f.child(to, 3);
      yield* ada.submit(step, "say", { _tag: "say", data: { head: "h" } });
      const both = yield* f.settle(
        ada.ask(fix),
        (reply) => reply._tag === "refused",
        "the two questions",
      );
      const { questions } = both as Several;
      const about = (n: number) => questions[n]!.details[0];
      expect(questions).toHaveLength(2);
      expect(new Set(questions.map(({ id }) => id.split(".")[0])).size).toBe(2);
      expect([about(0), about(1)]).toEqual(
        ["h1", "h2"].map((head) => `Answer @t7 fix · ${head} · started by ${f.owner}`),
      );
      expect(questions[0]!.details.slice(3)).toEqual([
        "builder may push a commit.",
        "deliver may queue this commit for merge.",
        "twins may tell the pull request.",
      ]);
      yield* f.report(to, 1, "changes", "c4", "late", noor);
      yield* f.quiet;
      const more = (yield* ada.ask(fix)) as Several;
      const waits = "1 held message stays: another question about @t7 fix is still open.";
      for (const { details } of more.questions) expect(details.at(-1)).toBe(waits);
      const [first, second] = draw.order ? [0, 1] : [1, 0];
      const { id } = more.questions[first]!;
      expect((yield* ada.answer(fix, id))._tag).toBe("accepted");
      expect(yield* noor.answer(fix, id)).toMatchObject({
        fault: {
          explanation: `${f.owner} answered @t7 fix for h${first + 1}. Your notes weren't sent.`,
        },
      });
      yield* f.quiet;
      const last = yield* ada.question(fix);
      expect(last.details[0]).toBe(about(second));
      // The same event also asked for the other input, and nobody answered that.
      const other = (yield* ada.ask("@t7 tell --commit c4")) as Several;
      expect(other.questions.map(({ id }) => id.split(".")[0])).toHaveLength(2);
      expect(last.details.at(-1)).toBe("Then builder also gets 1 held message: checks changes.");
    }).pipe(Effect.scoped),
  depth,
);
type Several = {
  readonly questions: readonly { readonly id: string; readonly details: readonly string[] }[];
};
