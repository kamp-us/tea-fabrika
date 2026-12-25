/** Attacks on the pass-through: a library's slice, a resend, a reopen, a migration that throws, a renamed program. */
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

import { Schema } from "effect";
import { expect, it } from "vitest";

import { open } from "../../test/kit.ts";
import { make, model, type Use } from "./Machine.ts";

const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), "rival-migrate-"));
/** A library that counts the steps it saw. Its slice must pass through a migration untouched. */
const seen: Use = {
  key: "seen",
  slice: Schema.Int,
  init: () => 0,
  fold: (slice: number) => slice + 1,
};

const old = model({ count: Schema.Int });
const v0 = (name = "tally") =>
  make(name, {
    model: old.fields,
    init: () => ({ count: 0 }),
    uses: [seen],
    inputs: {
      add: old.input({
        payload: {},
        success: Schema.Int,
        run: ({ count }) => ({ model: { count: count + 1 }, answer: count + 1 }),
      }),
    },
  });
const now = model({ total: Schema.Struct({ n: Schema.Int }) });
const v1 = (name: string, to: (old: { count: number }) => unknown, renamedFrom?: string[]) =>
  make(name, {
    model: now.fields,
    init: () => ({ total: { n: 0 } }),
    uses: [seen],
    migrations: { 1: { from: old.fields, to } },
    ...(renamedFrom === undefined ? {} : { renamedFrom }),
    inputs: {
      add: now.input({
        payload: {},
        success: Schema.Int,
        run: ({ total }) => ({ model: { total: { n: total.n + 1 } }, answer: total.n + 1 }),
      }),
    },
  });
const move = ({ count }: { count: number }) => ({ total: { n: count } });
const before = async (dir: string) => {
  const a = v0();
  const p = await open(dir, a, a.layer);
  expect(await p.ask("add", {}, "m1")).toBe(1);
  expect(await p.ask("add", {}, "m2")).toBe(2);
  await p.kill();
};

it("control: the old code reopens its own record", async () => {
  const dir = tmp();
  await before(dir);
  const a = v0();
  const p = await open(dir, a, a.layer);
  expect(await p.read("model")).toMatchObject({ count: 2, seen: 2, $steps: 2 });
  await p.kill();
});

it("a migration moves the author's keys and leaves the library's slice and the counters", async () => {
  const dir = tmp();
  await before(dir);
  const b = v1("tally", move);
  let p = await open(dir, b, b.layer);
  expect(await p.read("model")).toEqual({ total: { n: 2 }, seen: 2, $behind: [], $steps: 2 });
  // The same message id again: the old answer, no new step.
  expect(await p.ask("add", {}, "m2")).toBe(2);
  expect(await p.ask("add", {}, "m3")).toBe(3);
  await p.kill();
  p = await open(dir, b, b.layer);
  expect(await p.read("model")).toEqual({ total: { n: 3 }, seen: 3, $behind: [], $steps: 3 });
  await p.kill();
});

it("a migration that throws: the program does not open, and the old code still reads the record", async () => {
  const dir = tmp();
  await before(dir);
  const bad = v1("tally", () => {
    throw new Error("no");
  });
  await expect(open(dir, bad, bad.layer)).rejects.toThrow(/could not be moved to version 1/);
  const a = v0();
  const p = await open(dir, a, a.layer);
  expect(await p.read("model")).toMatchObject({ count: 2 });
  await p.kill();
});

it("a migration that gives a wrong shape: the program does not open", async () => {
  const dir = tmp();
  await before(dir);
  const bad = v1("tally", ({ count }) => ({ total: count }));
  await expect(open(dir, bad, bad.layer)).rejects.toThrow(/tally|model|total/);
});

it("a migration that also gives back a key of the old layout: it opens, and the key is dropped", async () => {
  const dir = tmp();
  await before(dir);
  const extra = v1("tally", ({ count }) => ({ total: { n: count }, count }));
  let p = await open(dir, extra, extra.layer);
  expect(await p.read("model")).toEqual({ total: { n: 2 }, seen: 2, $behind: [], $steps: 2 });
  expect(await p.ask("add", {}, "m3")).toBe(3);
  await p.kill();
  p = await open(dir, extra, extra.layer);
  expect(await p.read("model")).toEqual({ total: { n: 3 }, seen: 3, $behind: [], $steps: 3 });
  await p.kill();
});

it("the old code on a migrated record: refused, the version is newer", async () => {
  const dir = tmp();
  await before(dir);
  const b = v1("tally", move);
  await (await open(dir, b, b.layer)).kill();
  const a = v0();
  await expect(open(dir, a, a.layer)).rejects.toThrow(/version 1, and this code knows 0/);
});

it("a renamed program with a migration reads the old record", async () => {
  const dir = tmp();
  await before(dir);
  const b = v1("sum", move, ["tally"]);
  const p = await open(dir, b, b.layer);
  expect(await p.read("model")).toMatchObject({ total: { n: 2 }, seen: 2 });
  expect(await p.ask("add", {}, "m2")).toBe(2);
  await p.kill();
});
