import { expect, it } from "@effect/vitest";
import { Program } from "@kalfa/program";
import { Schema } from "effect";

import type { ScriptFile } from "./index.ts";
import { checkWithin } from "./internal/paths.ts";
import { allWork } from "./internal/work.ts";
import { refusal, success } from "./Line.test-support.ts";
import { inspectWithin } from "./Script.ts";

const blank = {
  args: {},
  inputs: { edit: Schema.Struct({ notes: Schema.String }).annotate({ actions: [] }) },
  events: { edited: Schema.Struct({ commit: Schema.String }) },
  outputs: {},
  startup: { actions: [] },
  needs: [],
};
const worker = Program.make("worker", blank);
const sink = Program.make("sink", { ...blank, events: {} });
type Choice = ScriptFile["programs"] extends ReadonlyMap<string, infer C> ? C : never;
const pick = (declaration: Program.Declaration): Choice => ({
  declaration,
  version: "v1",
  registration: "/sample/" + declaration.name,
  room: "sample",
});
const script = (name: string, body: string, choices: readonly Choice[]): ScriptFile => ({
  name,
  source: `from . use ${choices.map((c) => c.declaration.name).join(", ")}\n${body}`,
  handle: { path: "/sample/" + name, revision: "v1" },
  programs: new Map(choices.map((c) => [c.declaration.name, c])),
  actors: new Map(),
});
/** Inspect with all the work one check may do, and say how much it did. */
const inspect = (file: ScriptFile) => {
  const [work, all] = [allWork(), allWork()];
  const result = inspectWithin(file, work);
  const spent = all.left - work.left;
  if (!spent) throw new Error("This check counted no work");
  return { result, spent, proof: all.proof - work.proof };
};
const nested = (file: ScriptFile): Choice => {
  const { declaration, paths, uses } = success(inspect(file).result);
  return { ...pick(declaration), paths, uses };
};
const tooLarge = (file: ScriptFile) => ({
  code: "size",
  explanation: "This script is too large to check. Use fewer steps or fewer levels of scripts.",
  range: { start: 0, end: file.source.length, source: file.handle },
});
const all = allWork();
// No single step of work costs more than this.
const slack = 1_000_000;

type Shape = (child: string, input: string, event: string) => string;
/** Scripts that each call the one before, down to a native. The work each check took, and the first one refused. */
function levels(
  shape: Shape,
  count: number,
  leaf: Program.Declaration = worker,
  leafEvent = "edited",
) {
  const spent: number[] = [];
  const proofs: number[] = [];
  let child = pick(leaf);
  for (let level = 1; level <= count; level++) {
    const [input, event] = level === 1 ? ["edit", leafEvent] : ["i0", "x"];
    const file = script("n" + level, shape(child.declaration.name, input, event), [
      child,
      pick(sink),
    ]);
    const done = inspect(file);
    spent.push(done.spent);
    proofs.push(done.proof);
    if (done.result._tag === "Failure")
      return { spent, proofs, child, file, fault: done.result.failure };
    const { declaration, paths, uses, worstCase } = done.result.success;
    child = { ...pick(declaration), paths, uses };
    if (level === count) return { spent, proofs, child, file, worstCase };
  }
  throw new Error("No level was asked for");
}
const repeated: Shape = (child, input, event) => `inputs i0 p0.${input}
${child} as p0
sink as s
${Array.from({ length: 4 }, () => `@p0: ${event} -> x`).join("\n")}`;
const doubled: Shape = (child, input, event) => `inputs i0 p0.${input}
${child} as p0
${child} as p1
sink as s
@p0: ${event} -> x
@p0: ${event} -> @p1.${input} { notes: commit } max 2 then -> x
@p1: ${event} -> x`;

it("lines that pass on one event leave one case of it, however many levels repeat them", () => {
  const { spent } = levels(repeated, 12);
  expect(spent[0]).toBeGreaterThan(0);
  // One child a level: each level checks one script more than the last, over a graph that much longer.
  expect(spent[11]!).toBeLessThan(5 * spent[5]!);
  expect(spent[11]!).toBeLessThan(all.left / 50);
});

it("two children a level double the work, until a script is refused for its size", () => {
  const { spent, file, fault } = levels(doubled, 40);
  expect(fault).toMatchObject(tooLarge(file));
  for (const [i, n] of spent.entries()) {
    expect(n).toBeGreaterThan(i ? spent[i - 1]! : 0);
    expect(n).toBeLessThan(all.left + slack);
  }
  expect(spent.at(-1)).toBeGreaterThanOrEqual(all.left);
});

it("fields renamed at each level make cases that really differ, and those are counted too", () => {
  const names = ["a", "b", "c", "d", "e", "f", "g", "h", "i", "j"];
  const fields = Object.fromEntries(
    names.map((name) => [name, Schema.String.annotate({ title: name })]),
  );
  const many = Program.make("many", { ...blank, events: { told: Schema.Struct(fields) } });
  // A turn and a swap reach every order of ten names.
  const map = (from: readonly string[]) =>
    `{ ${names.map((name, i) => `${name}: ${from[i]}`).join(" ")} }`;
  const [first, second, ...rest] = names;
  const turn = map([second!, ...rest, first!]);
  const swap = map([second!, first!, ...rest]);
  const { spent, file, fault } = levels(
    (child, input, event) => `inputs i0 p0.${input}
${child} as p0
sink as s
@p0: ${event} -> x ${turn}
@p0: ${event} -> x ${swap}`,
    40,
    many,
    "told",
  );
  expect(fault).toMatchObject(tooLarge(file));
  for (const n of spent) expect(n).toBeLessThan(all.left + slack);
});

it.each([
  ["lines on one event", (n: number) => Array.from({ length: n }, () => "@w: edited -> x")],
  [
    "capped lines",
    (n: number) =>
      Array.from({ length: n }, () => "@w: edited -> @s.edit { notes: commit } max 2 then -> x"),
  ],
  ["events", (n: number) => Array.from({ length: n }, (_, i) => `@w: edited -> x${i}`)],
])("a wide script of many %s draws on the same work", (_, lines) => {
  const wide = (n: number) =>
    script("wide", `worker as w\nsink as s\n${lines(n).join("\n")}`, [pick(worker), pick(sink)]);
  const small = inspect(wide(50));
  success(small.result);
  expect(small.spent).toBeGreaterThan(50 * 50);
  const file = wide(20_000);
  const big = inspect(file);
  expect(refusal(big.result)).toMatchObject(tooLarge(file));
  expect(big.spent).toBeLessThan(all.left + slack);
});

it("many saved counts draw on the same work", () => {
  const { child } = levels(doubled, 4);
  const saved = { path: [0, 0, 0], line: 1, remaining: 1 };
  const check = (n: number) => {
    const work = allWork();
    const counts = Array.from({ length: n }, () => saved);
    return { result: checkWithin(child.paths!, { counts }, work), left: work.left };
  };
  const [one, thousand] = [check(1), check(1001)];
  success(one.result);
  success(thousand.result);
  expect(one.left - thousand.left).toBeGreaterThanOrEqual(3000);
  expect(refusal(check(4_000_000).result).code).toBe("size");
});

const looped = script(
  "looped",
  `inputs fix a.edit
       go b.edit
outputs done { commit }
worker as a
worker as b
sink as s
@a: edited -> @b.edit { notes: commit } max 3 then -> done!
@b: edited -> @a.edit { notes: commit } max 2 per @a: edited then -> @s.edit { notes: commit }
@b: edited -> ? -> @a.edit`,
  [pick(worker), pick(sink)],
);
it("a check that runs out of work at any point is refused, and one with just enough is not", () => {
  const files = [
    looped,
    script(
      "caller",
      `inputs i0 p0.i0
${levels(doubled, 2).child.declaration.name} as p0
@p0: x -> x max 2 then -> y`,
      [levels(doubled, 2).child],
    ),
  ];
  for (const file of files) {
    const { result, spent, proof } = inspect(file);
    success(result);
    expect(spent).toBeGreaterThan(100);
    for (let left = 0; left < spent; left += Math.max(1, Math.floor(spent / 997)))
      expect(refusal(inspectWithin(file, { left, proof: all.proof }))).toMatchObject(
        tooLarge(file),
      );
    expect(refusal(inspectWithin(file, { left: spent - 1, proof }))).toMatchObject(tooLarge(file));
    const enough = success(inspectWithin(file, { left: spent, proof }));
    expect(enough.worstCase).toEqual(success(result).worstCase);
  }
});

it("a total whose own proof runs out is unknown, and the rest of the script is still checked", () => {
  const { spent, proof } = inspect(looped);
  const without = success(inspectWithin(looped, { left: spent, proof: 0 }));
  const whole = success(inspect(looped).result);
  expect(whole.worstCase._tag).toBe("known");
  expect(proof).toBeGreaterThan(0);
  expect(without.worstCase).toEqual({ _tag: "unknown" });
  expect(without.outcomes).toEqual(whole.outcomes);
  expect(without.questions).toEqual(whole.questions);

  // The real share runs out here, long before the work for everything else does.
  let long: ReturnType<typeof levels> | undefined;
  for (let n = 2; n < 12 && !long; n++) {
    const tried = levels(doubled, n);
    if (tried.proofs.at(-1)! >= all.proof) long = tried;
  }
  expect(long?.worstCase).toEqual({ _tag: "unknown" });
  expect(long!.spent.at(-1)).toBeLessThan(all.left);
  const { child } = long!;
  const caller = (body: string) =>
    script("caller", body.replaceAll("CHILD", child.declaration.name), [
      child,
      pick(worker),
      pick(sink),
    ]);
  const parts = `CHILD as p0
worker as w
sink as s
@w: edited -> pushed`;
  const fine = inspect(caller(`inputs fix w.edit\n       i0 p0.i0\n${parts}\n@p0: x -> x`));
  expect(success(fine.result).worstCase).toEqual({ _tag: "unknown" });
  expect(fine.proof).toBeGreaterThanOrEqual(all.proof);
  const code = (body: string) => refusal(inspect(caller(body)).result).code;
  // A fix that only reaches a recorder.
  expect(code(`inputs fix s.edit\n       i0 p0.i0\n${parts}\n@p0: x -> x`)).toBe("fix");
  // A loop without a limit.
  expect(code(`inputs fix w.edit\n${parts}\n@p0: x -> @p0.i0 { notes: commit }\n@p0: x -> x`)).toBe(
    "cycle",
  );
  // A question whose answer comes back to a script that another line has ended.
  expect(
    code(`inputs fix w.edit
       i0 p0.i0
outputs done { commit }
${parts}
@p0: x -> ? -> @w.edit
@p0: x -> done!`),
  ).toBe("contract");
  expect(code(`inputs fix w.edit\n${parts}\n@p0: x -> ? -> @p0.i0`)).toBe("question");
});
