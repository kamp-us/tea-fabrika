/**
 * How sharp is the study's judge? Twelve single faults are planted by text in candidate 2's reservations program,
 * one at a time. Each mutant runs the 13 hidden start checks and the client's script through the one door.
 * The mutants are written to `.made/` by the run (git leaves it out).
 */
import { mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";

import { afterAll, expect, it } from "vitest";

import { door } from "../door/c2.ts";
import { play } from "../reservations/client/run.ts";
import { startList } from "../reservations/tester/checks.ts";

const here = import.meta.dirname;
const made = join(here, ".made");
const source = readFileSync(join(here, "../reservations/c2/program.ts"), "utf8").replace(
  '"../../../candidate2/kalfa.ts"',
  '"../../../candidate2/kalfa.ts"'.replace("../../../", "../../../"),
);

/** One fault each: what is found in the program, and what stands there in the mutant. */
const faults: ReadonlyArray<readonly [name: string, from: string, to: string]> = [
  [
    "the last hour is closed",
    "hour >= FIRST_HOUR && hour <= LAST_HOUR;",
    "hour >= FIRST_HOUR && hour < LAST_HOUR;",
  ],
  ["a half hour is open", "Number.isInteger(hour) && ", ""],
  ["another person may take a held slot", "held !== undefined && held.who !== who", "false"],
  [
    "a claim is not saved",
    "yield* State.update(holds, (all) => [...all, { room, hour, who }]);",
    "",
  ],
  ["a claim is not announced", 'yield* Reservations.emit("claimed", { room, hour, who });', ""],
  [
    "a repeated claim is announced again",
    "if (held === undefined) {\n            yield* State.update(holds, (all) => [...all, { room, hour, who }]);\n            yield* Reservations.emit",
    "if (held === undefined)\n            yield* State.update(holds, (all) => [...all, { room, hour, who }]);\n          {\n            yield* Reservations.emit",
  ],
  ["anybody may cancel", "if (held.who !== who) return yield* new NotYours({ by: held.who });", ""],
  [
    "a cancel frees the whole room",
    "all.filter((hold) => !same(room, hour)(hold))",
    "all.filter((hold) => hold.room !== room)",
  ],
  ["a cancel is not announced", 'yield* Reservations.emit("freed", { room, hour });', ""],
  ["`mine` is not sorted by hour", "a.hour - b.hour", "0"],
  [
    "`free` leaves out the first hour",
    "for (let hour = FIRST_HOUR; hour <= LAST_HOUR",
    "for (let hour = FIRST_HOUR + 1; hour <= LAST_HOUR",
  ],
  ["`Taken` names the asker", "new Taken({ by: held.who })", "new Taken({ by: who })"],
];

rmSync(made, { recursive: true, force: true });
mkdirSync(made, { recursive: true });
afterAll(() => rmSync(made, { recursive: true, force: true }));

const judge = async (file: string) => {
  const { Reservations, ReservationsLive } = await import(/* @vite-ignore */ file);
  const open = door(Reservations, ReservationsLive);
  const caught: Array<string> = [];
  for (const check of startList)
    await check.run(open).then(
      () => {},
      () => void caught.push(check.name),
    );
  const outcome = await play(open).then(
    (told) => told.first,
    (error) => `threw: ${String(error).slice(0, 60)}`,
  );
  return {
    checks: caught.length,
    firstCheck: caught[0] ?? null,
    client: outcome === null ? "passes" : "caught",
  };
};

const seen: Record<string, unknown> = {};

it("control: the program as its author wrote it passes all 13 checks and the client's script", async () => {
  const file = join(made, "m-control.ts");
  writeFileSync(file, source.replaceAll('"../../../candidate2/', '"../../../candidate2/'));
  const told = await judge(file);
  seen["control"] = told;
  expect(told).toEqual({ checks: 0, firstCheck: null, client: "passes" });
}, 120_000);

for (const [n, [name, from, to]] of faults.entries())
  it(`mutant ${n + 1}: ${name}`, async () => {
    expect(source.split(from).length, "the text to change is there once").toBe(2);
    const file = join(made, `m-${n + 1}.ts`);
    writeFileSync(
      file,
      source.replace(from, () => to),
    );
    seen[name] = await judge(file);
  }, 120_000);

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
  writeFileSync(join(here, "seen.json"), `${JSON.stringify({ summary, seen }, null, 2)}\n`);
  expect(rows).toHaveLength(faults.length);
});
