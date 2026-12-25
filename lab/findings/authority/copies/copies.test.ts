/**
 * Memory as a second place. Two copies of the world open one folder, as in a deploy that starts the new host before the
 * old one is gone. They take turns to save. Then both die, and the folder is opened again.
 *
 * - lost: a save whose sender was told it is done, and that no reopen shows.
 * - refused: a save whose sender was told it is not done, or was told nothing in eight seconds.
 */
import { appendFileSync, mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { describe, expect, it, vi } from "vitest";

vi.mock("../../../conformance/suite.ts", async (load) => ({
  ...(await load<object>()),
  conformance: () => undefined,
}));
import type { Running } from "../../../conformance/driver.ts";
import { drivers } from "../c7/drivers.ts";

vi.setConfig({ testTimeout: 60_000 });
const host = { changes: async () => [] };
const timed = <A>(work: Promise<A>, limit = 8000): Promise<A | "none"> => {
  work.catch(() => undefined);
  return Promise.race([
    work,
    new Promise<"none">((resolve) => setTimeout(() => resolve("none"), limit)),
  ]);
};
const save = async (running: Running, text: string) =>
  timed(
    running.send("notes-a", { id: text, tag: "save", data: { text } }).then(
      () => "done" as const,
      () => "refused" as const,
    ),
  );
const shown = async (running: Running, id: string): Promise<ReadonlyArray<string> | "none"> => {
  const sent = await timed(
    running.send("notes-a", { id, tag: "find", data: { text: "" } }).then(
      () => true,
      () => false,
    ),
  );
  if (sent !== true) return "none";
  const said = await timed(running.said("notes-a").catch(() => []));
  if (said === "none") return "none";
  return ((said.findLast(({ tag }) => tag === "found")?.data as any)?.notes ?? []).map(
    (note: any) => note.text,
  );
};

const run = async (name: string) => {
  const driver = await drivers[name]!();
  const dir = mkdtempSync(join(tmpdir(), "copies-"));
  const a = await driver.start(dir, host);
  const said: Record<string, string> = { "a-0": String(await save(a, "a-0")) };
  const b = await timed(driver.start(dir, host), 10_000);
  if (b === "none")
    return {
      said,
      kept: [],
      opens: false,
      lost: [] as Array<string>,
      refused: [] as Array<string>,
      twice: false,
    };
  for (const [copy, text] of [
    [b, "b-1"],
    [a, "a-1"],
    [b, "b-2"],
    [a, "a-2"],
  ] as const)
    said[text] = String(await save(copy, text));
  await Promise.all([a, b].map((copy) => timed(copy.kill().catch(() => undefined))));
  const again = await driver.start(dir, host);
  let kept = await shown(again, "look");
  if (kept === "none") kept = await shown(again, "look-2");
  await timed(again.kill());
  const list = kept === "none" ? [] : kept;
  return {
    said,
    kept: list,
    opens: kept !== "none",
    lost: Object.keys(said).filter((text) => said[text] === "done" && !list.includes(text)),
    refused: Object.keys(said).filter((text) => said[text] !== "done"),
    twice: new Set(list).size !== list.length,
  };
};

/** What each model does, found once and held here: [lost, refused]. */
const old = ["a-1"];
const both = ["a-1", "a-2"];
const newer = ["b-1", "b-2"];
const expected: Record<string, readonly [ReadonlyArray<string>, ReadonlyArray<string>]> = {
  // Memory decides: the older copy writes over the newer one, which was told "done". Nothing checks the place.
  tx: [newer, []],
  atom: [newer, []],
  reading: [newer, []],
  // The record decides. The older copy finds its place taken, and stops for good.
  eventlog: [[], both],
  component: [[], both],
  ledger: [[], both],
  today: [[], both],
  // The record decides. The older copy drops its memory once and reads again.
  ideal: [[], old],
  atlas: [[], old],
  // The record decides, and the older copy catches up before it answers. (sql, cluster, workflow: rows read in the step.)
  service: [[], []],
  record: [[], []],
  "record, a snapshot every 3 lines": [[], []],
  sql: [[], []],
  cluster: [[], []],
  workflow: [[], []],
};

/** Upstream's message store carries the input, and either copy may take it. */
const hosted = new Set(["cluster", "workflow"]);

describe("two live copies, one folder", () => {
  it.concurrent.each(Object.keys(drivers))("%s", async (name) => {
    const seen = await run(name);
    if (process.env.OUT) appendFileSync(process.env.OUT, `${name}: ${JSON.stringify(seen)}\n`);
    // Upstream's cluster answers most of the time. In some runs one sender hears nothing, though its save is kept. It is never told no.
    if (hosted.has(name)) expect(Object.values(seen.said)).not.toContain("refused");
    expect({
      opens: seen.opens,
      lost: seen.lost,
      refused: hosted.has(name) ? [] : seen.refused,
      twice: seen.twice,
    }).toEqual({
      opens: true,
      lost: expected[name]![0],
      refused: expected[name]![1],
      twice: false,
    });
  });
});
