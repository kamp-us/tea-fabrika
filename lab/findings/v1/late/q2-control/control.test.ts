/**
 * Control for question 2. No kernel, no migration, no version tag: one JSON file per folder.
 * The first version knows `holds`. The new version adds `line` and fills its default when it reads, never on disk.
 * It writes only when an input changes something.
 */
import { existsSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { expect, it } from "vitest";

type Slot = { readonly room: string; readonly hour: number };
const key = (slot: Slot) => `${slot.room}@${slot.hour}`;
const load = (dir: string): Record<string, unknown> => {
  const file = join(dir, "record.json");
  return existsSync(file) ? JSON.parse(readFileSync(file, "utf8")) : {};
};
const save = (dir: string, record: unknown) =>
  writeFileSync(join(dir, "record.json"), JSON.stringify(record));

/** The first version: it refuses a record with a field it does not know, by name. */
const first = (dir: string) => {
  const record = load(dir);
  const unknown = Object.keys(record).filter((field) => field !== "holds");
  if (unknown.length > 0) throw new Error(`NotOpened: unknown fields ${unknown.join(", ")}`);
  const holds = (record["holds"] ?? {}) as Record<string, string>;
  return {
    claim: (slot: Slot, who: string) => {
      if (holds[key(slot)] !== undefined) return { failed: "Taken" };
      holds[key(slot)] = who;
      save(dir, { holds });
      return { ok: who };
    },
    holder: (slot: Slot) => holds[key(slot)] ?? null,
  };
};

/** The new version: a waiting line per slot. The default lives in the reader, not in the file. */
const second = (dir: string) => {
  const record = load(dir);
  const holds = (record["holds"] ?? {}) as Record<string, string>;
  const line = (record["line"] ?? {}) as Record<string, ReadonlyArray<string>>;
  return {
    holder: (slot: Slot) => holds[key(slot)] ?? null,
    waiting: (slot: Slot) => line[key(slot)] ?? [],
    wait: (slot: Slot, who: string) => {
      line[key(slot)] = [...(line[key(slot)] ?? []), who];
      save(dir, { holds, line });
    },
  };
};

const oak = { room: "oak", hour: 9 };

it("the first version opens again after the new version only read the new state's default", () => {
  const dir = mkdtempSync(join(tmpdir(), "q2-control-"));
  first(dir).claim(oak, "Ada");
  const before = readFileSync(join(dir, "record.json"), "utf8");

  const newer = second(dir);
  expect(newer.waiting(oak)).toEqual([]);
  expect(newer.holder(oak)).toBe("Ada");
  expect(readFileSync(join(dir, "record.json"), "utf8")).toBe(before);

  const again = first(dir);
  expect(again.holder(oak)).toBe("Ada");
  expect(again.claim(oak, "Ben")).toEqual({ failed: "Taken" });
  expect(again.claim({ room: "elm", hour: 9 }, "Ben")).toEqual({ ok: "Ben" });
});

it("the edge of the control: once the new version writes the new state, the first version refuses by name", () => {
  const dir = mkdtempSync(join(tmpdir(), "q2-control-"));
  first(dir).claim(oak, "Ada");
  second(dir).wait(oak, "Ben");
  expect(() => first(dir)).toThrow(/NotOpened/);
});
