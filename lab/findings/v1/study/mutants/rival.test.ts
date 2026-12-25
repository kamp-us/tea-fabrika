/**
 * The same twelve faults, planted by text in the rival's first build of reservations. Each mutant runs the 13
 * hidden start checks and the client's script through the rival's one door.
 */
import { mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";

import { afterAll, expect, it } from "vitest";

import { door } from "../door/rival.ts";
import { play } from "../reservations/client/run.ts";
import { startList } from "../reservations/tester/checks.ts";

const here = import.meta.dirname;
const made = join(here, ".made-rival");
const source = readFileSync(join(here, "../reservations/rival/reservations.ts"), "utf8");

/** The same faults as in `mutants.test.ts`, in the same order, in the rival's words. */
const faults: ReadonlyArray<readonly [name: string, from: string, to: string]> = [
  [
    "the last hour is closed",
    "hour >= FIRST_HOUR && hour <= LAST_HOUR;",
    "hour >= FIRST_HOUR && hour < LAST_HOUR;",
  ],
  ["a half hour is open", "Number.isInteger(hour) && ", ""],
  [
    "another person may take a held slot",
    "if (held !== undefined && held.who !== who)\n          return Machine.fail(new Taken({ by: held.who }));",
    "",
  ],
  [
    "a claim is not saved",
    'return { model: { holds: [...holds, hold] }, answer: hold, events: [["claimed", hold]] };',
    'return { answer: hold, events: [["claimed", hold]] };',
  ],
  [
    "a claim is not announced",
    'return { model: { holds: [...holds, hold] }, answer: hold, events: [["claimed", hold]] };',
    "return { model: { holds: [...holds, hold] }, answer: hold };",
  ],
  [
    "a repeated claim is announced again",
    "if (held !== undefined) return { answer: hold };",
    'if (held !== undefined) return { answer: hold, events: [["claimed", hold]] };',
  ],
  [
    "anybody may cancel",
    "if (held.who !== who) return Machine.fail(new NotYours({ by: held.who }));",
    "",
  ],
  [
    "a cancel frees the whole room",
    "holds.filter((hold) => hold !== held)",
    "holds.filter((hold) => hold.room !== room)",
  ],
  [
    "a cancel is not announced",
    '          answer: slot,\n          events: [["freed", slot]],',
    "          answer: slot,",
  ],
  [
    "`mine` is not sorted by hour",
    "a.room === b.room ? a.hour - b.hour :",
    "a.room === b.room ? 0 :",
  ],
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
  const { reservations } = await import(/* @vite-ignore */ file);
  const open = door(reservations);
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

it("control: the rival's program as its author wrote it passes all 13 checks and the client's script", async () => {
  const file = join(made, "m-control.ts");
  writeFileSync(file, source);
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
  writeFileSync(join(here, "seen-rival.json"), `${JSON.stringify({ summary, seen }, null, 2)}\n`);
  expect(rows).toHaveLength(faults.length);
});
