/**
 * The same probe on the build inbox, an application whose spec, tester and builds are from other sessions.
 * Twelve single faults are planted by text in candidate 2's inbox program. Each mutant runs every hidden start
 * check and the client's script through the one door.
 */
import { mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";

import { afterAll, expect, it } from "vitest";

import { door } from "../door/c2.ts";
import { Inbox } from "../inbox/c2/contract.ts";
import { play } from "../inbox/client/run.ts";
import { startList } from "../inbox/tester/checks.ts";

const here = import.meta.dirname;
const made = join(here, ".made-inbox");
const source = readFileSync(join(here, "../inbox/c2/program.ts"), "utf8")
  .replaceAll('"./contract.ts"', '"../../inbox/c2/contract.ts"')
  .replaceAll('"../../../candidate2/', '"../../../candidate2/');

const faults: ReadonlyArray<readonly [name: string, from: string, to: string]> = [
  [
    "a build may be asked twice",
    "if (found !== undefined) return yield* new Known({ state: found.state });",
    "",
  ],
  ["an ask is not announced", 'yield* Inbox.emit("asked", { build, who });', ""],
  [
    "a second, other result wins",
    "if (found.outcome !== null && found.outcome !== outcome)\n            return yield* new Settled({ outcome: found.outcome });",
    "",
  ],
  [
    "a repeated result is announced again",
    "if (found.outcome === outcome) return { build, outcome };",
    "",
  ],
  [
    "a waiting build may be taken",
    'if (found.state === "waiting") return yield* new Waiting();\n          if (found.by !== null && found.by !== who) return yield* new Taken({ by: found.by });',
    "if (found.by !== null && found.by !== who) return yield* new Taken({ by: found.by });",
  ],
  [
    "a taken build may be taken by another",
    "if (found.by !== null && found.by !== who) return yield* new Taken({ by: found.by });",
    "",
  ],
  [
    "a negative snooze time is fine",
    "if (!Number.isInteger(until) || until < 0) return yield* new BadTime({ until });",
    "if (!Number.isInteger(until)) return yield* new BadTime({ until });",
  ],
  [
    "a snooze ends one tick late",
    "build.until !== null && build.until > now",
    "build.until !== null && build.until >= now",
  ],
  [
    "the inbox shows taken builds too",
    'build.state === "ready" && !snoozedAt(build, now)',
    '(build.state === "ready" || build.state === "taken") && !snoozedAt(build, now)',
  ],
  [
    "a close keeps the snooze",
    'yield* put({ ...found, state: "closed", until: null });',
    'yield* put({ ...found, state: "closed" });',
  ],
  [
    "anybody may close a taken build",
    '// Closing a closed build is fine, whoever sends it.\n          if (found.state === "closed") return { build };\n          if (found.by !== null && found.by !== who) return yield* new NotYours({ by: found.by });',
    'if (found.state === "closed") return { build };',
  ],
  [
    "the waiting list is not sorted",
    ".map(({ build }) => build)\n              .toSorted(),",
    ".map(({ build }) => build),",
  ],
];

rmSync(made, { recursive: true, force: true });
mkdirSync(made, { recursive: true });
afterAll(() => rmSync(made, { recursive: true, force: true }));

const judge = async (file: string) => {
  const { InboxLive } = await import(/* @vite-ignore */ file);
  const open = door(Inbox, InboxLive);
  const checks = startList(open);
  const caught: Array<string> = [];
  for (const check of checks)
    await check.run().then(
      () => {},
      () => void caught.push(check.name),
    );
  const outcome: any = await play(open).then(
    (told) => told,
    (error) => ({ firstDiff: `threw: ${String(error).slice(0, 60)}` }),
  );
  return {
    checks: caught.length,
    of: checks.length,
    firstCheck: caught[0] ?? null,
    client: (outcome.firstDiff ?? null) === null ? "passes" : "caught",
  };
};

const seen: Record<string, unknown> = {};

it("control: the program as its author wrote it passes every check and the client's script", async () => {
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
  writeFileSync(join(here, "seen-inbox.json"), `${JSON.stringify({ summary, seen }, null, 2)}\n`);
  expect(rows).toHaveLength(faults.length);
});
