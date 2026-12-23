import { expect, it } from "@effect/vitest";
import { Process, Program } from "@kalfa/program";
import { Effect, Result, Schema } from "effect";

import { Script, Tree } from "./index.ts";
import { install, native, root, script, version } from "./Pack.test-support.ts";
import { saves, send, setup } from "./ScriptOrder.test-support.ts";
import { draws, depth } from "./Tree.test-support.ts";

const declaration = Program.make("edit", {
  args: {},
  inputs: { apply: Schema.Struct({ notes: Schema.String }).annotate({ actions: [] }) },
  events: { pushed: Schema.Struct({ commit: Schema.String }) },
  outputs: {},
  startup: { actions: [] },
  needs: [],
});
const sink = Program.make("record", {
  args: {},
  inputs: declaration.inputs,
  events: {},
  outputs: {},
  startup: { actions: [] },
  needs: [],
});
const pair = (log: string[]) => {
  const setup = {
    inputs: { apply: () => Effect.void },
    init: () =>
      Effect.sync(() => {
        log.push("init");
      }),
  };
  return [
    native("edit", { declaration, implementation: Program.implement(declaration, setup) }),
    native(
      "record",
      { declaration: sink, implementation: Program.implement(sink, setup) },
      version(2),
    ),
  ];
};
it.effect.prop(
  "F1 prepare walks the selected fix before any sibling starts",
  draws,
  (draw) =>
    Effect.gen(function* () {
      const log: string[] = [];
      const nested = `from . use edit, record
inputs change editor.apply
       store recorder.apply
edit as editor
record as recorder
@editor: pushed -> pushed`;
      const outer = `from . use inner, record
inputs fix child.change
record as first
inner as child
@child: pushed -> pushed`;
      const { pack, tree } = yield* install(draw, [
        ...pair(log),
        script("inner", nested),
        script("good", outer),
        script("bad", outer.replace("child.change", "child.store")),
      ]);
      const prepare = (name: string) =>
        Script.prepare(pack, root, name).pipe(Effect.provideService(Tree, tree));
      yield* prepare("good");
      const fault = yield* Effect.flip(prepare("bad"));
      expect(fault).toMatchObject({ code: "fix", range: { source: { path: root + "/bad" } } });
      if ("related" in fault)
        expect(fault.related.map((r) => r.source?.path)).toContain(root + "/inner");
      expect(log).toEqual([]);
    }).pipe(Effect.scoped),
  depth,
);

it.effect.prop(
  "F5 launch joins sibling routes by borrowed id before initialization",
  draws,
  (draw) =>
    Effect.gen(function* () {
      const log: string[] = [];
      const roles = ["a", "b", "c", "d"].map((n) => n + draw.id);
      const [a, b, c, d] = roles;
      const connect = (from: string, to: string) => `use @${from}
use @${to}
@${from}: pushed -> @${to}.apply { notes: commit }`;
      const { pack, tree } = yield* install(draw, [
        ...pair(log),
        script("left", connect(a!, b!)),
        script("right", connect(c!, d!)),
        script("job", "from . use record, left, right\nrecord as first\nleft\nright"),
      ]);
      const room = "public";
      const actors = new Map(
        roles.map((role) => [
          role,
          { declaration, room, registration: root + "/edit", version: version(1) },
        ]),
      );
      const plan = yield* Script.prepare(pack, root, "job", actors).pipe(
        Effect.provideService(Tree, tree),
      );
      const bind = (end: number) =>
        plan.spec(
          Process.Name.make("job"),
          room,
          {},
          roles.map((role, i) => {
            const id = [1, 2, 2, end][i]!;
            return {
              role,
              room,
              name: Process.Name.make("worker" + id),
              computer: Process.Place.make("local"),
              id: Process.Id.make("00000000-0000-4000-8000-" + String(id).padStart(12, "0")),
            };
          }),
        );
      const code = (end: number) => {
        const answer = bind(end);
        return Result.isFailure(answer) ? answer.failure.code : "opens";
      };
      // Separate processes make no loop. What stops this start is the arrow in a called script, which the runner cannot deliver.
      expect(code(3)).toBe("unsupported");
      expect(code(1)).toBe("cycle");
      expect(log).toEqual([]);
    }).pipe(Effect.scoped),
  depth,
);

it.effect.prop(
  "F7 questions, sends and counts share the exact occurrence across recovery",
  draws,
  (draw) =>
    Effect.gen(function* () {
      const count = (draw.id % 3) + 1;
      const f = yield* setup(
        draw,
        [`${send} max ${count} per @right: fresh then -> ? -> @sink.check`],
        undefined,
        false,
      );
      const value = "c" + draw.word;
      const burst = yield* f.publish(0, "burst", value, count + 2);
      f.controls.hold = draw.order ? "before" : "after";
      yield* f.submit("first");
      yield* f.paused;
      f.controls.hold = "";
      yield* f.reopen;
      yield* f.submit("first");
      yield* f.submit("idle");
      const rows = saves(yield* f.ready("idle"));
      const choices = rows.flatMap((r) => (r.state.choice ? [r.state.choice] : []));
      expect(choices).toHaveLength(count + 2);
      const source = f.children[0]!.id;
      for (const [index, c] of choices.entries()) {
        const remaining = Math.max(0, count - index);
        expect(c.trigger).toMatchObject({
          source,
          index,
          turn: "burst",
          position: burst.position,
          revision: burst.revision,
          event: { name: "passed", data: { head: value } },
        });
        expect(c.branches).toEqual([
          {
            line: 0,
            branch: remaining ? "take" : "otherwise",
            reason: remaining ? "remaining" : "exhausted",
            before: remaining,
            after: Math.max(0, remaining - 1),
          },
        ]);
        expect(c.sends).toHaveLength(remaining ? 1 : 0);
      }
      const questions = choices.slice(count).map((c) => ({
        owner: f.to.id,
        trigger: c.trigger,
        line: 0,
        branch: "otherwise",
        slot: 2,
        input: "check",
        recipient: f.children[2]!.id,
        publicInputs: ["timeout"],
      }));
      expect(rows.at(-1)?.state.questions).toEqual(questions);
      expect(yield* f.inbox(2)).toHaveLength(count);
      yield* f.submit("ordinary", { _tag: "timeout", data: { commit: value } });
      yield* f.publish(0, "other", value, 1, "reset");
      yield* f.publish(1, "wrongEvent", value);
      yield* f.submit("again");
      yield* f.submit("stable");
      expect(saves(yield* f.ready("stable")).at(-1)?.state).toMatchObject({
        questions,
        counts: [{ line: 0, remaining: 0 }],
        held: [{ message: { _tag: "check" }, metadata: { origin: { words: "right passed" } } }],
      });
      // The question takes only its saved answer, so the typed line is set aside.
      expect(yield* f.inbox(2)).toHaveLength(count);
      for (let i = 0; i < 2; i++) yield* f.publish(1, "refill", value, 1, "reset");
      yield* f.publish(0, "next", value);
      yield* f.submit("last");
      yield* f.submit("clear");
      const history = saves(yield* f.ready("clear"));
      expect(
        history
          .flatMap((s) => s.state.choice?.branches ?? [])
          .filter((b) => b.line === 0)
          .slice(count + 2),
      ).toEqual([
        { line: 0, branch: "refill", reason: "refill", before: 0, after: count },
        { line: 0, branch: "take", reason: "remaining", before: count, after: count - 1 },
      ]);
      expect(history.at(-1)?.state.questions).toEqual(questions);
      // The refilled line spent its cap as it always did. What it sent waits behind the question, and so does what the other line sent.
      const sent = new Set(history.flatMap((s) => s.state.choice?.sends.map((a) => a.local) ?? []));
      expect(history.at(-1)?.state.held?.map((action) => action.local)).toEqual(
        [...sent].slice(count),
      );
      expect(sent.size).toBe(count + 2);
      expect(yield* f.inbox(2)).toHaveLength(count);
      yield* f.publish(1, "finish", value, 1, "cancel");
      yield* f.submit("close");
      const last = saves(yield* f.ready("close")).at(-1)?.state;
      expect(last).toMatchObject({ questions: [] });
      expect(last).not.toHaveProperty("held");
      expect(yield* f.inbox(2)).toHaveLength(count);
    }).pipe(Effect.scoped),
  depth,
);

const preparePair = Effect.fnUntraced(function* (
  draw: { id: number; word: number; order: boolean },
  child: (target: string) => string,
  variants: string[],
) {
  const log: string[] = [];
  const parent = (name: string, suffix: string) => `from . use ${name}, edit, record
inputs fix child.start
       answer worker.apply
outputs done { commit }
record as first
${name} as child
edit as worker
@child: notice -> @child.finish { notes: commit }${suffix}
@child: reported -> done!
@child: early -> waiting
@child: finished -> stopped
@worker: pushed -> waiting`;
  const { pack, tree } = yield* install(draw, [
    ...pair(log),
    script("live", child("early")),
    script("dead", child("finished!")),
    ...variants.flatMap((suffix, i) => [
      script("good" + i, parent("live", suffix)),
      script("bad" + i, parent("dead", suffix)),
    ]),
  ]);
  const prepare = (name: string) =>
    Script.prepare(pack, root, name).pipe(Effect.provideService(Tree, tree));
  for (const [i, suffix] of variants.entries()) {
    const live = yield* prepare("good" + i);
    expect(Result.isSuccess(live.spec(Process.Name.make("job"), "public", {}, []))).toBe(true);
    const failure = yield* Effect.result(prepare("bad" + i));
    expect(Result.isFailure(failure)).toBe(true);
    if (Result.isFailure(failure)) {
      expect(failure.failure).toMatchObject({
        code: "fix",
        range: {
          source: { path: root + "/bad" + i },
          start: parent("dead", suffix).indexOf("child.start"),
        },
      });
      if ("related" in failure.failure)
        expect(failure.failure.related.map((r) => r.source?.path)).toContain(root + "/dead");
    }
    expect(log).toEqual([]);
  }
});
it.effect.prop(
  "F1 launch refuses a fix that needs a reply after a fatal refill",
  draws,
  (draw) => {
    const lines = [
      "@left: pushed -> early max 1 then -> notice",
      "@left: pushed -> early max 1 per @clock: pushed then -> finished!",
    ];
    const child = (target: string) => `from . use edit
inputs start left.apply
       finish right.apply
outputs finished {}
edit as left
edit as right
edit as clock
${(draw.order ? lines : lines.toReversed()).join("\n")}
@right: pushed -> reported
@clock: pushed -> ${target}`;
    const variants = ["", " max 1 then -> waiting", " max 1 then -> ? -> @worker.apply"];
    return preparePair(draw, child, variants).pipe(Effect.scoped);
  },
  depth,
);

it.effect.prop(
  "F1 launch follows the notice interval through a middle clock",
  draws,
  (draw) => {
    const cap = 3 + (draw.word % 2);
    const lines = [
      `@left: pushed -> early max ${cap} per @tick: pushed then -> notice`,
      "@left: pushed -> early max 1 per @clock: pushed then -> finished!",
    ];
    const child = (target: string) => `from . use edit
inputs start left.apply
       finish right.apply
outputs finished {}
edit as left
edit as right
edit as clock
edit as middle
edit as tick
${(draw.order ? lines : lines.toReversed()).join("\n")}
@clock: pushed -> early max 1 per @middle: pushed then -> finished!
@middle: pushed -> early max 1 per @tick: pushed then -> ${target}
@tick: pushed -> early
@right: pushed -> reported`;
    return preparePair(draw, child, [""]).pipe(Effect.scoped);
  },
  depth,
);
