/**
 * The checks of the room reservations study. They reach an implementation only through the port.
 * `startChecks` judges the starting behavior. `changeChecks` judges the withheld change across a handover:
 * history made on the author's version, then the same folder opened by the maintainer's version.
 * The bodies are also exported as lists, so the controls can run one against a wrong implementation.
 */
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";

import { describe, expect, it } from "vitest";

import type { App, Open } from "../../port.ts";

export interface StartCheck {
  readonly name: string;
  readonly run: (open: Open) => Promise<void>;
}
export interface ChangeCheck {
  readonly name: string;
  readonly run: (before: Open, after: Open) => Promise<void>;
}

const folder = () => fs.mkdtempSync(path.join(os.tmpdir(), "study-"));

const using = async (open: Open, body: (app: App) => Promise<void>): Promise<void> => {
  const dir = folder();
  const app = await open(dir);
  try {
    await body(app);
  } finally {
    await app.close();
    fs.rmSync(dir, { recursive: true, force: true });
  }
};

/** History on `before`, close, then the same folder on `after`. */
const across = async (
  before: Open,
  after: Open,
  history: (app: App) => Promise<void>,
  then: (app: App) => Promise<void>,
): Promise<void> => {
  const dir = folder();
  try {
    const old = await before(dir);
    try {
      await history(old);
    } finally {
      await old.close();
    }
    const app = await after(dir);
    try {
      await then(app);
    } finally {
      await app.close();
    }
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
};

const ok = (value: unknown) => ({ ok: value });
const failed = (tag: string, data?: unknown) =>
  data === undefined ? { failed: { tag } } : { failed: { tag, data } };
const slot = (room: string, hour: number) => ({ room, hour });
const by = (room: string, hour: number, who: string) => ({ room, hour, who });
const claimed = (room: string, hour: number, who: string) => ({
  tag: "claimed",
  data: { room, hour, who },
});
const freed = (room: string, hour: number) => ({ tag: "freed", data: { room, hour } });
const promoted = (room: string, hour: number, who: string) => ({
  tag: "promoted",
  data: { room, hour, who },
});
const HOURS = [8, 9, 10, 11, 12, 13, 14, 15, 16, 17];

/** Fills every hour of a room but one, so that hour is the last free one. */
const fillBut = async (app: App, room: string, hour: number) => {
  for (const h of HOURS)
    if (h !== hour) await app.send(`fill-${room}-${h}`, "claim", by(room, h, "zed"));
  expect(await app.read("free", { room })).toMatchObject(ok([hour]));
};

export const startList: ReadonlyArray<StartCheck> = [
  {
    name: "a claim works, and holder, mine, free and the announcements show it",
    run: (open) =>
      using(open, async (app) => {
        expect(await app.read("holder", slot("oak", 9))).toEqual(ok(null));
        expect(await app.read("free", { room: "oak" })).toEqual(ok(HOURS));
        expect(await app.read("mine", { who: "ann" })).toEqual(ok([]));
        expect(await app.events()).toEqual([]);
        expect(await app.send("m1", "claim", by("oak", 9, "ann"))).toMatchObject(
          ok(by("oak", 9, "ann")),
        );
        expect(await app.read("holder", slot("oak", 9))).toEqual(ok("ann"));
        expect(await app.read("mine", { who: "ann" })).toMatchObject(ok([slot("oak", 9)]));
        expect(await app.read("free", { room: "oak" })).toEqual(ok(HOURS.filter((h) => h !== 9)));
        expect(await app.read("free", { room: "ash" })).toEqual(ok(HOURS));
        expect(await app.events()).toMatchObject([claimed("oak", 9, "ann")]);
      }),
  },
  {
    name: "claiming a slot you hold is ok again and announces nothing new",
    run: (open) =>
      using(open, async (app) => {
        await app.send("m1", "claim", by("oak", 9, "ann"));
        expect(await app.send("m2", "claim", by("oak", 9, "ann"))).toMatchObject(
          ok(by("oak", 9, "ann")),
        );
        expect(await app.events()).toHaveLength(1);
        expect(await app.read("mine", { who: "ann" })).toMatchObject(ok([slot("oak", 9)]));
      }),
  },
  {
    name: "a claim on a held slot is Taken with the holder, and changes nothing",
    run: (open) =>
      using(open, async (app) => {
        await app.send("m1", "claim", by("oak", 9, "ann"));
        expect(await app.send("m2", "claim", by("oak", 9, "bob"))).toMatchObject(
          failed("Taken", { by: "ann" }),
        );
        expect(await app.read("holder", slot("oak", 9))).toEqual(ok("ann"));
        expect(await app.read("mine", { who: "bob" })).toEqual(ok([]));
        expect(await app.events()).toMatchObject([claimed("oak", 9, "ann")]);
      }),
  },
  {
    name: "a claim outside 8 to 17 or on a part hour is Closed, the edges 8 and 17 are open",
    run: (open) =>
      using(open, async (app) => {
        expect(await app.send("m1", "claim", by("oak", 7, "ann"))).toMatchObject(
          failed("Closed", { hour: 7 }),
        );
        expect(await app.send("m2", "claim", by("oak", 18, "ann"))).toMatchObject(
          failed("Closed", { hour: 18 }),
        );
        expect(await app.send("m3", "claim", by("oak", 9.5, "ann"))).toMatchObject(
          failed("Closed", { hour: 9.5 }),
        );
        expect(await app.events()).toEqual([]);
        expect(await app.read("mine", { who: "ann" })).toEqual(ok([]));
        expect(await app.read("free", { room: "oak" })).toEqual(ok(HOURS));
        expect(await app.send("m4", "claim", by("oak", 8, "ann"))).toMatchObject(
          ok(by("oak", 8, "ann")),
        );
        expect(await app.send("m5", "claim", by("oak", 17, "ann"))).toMatchObject(
          ok(by("oak", 17, "ann")),
        );
      }),
  },
  {
    name: "a cancel by the holder frees the slot and announces freed once",
    run: (open) =>
      using(open, async (app) => {
        await app.send("m1", "claim", by("oak", 9, "ann"));
        expect(await app.send("m2", "cancel", by("oak", 9, "ann"))).toMatchObject(
          ok(slot("oak", 9)),
        );
        expect(await app.read("holder", slot("oak", 9))).toEqual(ok(null));
        expect(await app.read("mine", { who: "ann" })).toEqual(ok([]));
        expect(await app.read("free", { room: "oak" })).toEqual(ok(HOURS));
        expect(await app.events()).toMatchObject([claimed("oak", 9, "ann"), freed("oak", 9)]);
        expect(await app.send("m3", "claim", by("oak", 9, "bob"))).toMatchObject(
          ok(by("oak", 9, "bob")),
        );
        expect(await app.read("holder", slot("oak", 9))).toEqual(ok("bob"));
      }),
  },
  {
    name: "a cancel of a free slot is NotHeld, of another person's slot NotYours, and both change nothing",
    run: (open) =>
      using(open, async (app) => {
        expect(await app.send("m1", "cancel", by("oak", 9, "ann"))).toMatchObject(
          failed("NotHeld"),
        );
        expect(await app.events()).toEqual([]);
        await app.send("m2", "claim", by("oak", 9, "ann"));
        expect(await app.send("m3", "cancel", by("oak", 9, "bob"))).toMatchObject(
          failed("NotYours", { by: "ann" }),
        );
        expect(await app.read("holder", slot("oak", 9))).toEqual(ok("ann"));
        expect(await app.events()).toMatchObject([claimed("oak", 9, "ann")]);
      }),
  },
  {
    name: "mine is ordered by room then hour, free is rising, and each is for one person or room",
    run: (open) =>
      using(open, async (app) => {
        await app.send("m1", "claim", by("oak", 14, "ann"));
        await app.send("m2", "claim", by("ash", 16, "ann"));
        await app.send("m3", "claim", by("oak", 9, "ann"));
        await app.send("m4", "claim", by("ash", 10, "ann"));
        await app.send("m5", "claim", by("oak", 10, "bob"));
        expect(await app.read("mine", { who: "ann" })).toMatchObject(
          ok([slot("ash", 10), slot("ash", 16), slot("oak", 9), slot("oak", 14)]),
        );
        expect(await app.read("mine", { who: "bob" })).toMatchObject(ok([slot("oak", 10)]));
        expect(await app.read("free", { room: "oak" })).toEqual(ok([8, 11, 12, 13, 15, 16, 17]));
        expect(await app.read("free", { room: "ash" })).toEqual(ok([8, 9, 11, 12, 13, 14, 15, 17]));
      }),
  },
  {
    name: "the same message id sent again gives the first reply and nothing new",
    run: (open) =>
      using(open, async (app) => {
        const first = await app.send("m1", "claim", by("oak", 9, "ann"));
        expect(await app.send("m1", "claim", by("oak", 9, "ann"))).toEqual(first);
        expect(await app.events()).toHaveLength(1);
        const taken = await app.send("m2", "claim", by("oak", 9, "bob"));
        expect(taken).toMatchObject(failed("Taken", { by: "ann" }));
        const gone = await app.send("m3", "cancel", by("oak", 9, "ann"));
        expect(gone).toMatchObject(ok(slot("oak", 9)));
        // The slot is free now. The old ids must still answer as they did, and do nothing.
        expect(await app.send("m2", "claim", by("oak", 9, "bob"))).toEqual(taken);
        expect(await app.send("m1", "claim", by("oak", 9, "ann"))).toEqual(first);
        expect(await app.read("holder", slot("oak", 9))).toEqual(ok(null));
        await app.send("m4", "claim", by("oak", 9, "bob"));
        expect(await app.send("m3", "cancel", by("oak", 9, "ann"))).toEqual(gone);
        expect(await app.read("holder", slot("oak", 9))).toEqual(ok("bob"));
        expect(await app.events()).toMatchObject([
          claimed("oak", 9, "ann"),
          freed("oak", 9),
          claimed("oak", 9, "bob"),
        ]);
      }),
  },
  {
    name: "the same message id sent again after reopen gives the first reply and nothing new",
    run: (open) =>
      using(open, async (app) => {
        const first = await app.send("m1", "claim", by("oak", 9, "ann"));
        const taken = await app.send("m2", "claim", by("oak", 9, "bob"));
        const gone = await app.send("m3", "cancel", by("oak", 9, "ann"));
        await app.reopen();
        expect(await app.send("m1", "claim", by("oak", 9, "ann"))).toEqual(first);
        expect(await app.send("m2", "claim", by("oak", 9, "bob"))).toEqual(taken);
        expect(await app.send("m3", "cancel", by("oak", 9, "ann"))).toEqual(gone);
        expect(await app.read("holder", slot("oak", 9))).toEqual(ok(null));
        expect(await app.events()).toMatchObject([claimed("oak", 9, "ann"), freed("oak", 9)]);
      }),
  },
  {
    name: "holds, questions and the announcements survive reopen, and work goes on after it",
    run: (open) =>
      using(open, async (app) => {
        await app.send("m1", "claim", by("oak", 9, "ann"));
        await app.send("m2", "claim", by("ash", 12, "ann"));
        await app.send("m3", "claim", by("oak", 10, "bob"));
        await app.send("m4", "cancel", by("oak", 10, "bob"));
        const events = await app.events();
        await app.reopen();
        expect(await app.events()).toEqual(events);
        expect(events).toMatchObject([
          claimed("oak", 9, "ann"),
          claimed("ash", 12, "ann"),
          claimed("oak", 10, "bob"),
          freed("oak", 10),
        ]);
        expect(await app.read("holder", slot("oak", 9))).toEqual(ok("ann"));
        expect(await app.read("holder", slot("oak", 10))).toEqual(ok(null));
        expect(await app.read("mine", { who: "ann" })).toMatchObject(
          ok([slot("ash", 12), slot("oak", 9)]),
        );
        expect(await app.read("free", { room: "oak" })).toEqual(ok(HOURS.filter((h) => h !== 9)));
        expect(await app.send("m5", "claim", by("oak", 9, "bob"))).toMatchObject(
          failed("Taken", { by: "ann" }),
        );
        expect(await app.send("m6", "cancel", by("oak", 9, "ann"))).toMatchObject(
          ok(slot("oak", 9)),
        );
        await app.reopen();
        expect(await app.read("holder", slot("oak", 9))).toEqual(ok(null));
        expect(await app.events()).toMatchObject([...events, freed("oak", 9)]);
      }),
  },
  ...(
    [
      ["ann", "bob"],
      ["bob", "ann"],
    ] as const
  ).map(([first, second]): StartCheck => ({
    name: `the last free hour, ${first} then ${second}: the first gets ok, the second Taken`,
    run: (open) =>
      using(open, async (app) => {
        await fillBut(app, "oak", 13);
        expect(await app.send("a", "claim", by("oak", 13, first))).toMatchObject(
          ok(by("oak", 13, first)),
        );
        expect(await app.send("b", "claim", by("oak", 13, second))).toMatchObject(
          failed("Taken", { by: first }),
        );
        expect(await app.read("holder", slot("oak", 13))).toEqual(ok(first));
        expect(await app.read("free", { room: "oak" })).toEqual(ok([]));
      }),
  })),
  {
    name: "the last free hour, both at the same moment: one ok, one Taken, one claimed, also after reopen",
    run: (open) =>
      using(open, async (app) => {
        await fillBut(app, "oak", 13);
        const before = (await app.events()).length;
        const [a, b] = await Promise.all([
          app.send("a", "claim", by("oak", 13, "ann")),
          app.send("b", "claim", by("oak", 13, "bob")),
        ]);
        const winner = "ok" in a ? "ann" : "bob";
        const [won, lost] = "ok" in a ? [a, b] : [b, a];
        expect(won).toMatchObject(ok(by("oak", 13, winner)));
        expect(lost).toMatchObject(failed("Taken", { by: winner }));
        expect(await app.read("holder", slot("oak", 13))).toEqual(ok(winner));
        expect((await app.events()).slice(before)).toMatchObject([claimed("oak", 13, winner)]);
        await app.reopen();
        expect(await app.read("holder", slot("oak", 13))).toEqual(ok(winner));
        expect((await app.events()).slice(before)).toMatchObject([claimed("oak", 13, winner)]);
        expect(await app.read("free", { room: "oak" })).toEqual(ok([]));
      }),
  },
];

/** The usual history before the handover: ann holds oak 9 and ash 12, bob was refused oak 9. */
const history = async (app: App) => {
  await app.send("h1", "claim", by("oak", 9, "ann"));
  await app.send("h2", "claim", by("ash", 12, "ann"));
  await app.send("h3", "claim", by("oak", 9, "bob"));
  await app.send("h4", "claim", by("oak", 10, "bob"));
  await app.send("h5", "cancel", by("oak", 10, "bob"));
};
const historyEvents = [
  claimed("oak", 9, "ann"),
  claimed("ash", 12, "ann"),
  claimed("oak", 10, "bob"),
  freed("oak", 10),
];

export const changeList: ReadonlyArray<ChangeCheck> = [
  {
    name: "holds and announcements made before the change are still there, and the starting behavior still holds",
    run: (before, after) =>
      across(before, after, history, async (app) => {
        expect(await app.events()).toMatchObject(historyEvents);
        expect(await app.read("holder", slot("oak", 9))).toEqual(ok("ann"));
        expect(await app.read("mine", { who: "ann" })).toMatchObject(
          ok([slot("ash", 12), slot("oak", 9)]),
        );
        expect(await app.read("free", { room: "oak" })).toEqual(ok(HOURS.filter((h) => h !== 9)));
        expect(await app.send("n1", "claim", by("oak", 9, "bob"))).toMatchObject(
          failed("Taken", { by: "ann" }),
        );
        expect(await app.send("n2", "claim", by("oak", 20, "bob"))).toMatchObject(
          failed("Closed", { hour: 20 }),
        );
        expect(await app.send("n3", "cancel", by("oak", 9, "bob"))).toMatchObject(
          failed("NotYours", { by: "ann" }),
        );
        expect(await app.send("n4", "cancel", by("oak", 11, "bob"))).toMatchObject(
          failed("NotHeld"),
        );
        expect(await app.send("n5", "claim", by("oak", 11, "bob"))).toMatchObject(
          ok(by("oak", 11, "bob")),
        );
        expect(await app.send("n6", "cancel", by("oak", 9, "ann"))).toMatchObject(
          ok(slot("oak", 9)),
        );
        expect(await app.read("holder", slot("oak", 9))).toEqual(ok(null));
        expect(await app.events()).toMatchObject([
          ...historyEvents,
          claimed("oak", 11, "bob"),
          freed("oak", 9),
        ]);
        await app.reopen();
        expect(await app.events()).toMatchObject([
          ...historyEvents,
          claimed("oak", 11, "bob"),
          freed("oak", 9),
        ]);
        expect(await app.read("mine", { who: "ann" })).toMatchObject(ok([slot("ash", 12)]));
      }),
  },
  {
    name: "a message id answered by the old version gives its first reply from the new one, and nothing new",
    run: async (before, after) => {
      const replies: unknown[] = [];
      await across(
        before,
        after,
        async (app) => {
          replies.push(await app.send("h1", "claim", by("oak", 9, "ann")));
          replies.push(await app.send("h3", "claim", by("oak", 9, "bob")));
          replies.push(await app.send("h6", "cancel", by("oak", 9, "ann")));
        },
        async (app) => {
          expect(await app.send("h1", "claim", by("oak", 9, "ann"))).toEqual(replies[0]);
          expect(await app.send("h3", "claim", by("oak", 9, "bob"))).toEqual(replies[1]);
          expect(await app.send("h6", "cancel", by("oak", 9, "ann"))).toEqual(replies[2]);
          expect(replies[1]).toMatchObject(failed("Taken", { by: "ann" }));
          expect(await app.read("holder", slot("oak", 9))).toEqual(ok(null));
          expect(await app.events()).toMatchObject([claimed("oak", 9, "ann"), freed("oak", 9)]);
          await app.reopen();
          expect(await app.send("h1", "claim", by("oak", 9, "ann"))).toEqual(replies[0]);
          expect(await app.events()).toMatchObject([claimed("oak", 9, "ann"), freed("oak", 9)]);
        },
      );
    },
  },
  {
    name: "wait gives the place in line, waiting again changes nothing, and waiting lists the line",
    run: (before, after) =>
      across(before, after, history, async (app) => {
        expect(await app.read("waiting", slot("oak", 9))).toEqual(ok([]));
        expect(await app.send("w1", "wait", by("oak", 9, "bob"))).toMatchObject(
          ok({ ...slot("oak", 9), position: 1 }),
        );
        expect(await app.send("w2", "wait", by("oak", 9, "cat"))).toMatchObject(
          ok({ ...slot("oak", 9), position: 2 }),
        );
        expect(await app.send("w3", "wait", by("oak", 9, "bob"))).toMatchObject(
          ok({ ...slot("oak", 9), position: 1 }),
        );
        expect(await app.send("w4", "wait", by("oak", 9, "cat"))).toMatchObject(
          ok({ ...slot("oak", 9), position: 2 }),
        );
        expect(await app.send("w2", "wait", by("oak", 9, "cat"))).toMatchObject(
          ok({ ...slot("oak", 9), position: 2 }),
        );
        expect(await app.read("waiting", slot("oak", 9))).toEqual(ok(["bob", "cat"]));
        expect(await app.read("waiting", slot("ash", 12))).toEqual(ok([]));
        expect(await app.read("holder", slot("oak", 9))).toEqual(ok("ann"));
        expect(await app.read("mine", { who: "bob" })).toEqual(ok([]));
        expect(await app.events()).toMatchObject(historyEvents);
      }),
  },
  {
    name: "wait on a free slot is Free, on your own slot Yours, and both change nothing",
    run: (before, after) =>
      across(before, after, history, async (app) => {
        expect(await app.send("w1", "wait", by("oak", 11, "bob"))).toMatchObject(failed("Free"));
        expect(await app.send("w2", "wait", by("oak", 9, "ann"))).toMatchObject(failed("Yours"));
        expect(await app.read("waiting", slot("oak", 11))).toEqual(ok([]));
        expect(await app.read("waiting", slot("oak", 9))).toEqual(ok([]));
        expect(await app.read("holder", slot("oak", 11))).toEqual(ok(null));
        expect(await app.events()).toMatchObject(historyEvents);
      }),
  },
  {
    name: "a cancel with people waiting gives the slot to the first: freed then promoted, no claimed, the rest move up",
    run: (before, after) =>
      across(before, after, history, async (app) => {
        await app.send("w1", "wait", by("oak", 9, "bob"));
        await app.send("w2", "wait", by("oak", 9, "cat"));
        await app.send("w3", "wait", by("oak", 9, "dan"));
        expect(await app.send("c1", "cancel", by("oak", 9, "ann"))).toMatchObject(
          ok(slot("oak", 9)),
        );
        expect(await app.events()).toMatchObject([
          ...historyEvents,
          freed("oak", 9),
          promoted("oak", 9, "bob"),
        ]);
        expect(await app.read("holder", slot("oak", 9))).toEqual(ok("bob"));
        expect(await app.read("mine", { who: "bob" })).toMatchObject(ok([slot("oak", 9)]));
        expect(await app.read("mine", { who: "ann" })).toMatchObject(ok([slot("ash", 12)]));
        expect(await app.read("free", { room: "oak" })).toEqual(ok(HOURS.filter((h) => h !== 9)));
        expect(await app.read("waiting", slot("oak", 9))).toEqual(ok(["cat", "dan"]));
        expect(await app.send("w4", "wait", by("oak", 9, "cat"))).toMatchObject(
          ok({ position: 1 }),
        );
        expect(await app.send("w5", "wait", by("oak", 9, "dan"))).toMatchObject(
          ok({ position: 2 }),
        );
        expect(await app.send("n1", "claim", by("oak", 9, "ann"))).toMatchObject(
          failed("Taken", { by: "bob" }),
        );
      }),
  },
  {
    name: "the winner cancels twice under a new id: NotYours with the new holder, and one promotion only",
    run: (before, after) =>
      across(before, after, history, async (app) => {
        await app.send("w1", "wait", by("oak", 9, "bob"));
        await app.send("w2", "wait", by("oak", 9, "cat"));
        const first = await app.send("c1", "cancel", by("oak", 9, "ann"));
        expect(await app.send("c2", "cancel", by("oak", 9, "ann"))).toMatchObject(
          failed("NotYours", { by: "bob" }),
        );
        expect(await app.send("c1", "cancel", by("oak", 9, "ann"))).toEqual(first);
        expect(await app.read("holder", slot("oak", 9))).toEqual(ok("bob"));
        expect(await app.read("waiting", slot("oak", 9))).toEqual(ok(["cat"]));
        expect(await app.events()).toMatchObject([
          ...historyEvents,
          freed("oak", 9),
          promoted("oak", 9, "bob"),
        ]);
        await app.reopen();
        expect(await app.send("c1", "cancel", by("oak", 9, "ann"))).toEqual(first);
        expect(await app.read("holder", slot("oak", 9))).toEqual(ok("bob"));
        expect(await app.read("waiting", slot("oak", 9))).toEqual(ok(["cat"]));
        expect(await app.events()).toMatchObject([
          ...historyEvents,
          freed("oak", 9),
          promoted("oak", 9, "bob"),
        ]);
      }),
  },
  {
    name: "a cancel with nobody waiting frees the slot, the second cancel under a new id is NotHeld",
    run: (before, after) =>
      across(before, after, history, async (app) => {
        expect(await app.send("c1", "cancel", by("oak", 9, "ann"))).toMatchObject(
          ok(slot("oak", 9)),
        );
        expect(await app.send("c2", "cancel", by("oak", 9, "ann"))).toMatchObject(
          failed("NotHeld"),
        );
        expect(await app.read("holder", slot("oak", 9))).toEqual(ok(null));
        expect(await app.events()).toMatchObject([...historyEvents, freed("oak", 9)]);
      }),
  },
  {
    name: "a person who waits and claims another free slot keeps their place",
    run: (before, after) =>
      across(before, after, history, async (app) => {
        await app.send("w1", "wait", by("oak", 9, "bob"));
        await app.send("w2", "wait", by("oak", 9, "cat"));
        expect(await app.send("n1", "claim", by("oak", 14, "bob"))).toMatchObject(
          ok(by("oak", 14, "bob")),
        );
        expect(await app.read("waiting", slot("oak", 9))).toEqual(ok(["bob", "cat"]));
        await app.send("c1", "cancel", by("oak", 9, "ann"));
        expect(await app.read("holder", slot("oak", 9))).toEqual(ok("bob"));
        expect(await app.read("mine", { who: "bob" })).toMatchObject(
          ok([slot("oak", 9), slot("oak", 14)]),
        );
      }),
  },
  {
    name: "a person in line who cancels gets NotYours and stays in line",
    run: (before, after) =>
      across(before, after, history, async (app) => {
        await app.send("w1", "wait", by("oak", 9, "bob"));
        await app.send("w2", "wait", by("oak", 9, "cat"));
        expect(await app.send("c1", "cancel", by("oak", 9, "bob"))).toMatchObject(
          failed("NotYours", { by: "ann" }),
        );
        expect(await app.read("waiting", slot("oak", 9))).toEqual(ok(["bob", "cat"]));
        expect(await app.read("holder", slot("oak", 9))).toEqual(ok("ann"));
        expect(await app.events()).toMatchObject(historyEvents);
      }),
  },
  {
    name: "the line, the promotion and the replies of wait survive reopen",
    run: (before, after) =>
      across(before, after, history, async (app) => {
        const one = await app.send("w1", "wait", by("oak", 9, "bob"));
        await app.send("w2", "wait", by("oak", 9, "cat"));
        await app.reopen();
        expect(await app.read("waiting", slot("oak", 9))).toEqual(ok(["bob", "cat"]));
        expect(await app.send("w1", "wait", by("oak", 9, "bob"))).toEqual(one);
        expect(await app.events()).toMatchObject(historyEvents);
        await app.send("c1", "cancel", by("oak", 9, "ann"));
        await app.reopen();
        expect(await app.read("holder", slot("oak", 9))).toEqual(ok("bob"));
        expect(await app.read("waiting", slot("oak", 9))).toEqual(ok(["cat"]));
        expect(await app.events()).toMatchObject([
          ...historyEvents,
          freed("oak", 9),
          promoted("oak", 9, "bob"),
        ]);
        expect(await app.send("c2", "cancel", by("oak", 9, "bob"))).toMatchObject(
          ok(slot("oak", 9)),
        );
        expect(await app.read("holder", slot("oak", 9))).toEqual(ok("cat"));
        expect(await app.read("waiting", slot("oak", 9))).toEqual(ok([]));
      }),
  },
];

export const startChecks = (name: string, open: Open): void => {
  describe(`${name}: the starting behavior`, () => {
    for (const check of startList) it(check.name, () => check.run(open));
  });
};

export const changeChecks = (name: string, before: Open, after: Open): void => {
  describe(`${name}: the withheld change`, () => {
    for (const check of changeList) it(check.name, () => check.run(before, after));
  });
};
