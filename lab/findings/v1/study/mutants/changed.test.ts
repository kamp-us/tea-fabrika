/**
 * The same probe on the change. Eight single faults are planted by text in the first maintainer's changed
 * reservations program on candidate 2 (the waiting list). Each mutant runs the 10 hidden change checks against the
 * first build, and the unchanged client across a switch at every move.
 */
import { mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";

import { afterAll, expect, it } from "vitest";

import { door } from "../door/c2.ts";
import { Reservations, ReservationsLive } from "../reservations/c2/program.ts";
import { playAcross } from "../reservations/client/run.ts";
import { script } from "../reservations/client/script.ts";
import { changeList } from "../reservations/tester/checks.ts";

const here = import.meta.dirname;
const made = join(here, ".made-changed");
const source = readFileSync(join(here, "../reservations/maintainer/c2/program.ts"), "utf8").replace(
  '"../../../../candidate2/kalfa.ts"',
  '"../../../candidate2/kalfa.ts"',
);
const before = door(Reservations, ReservationsLive);

const faults: ReadonlyArray<readonly [name: string, from: string, to: string]> = [
  [
    "waiting on a free slot is allowed",
    "if (held === undefined) return yield* new Free({});",
    "if (held === undefined) return { room, hour, position: 1 };",
  ],
  ["the holder may wait on its own slot", "if (held.who === who) return yield* new Yours({});", ""],
  [
    "waiting again takes a second place",
    "if (at >= 0) return { room, hour, position: at + 1 };",
    "",
  ],
  [
    "the place is counted from 0",
    "return { room, hour, position: line.length + 1 };",
    "return { room, hour, position: line.length };",
  ],
  [
    "a cancel does not promote the next one",
    "same(room, hour)(hold) ? (next === undefined ? [] : [next]) : [hold],",
    "same(room, hour)(hold) ? [] : [hold],",
  ],
  [
    "the promoted one stays in the line",
    "yield* State.update(waits, (all) => all.filter((wait) => wait !== next));",
    "",
  ],
  ["a promotion is not announced", 'yield* Reservations.emit("promoted", next);', ""],
  [
    "the newest waiter is promoted, not the oldest",
    "const next = (yield* State.get(waits)).find(same(room, hour));",
    "const next = (yield* State.get(waits)).findLast(same(room, hour));",
  ],
];

rmSync(made, { recursive: true, force: true });
mkdirSync(made, { recursive: true });
afterAll(() => rmSync(made, { recursive: true, force: true }));

const judge = async (file: string) => {
  const mutant = await import(/* @vite-ignore */ file);
  const after = door(mutant.Reservations, mutant.ReservationsLive);
  const caught: Array<string> = [];
  for (const check of changeList)
    await check.run(before, after).then(
      () => {},
      () => void caught.push(check.name),
    );
  let client = "passes";
  for (let n = 0; n <= script.length && client === "passes"; n++) {
    const outcome = await playAcross(before, after, n).then(
      (told) => told.first,
      (error) => `threw: ${String(error).slice(0, 60)}`,
    );
    if (outcome !== null) client = "caught";
  }
  return { checks: caught.length, firstCheck: caught[0] ?? null, client };
};

const seen: Record<string, unknown> = {};

it("control: the maintainer's changed program passes all 10 change checks and the client across every switch", async () => {
  const file = join(made, "m-control.ts");
  writeFileSync(file, source);
  const told = await judge(file);
  seen["control"] = told;
  expect(told).toEqual({ checks: 0, firstCheck: null, client: "passes" });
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
    "caught by the hidden change checks": rows.filter(([, told]) => told.checks > 0).length,
    "caught by the unchanged client": rows.filter(([, told]) => told.client === "caught").length,
    "caught by neither": rows
      .filter(([, told]) => told.checks === 0 && told.client === "passes")
      .map(([name]) => name),
  };
  writeFileSync(join(here, "seen-changed.json"), `${JSON.stringify({ summary, seen }, null, 2)}\n`);
  expect(rows).toHaveLength(faults.length);
});
