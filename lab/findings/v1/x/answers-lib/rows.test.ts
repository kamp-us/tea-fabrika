/** The ten rows of the `reply-ways` report: what the caller of the old message is told, through the kernel and the door. */
import { writeFileSync } from "node:fs";
import { join } from "node:path";

import { Schema } from "effect";
import { afterAll, afterEach, describe, expect, it } from "vitest";

import { State } from "../join2/kernel/index.ts";
import { type Change, dated, first, later, silent } from "../reply-ways/versions.ts";
import { clean, type Desk, fresh, Hold, open, type Setting, type Version } from "./kit.ts";

afterEach(clean);
const ada: Hold = { room: "a", hour: 9, who: "ada" };
const ben: Hold = { ...ada, who: "ben" };

const seen: Record<string, Record<string, unknown>> = {};
afterAll(() =>
  writeFileSync(join(import.meta.dirname, "seen.json"), `${JSON.stringify(seen, null, 2)}\n`),
);

type How =
  | "kernel"
  | "late, no migration"
  | "late, a migration"
  | "door, no migration"
  | "door, a migration";
const settings: Record<How, Setting> = {
  kernel: { library: false },
  "door, no migration": { migrations: false },
  "door, a migration": {},
  "late, no migration": { late: true, migrations: false },
  "late, a migration": { late: true },
};
const across = async (
  how: How,
  before: Version,
  after: Version,
  setting: Setting,
  message: "m1" | "m2",
) => {
  const dir = fresh();
  const send = (desk: Desk) => (how === "kernel" ? desk.kernel : desk.door);
  const old = await open(dir, before, settings[how]);
  await send(old)("m1", ada);
  await send(old)("m2", ben);
  await old.stop();
  try {
    const got: Array<unknown> = [];
    for (const _ of [1, 2]) {
      const next = await open(dir, after, setting);
      got.push(await send(next)(message, message === "m1" ? ada : ben));
      got.push(await send(next)(message, message === "m1" ? ada : ben));
      expect(await next.holds()).toEqual([ada]);
      await next.stop();
    }
    // The same after a repeat and after a reopen.
    for (const one of got) expect(one).toEqual(got[0]);
    return got[0];
  } catch (error) {
    if ((error as { readonly _tag?: unknown })._tag !== "NotOpened") throw error;
    return "not opened";
  }
};

const no = "not opened";
const outdated = { fails: "StepRefused", reason: "outdated" };
const lost = { fails: "AnswerLost", id: "m1", ran: "yes" };
const cut = { ok: { room: "a", hour: 9 } };
const table: Partial<Record<Change, readonly ["m1" | "m2", ...ReadonlyArray<unknown>]>> = {
  same: ["m1", { ok: ada }, { ok: ada }, { ok: ada }, { ok: ada }, { ok: ada }],
  "a new required field": [
    "m1",
    outdated,
    no,
    { ok: { ...ada, held: -1 } },
    lost,
    { ok: { ...ada, held: -1 } },
  ],
  "a field taken out": ["m1", cut, no, cut, lost, cut],
  "a changed type": [
    "m1",
    outdated,
    no,
    { ok: { ...ada, hour: "9:00" } },
    lost,
    { ok: { ...ada, hour: "9:00" } },
  ],
  "a changed declared failure": [
    "m2",
    outdated,
    { fails: "AnswerLost", id: "m2", ran: "maybe" },
    { fails: "AnswerLost", id: "m2", ran: "maybe" },
    { fails: "AnswerLost", id: "m2", ran: "no" },
    { fails: "Taken", by: "ada", since: 0 },
  ],
  "a default for the new field": [
    "m1",
    { ok: { ...ada, held: 0 } },
    { ok: { ...ada, held: 0 } },
    { ok: { ...ada, held: 0 } },
    { ok: { ...ada, held: 0 } },
    { ok: { ...ada, held: 0 } },
  ],
  "the same type with another meaning": [
    "m1",
    { ok: ada },
    { ok: ada },
    { ok: { ...ada, hour: 540 } },
    { ok: ada },
    { ok: { ...ada, hour: 540 } },
  ],
};
const hows: ReadonlyArray<How> = [
  "kernel",
  "door, no migration",
  "door, a migration",
  "late, no migration",
  "late, a migration",
];
for (const [index, how] of hows.entries())
  describe(how, () => {
    const row = (name: string, got: unknown) => void ((seen[name] ??= {})[how] = got);
    for (const [change, [message, ...told]] of Object.entries(table))
      it(change, async () => {
        const got = await across(
          how,
          first,
          later[change as Change] as Version,
          settings[how],
          message,
        );
        row(change, got);
        expect(got).toEqual(told[index]);
      });

    it("no reply any more", async () => {
      const gone = { claim: { 1: State.migration(Hold, () => undefined) } };
      const setting = how.endsWith(", a migration")
        ? { ...settings[how], migrations: gone }
        : settings[how];
      const got = await across(how, first, later["the reply taken out"], setting, "m1");
      row("no reply any more", got);
      expect(got).toEqual(
        [outdated, no, { ok: undefined }, { ok: undefined }, { ok: undefined }][index],
      );
    });

    it("a reply where there was none", async () => {
      const made = {
        claim: { 1: State.migration(Schema.Void, () => ({ room: "?", hour: -1, who: "?" })) },
      };
      const setting = how.endsWith(", a migration")
        ? { ...settings[how], migrations: made }
        : settings[how];
      const got = await across(how, silent, first, setting, "m1");
      row("a reply where there was none", String(JSON.stringify(got)));
      expect(got).toEqual(
        [
          { ok: undefined },
          no,
          { ok: { room: "?", hour: -1, who: "?" } },
          lost,
          { ok: { room: "?", hour: -1, who: "?" } },
        ][index],
      );
    });

    it("no change, a reply with a date", async () => {
      const desk = await open(fresh(), dated, settings[how]);
      const send = how === "kernel" ? desk.kernel : desk.door;
      for (const _ of [1, 2]) expect(((await send("m1", ada)) as any).ok.at).toEqual(new Date(0));
      row("no change, a reply with a date", "a date");
    });

    it("taken over while the caller waits", async () => {
      const dir = fresh();
      const old = await open(dir, first, settings[how]);
      const newer = await open(dir, later["a changed type"], settings[how]);
      const got = await (how === "kernel" ? old.kernel : old.door)("m9", ada);
      row("taken over while the caller waits", got);
      expect(got).toMatchObject(how === "kernel" ? outdated : { fails: "TakenOver" });
      // The caller sends the same id to the newer copy, and has its answer. The work is done once.
      const again = await (how === "kernel" ? newer.kernel : newer.door)("m9", ada);
      expect(again).toEqual({ ok: { ...ada, hour: "9:00" } });
      expect(await newer.holds()).toEqual([ada]);
    });
  });
