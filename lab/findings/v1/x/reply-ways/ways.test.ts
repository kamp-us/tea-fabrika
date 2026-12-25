import { writeFileSync } from "node:fs";
import { join } from "node:path";

/**
 * The same moves on the kernel as it is and on each way out. The first version answers `m1` with a reply and `m2` with
 * the declared failure `Taken`. A later version opens the same folder, and both ids are sent again.
 */
import { afterAll, describe, expect, it } from "vitest";

import {
  clean,
  type Desk,
  fresh,
  type Hold,
  open,
  told,
  type Version,
  type Way,
  ways,
} from "./kit.ts";
import { type Change, dated, first, later, silent } from "./versions.ts";

const ada: Hold = { room: "a", hour: 9, who: "ada" };
const ben: Hold = { ...ada, who: "ben" };
const by = { fails: "Taken", by: "ada" };

const copies: Array<Desk> = [];
const start = async (way: Way, dir: string, version: Version) => {
  const copy = await open(way, dir, version);
  copies.push(copy);
  return copy;
};
afterAll(async () => {
  for (const copy of copies) await copy.stop();
  clean();
});

/** What a caller is told for the old reply and the old failure, or why the program did not open. */
type Seen = { m1: Record<string, unknown>; m2: Record<string, unknown> } | "not opened";
const across = async (way: Way, change: Change): Promise<Seen> => {
  const dir = fresh();
  const old = await start(way, dir, first);
  expect(told(await old.exit("m1", ada))).toEqual({ ok: ada });
  expect(told(await old.exit("m2", ben))).toEqual(by);
  await old.stop();
  try {
    const next = await start(way, dir, later[change]);
    const seen = { m1: told(await next.exit("m1", ada)), m2: told(await next.exit("m2", ben)) };
    // Repetition and a reopen give the same words.
    expect(told(await next.exit("m1", ada))).toEqual(seen.m1);
    await next.stop();
    const again = await start(way, dir, later[change]);
    expect(told(await again.exit("m1", ada))).toEqual(seen.m1);
    expect(told(await again.exit("m2", ben))).toEqual(seen.m2);
    // The program goes on: a new message gets a reply of the new shape, now and again.
    const fresh = told(await again.exit("m3", { ...ada, hour: 10 }));
    expect(fresh).toHaveProperty("ok");
    expect(told(await again.exit("m3", { ...ada, hour: 10 }))).toEqual(fresh);
    return seen;
  } catch (error) {
    if ((error as { readonly _tag?: unknown })._tag !== "NotOpened") throw error;
    return "not opened";
  }
};

/** One word for what the caller is told. */
const word = (seen: Seen, message: "m1" | "m2"): string => {
  if (seen === "not opened") return seen;
  const answer = seen[message];
  if ("defect" in answer) return "defect";
  if (answer["fails"] === "ReplyUnreadable") return `ReplyUnreadable, ${answer["outcome"]}`;
  if (message === "m2")
    return JSON.stringify(answer) === JSON.stringify(by)
      ? "as first given"
      : JSON.stringify(answer);
  return JSON.stringify(answer["ok"]) === JSON.stringify(ada)
    ? "as first given"
    : JSON.stringify(answer["ok"]);
};

const none = "as first given";
const cut = '{"room":"a","hour":9}';
const ran = "ReplyUnreadable, replied";
const failed = "ReplyUnreadable, failed";
const filled = '{"room":"a","hour":9,"who":"ada","held":0}';
const no = "not opened";
type Row = readonly [
  today: string,
  refuse: string,
  saved: string,
  fit: string,
  named: string,
  version: string,
  look: string,
];
const table: Record<Change, readonly ["m1" | "m2", Row]> = {
  same: ["m1", [none, none, none, none, none, none, none]],
  "a new required field": [
    "m1",
    ["defect", no, none, none, ran, '{"room":"a","hour":9,"who":"ada","held":-1}', ran],
  ],
  "a field taken out": ["m1", [cut, no, none, none, cut, cut, cut]],
  "a changed type": [
    "m1",
    ["defect", no, none, none, ran, '{"room":"a","hour":"9:00","who":"ada"}', ran],
  ],
  "a changed declared failure": [
    "m2",
    ["defect", no, none, none, failed, '{"fails":"Taken","by":"ada","since":0}', failed],
  ],
  "a default for the new field": ["m1", [filled, filled, none, filled, filled, filled, filled]],
  // Only a version number sees this one. Everywhere else 9 o'clock is read as nine minutes past midnight.
  "the same type with another meaning": [
    "m1",
    [none, none, none, none, none, '{"room":"a","hour":540,"who":"ada"}', none],
  ],
  "the reply taken out": ["m1", ["defect", no, none, none, ran, ran, ran]],
  "a mend: the new shape or the old one": ["m1", [none, none, none, none, none, none, none]],
};

const seen: Record<string, Record<string, string>> = {};
afterAll(() =>
  writeFileSync(join(import.meta.dirname, "seen.json"), `${JSON.stringify(seen, null, 2)}\n`),
);

for (const [index, way] of ways.entries())
  describe(way, () => {
    for (const change of Object.keys(table) as Array<Change>)
      it(`${change}: what the old message id is told`, async () => {
        const [message, row] = table[change];
        const got = word(await across(way, change), message);
        (seen[change] ??= {})[way] = got;
        expect(got).toBe(row[index]);
      });

    it("a reply where there was none before", async () => {
      const dir = fresh();
      const old = await start(way, dir, silent);
      await old.exit("m1", ada);
      await old.stop();
      const got = await start(way, dir, first).then(
        async (next) => told(await next.exit("m1", ada)),
        () => no,
      );
      // Three ways hand on `undefined` under a type that says there is a reply.
      if (way === "refuse") expect(got).toBe(no);
      else if (way === "named" || way === "look" || way === "version")
        expect(got).toMatchObject({ fails: "ReplyUnreadable", outcome: "replied" });
      else expect(got).toEqual({ ok: undefined });
    });

    it("no change of version at all: a reply with a date in it is a date, the first time and again", async () => {
      const desk = await start(way, fresh(), dated);
      for (const _ of [1, 2]) {
        const at = (told(await desk.exit("m1", ada)) as any).ok.at;
        expect(at instanceof Date).toBe(way !== "saved");
      }
    });

    it("an old copy that was taken over reads the reply that the newer one wrote", async () => {
      const dir = fresh();
      const old = await start(way, dir, first);
      await start(way, dir, later["a changed type"]);
      const got = told(await old.exit("m9", ada));
      if (way === "today" || way === "refuse") expect(got).toHaveProperty("defect");
      else if (way === "saved" || way === "saved-fit")
        expect(got).toEqual({ ok: { ...ada, hour: "9:00" } });
      else expect(got).toMatchObject({ fails: "ReplyUnreadable", saved: { hour: "9:00" } });
    });

    it("going back to the first version, after the later one has answered", async () => {
      const dir = fresh();
      const old = await start(way, dir, first);
      await old.exit("m1", ada);
      await old.stop();
      if (way === "refuse") {
        // The later version needs its mend to open at all, and then the first cannot open again.
        const next = await start(way, dir, later["a mend: the new shape or the old one"]);
        await next.exit("m3", { ...ada, hour: 10 });
        await next.stop();
        await expect(start(way, dir, first)).rejects.toThrow(
          /was not opened: the reply of "claim"/,
        );
        return;
      }
      const next = await start(way, dir, later["a changed type"]);
      await next.exit("m3", { ...ada, hour: 10 });
      await next.stop();
      const back = await start(way, dir, first);
      expect(told(await back.exit("m1", ada))).toEqual({ ok: ada });
      expect(told(await back.exit("m4", { ...ada, hour: 11 }))).toEqual({
        ok: { ...ada, hour: 11 },
      });
    });
  });

describe("what each way says to the author", () => {
  const said = async (change: Change) => {
    const dir = fresh();
    const old = await start("look", dir, first);
    for (let hour = 1; hour <= 5; hour++) await old.exit(`m${hour}`, { ...ada, hour });
    await old.exit("m9", { ...ben, hour: 1 });
    await old.stop();
    return (await (await start("look", dir, later[change])).look()).replies as Array<string>;
  };
  it("look names the first saved reply of each kind, and counts the rest", async () => {
    const [one, ...more] = await said("a changed type");
    expect(more).toEqual([]);
    expect(one).toMatch(/the reply of "claim" saved for the message "m1" .* \(and 4 more\)$/);
    expect(await said("a field taken out")).toHaveLength(1);
    expect((await said("a changed declared failure"))[0]).toMatch(/the failure of "claim" .*"m9"/);
  });
  it("control: it says nothing when all is well", async () =>
    expect(await said("same")).toEqual([]));
  it("it says nothing of a default, or of another meaning", async () => {
    expect(await said("a default for the new field")).toEqual([]);
    expect(await said("the same type with another meaning")).toEqual([]);
  });
});

describe("version: a second migration on top, and a version with none", () => {
  const second: Version = {
    ...later["a changed type"],
    outcomes: ({ State }) => ({
      claim: {
        ...(later["a changed type"].outcomes({ State } as never).claim as object),
        2: State.migration(later["a changed type"].reply, (old: any) => ({
          ...old,
          hour: `at ${old.hour}`,
        })),
      },
    }),
    answer: (hold) => ({ ...hold, hour: `at ${hold.hour}:00` }),
  };
  it("a reply of version 0 and one of version 1 both reach version 2", async () => {
    const dir = fresh();
    for (const [version, id, hour] of [
      [first, "m1", 9],
      [later["a changed type"], "m3", 10],
      [second, "m4", 11],
    ] as const) {
      const desk = await start("version", dir, version);
      await desk.exit(id, { ...ada, hour });
      await desk.stop();
    }
    const desk = await start("version", dir, second);
    for (const [id, hour] of [
      ["m1", 9],
      ["m3", 10],
      ["m4", 11],
    ] as const)
      expect(told(await desk.exit(id, { ...ada, hour }))).toEqual({
        ok: { ...ada, hour: `at ${hour}:00` },
      });
  });
  it("with no migration written it says so by the named failure, a field taken out too", async () => {
    for (const change of ["a changed type", "a field taken out"] as const) {
      const dir = fresh();
      const old = await start("version", dir, first);
      await old.exit("m1", ada);
      await old.stop();
      const { outcomes: _, ...bare } = later[change];
      const next = await start("version", dir, bare);
      expect(told(await next.exit("m1", ada))).toMatchObject({
        fails: "ReplyUnreadable",
        saved: ada,
      });
    }
  });

  it("the trap: a migration written after the new shape was in use loses the replies that were well", async () => {
    const dir = fresh();
    const { outcomes: _, ...bare } = later["a changed type"];
    for (const [version, id, hour] of [
      [first, "m1", 9],
      [bare, "m3", 10],
    ] as const) {
      const desk = await start("version", dir, version);
      await desk.exit(id, { ...ada, hour });
      await desk.stop();
    }
    // Both replies are saved with no version, so both count as the oldest shape.
    const desk = await start("version", dir, later["a changed type"]);
    expect(told(await desk.exit("m1", ada))).toEqual({ ok: { ...ada, hour: "9:00" } });
    expect(told(await desk.exit("m3", { ...ada, hour: 10 }))).toMatchObject({
      fails: "ReplyUnreadable",
      saved: { hour: "10:00" },
    });
  });
});
