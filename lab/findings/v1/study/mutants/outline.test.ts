/**
 * The same probe on the outline, a third application from other sessions. Ten single faults are planted by text in
 * candidate 2's outline program. Each mutant runs every hidden start case and the client's script.
 */
import { mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";

import { afterAll, expect, it } from "vitest";

import { door } from "../door/c2.ts";
import { play } from "../outline/client/run.ts";
import { startCases } from "../outline/tester/checks.ts";

const here = import.meta.dirname;
const made = join(here, ".made-outline");
const source = readFileSync(join(here, "../outline/c2/outline.ts"), "utf8")
  .replaceAll('"./tree.ts"', '"../../outline/c2/tree.ts"')
  .replaceAll('"../../../../../candidates/', '"../../../../../candidates/');

const faults: ReadonlyArray<readonly [name: string, from: string, to: string]> = [
  ["an empty text is fine", 'if (text.trim() === "") return yield* new Empty();', ""],
  [
    "an item may be added under no item",
    "if (under !== null) yield* need(all, under);\n          const item",
    "const item",
  ],
  [
    "an add is not announced",
    'yield* Outline.emit("added", { id: made.id, under, at: made.at });',
    "",
  ],
  [
    "an item may move under its own child",
    "if (under === id || Tree.below(all, id).includes(under))",
    "if (under === id)",
  ],
  ["a place one past the end is fine", "at > most) return", "at > most + 1) return"],
  [
    "a move to the same place is announced",
    "if (item.under === under && Tree.positionOf(all, item) === at) return to;",
    "",
  ],
  [
    "the first item may be indented",
    "if (above === undefined) return yield* new NoSiblingAbove({ id });",
    "if (above === undefined) return { id, under: item.under, at: 0 };",
  ],
  [
    "an indent puts the item first, not last",
    "return yield* put(all, item, above.id, Tree.childrenOf(all, above.id).length);",
    "return yield* put(all, item, above.id, 0);",
  ],
  [
    "a remove leaves the children",
    "const removed = [id, ...Tree.below(all, id)].toSorted((a, b) => a - b);",
    "const removed = [id];",
  ],
  ["a remove is not announced", 'yield* Outline.emit("removed", { ids: removed });', ""],
];

rmSync(made, { recursive: true, force: true });
mkdirSync(made, { recursive: true });
afterAll(() => rmSync(made, { recursive: true, force: true }));

const judge = async (file: string) => {
  const { Outline, OutlineLive } = await import(/* @vite-ignore */ file);
  const open = door(Outline, OutlineLive);
  const caught: Array<string> = [];
  for (const check of startCases)
    await check.run(open).then(
      () => {},
      () => void caught.push(check.name),
    );
  const outcome: any = await play(open).then(
    (told) => told,
    (error) => ({ first: `threw: ${String(error).slice(0, 60)}` }),
  );
  return {
    checks: caught.length,
    of: startCases.length,
    firstCheck: caught[0] ?? null,
    client: (outcome.first ?? null) === null ? "passes" : "caught",
  };
};

const seen: Record<string, unknown> = {};

it("control: the program as its author wrote it passes every case and the client's script", async () => {
  const file = join(made, "m-control.ts");
  writeFileSync(file, source);
  const told = await judge(file);
  seen["control"] = told;
  expect(told).toMatchObject({ checks: 0, firstCheck: null, client: "passes" });
}, 200_000);

for (const [n, [name, from, to]] of faults.entries())
  it(`mutant ${n + 1}: ${name}`, async () => {
    expect(source.split(from).length, "the text to change is there once").toBe(2);
    const file = join(made, `m-${n + 1}.ts`);
    writeFileSync(
      file,
      source.replace(from, () => to),
    );
    seen[name] = await judge(file);
  }, 200_000);

it("writes what was seen", () => {
  const rows = Object.entries(seen).filter(([name]) => name !== "control") as Array<[string, any]>;
  const summary = {
    mutants: rows.length,
    "caught by the hidden checks": rows.filter(([, told]) => told.checks > 0).length,
    "caught by the client's script": rows.filter(([, told]) => told.client === "caught").length,
    "caught by neither": rows
      .filter(([, told]) => told.checks === 0 && told.client === "passes")
      .map(([name]) => name),
  };
  writeFileSync(join(here, "seen-outline.json"), `${JSON.stringify({ summary, seen }, null, 2)}\n`);
  expect(rows).toHaveLength(faults.length);
});
