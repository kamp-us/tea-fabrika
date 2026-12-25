/** The change under attack on both builds: Brief down, two edits before it hears, a race, a forged place. */
import { mkdirSync } from "node:fs";
import { join } from "node:path";

import { Effect, Fiber, Schema, Scope } from "effect";
import { Rpc, RpcGroup } from "effect/rpc";
import { describe, expect, it } from "vitest";

import * as Store from "../../../../candidates/joined/kalfa/Store.ts";
import { sleep } from "../../../../candidates/joined/test/support.ts";
import { Program, State } from "../../candidate2/kalfa.ts";
import { open as firstC2 } from "../../study/notes/c2/open.ts";
import { play, playAcross } from "../../study/notes/client/run.ts";
import { open as firstRival } from "../../study/notes/rival/open.ts";
import { folder, open as openProgram, rows, said } from "../../test/kit.ts";
import { open as listenC2 } from "../listen/open.ts";
import { open as listenRival } from "../listen/rival/open.ts";
import { Brief, BriefLive, ears as earsC2 } from "./c2/brief.ts";
import { Notebook, NotebookLive } from "./c2/notebook.ts";
import { open as c2 } from "./c2/open.ts";
import * as Listen from "./Listen.ts";
import { brief as rivalBrief, ears as earsRival } from "./rival/brief.ts";
import { notebook as rivalNotebook } from "./rival/notebook.ts";
import { open as rival } from "./rival/open.ts";

/** The two programs by hand, so a test can stop one of them. */
const sides = {
  "candidate 2": {
    open: c2,
    first: firstC2,
    listens: listenC2,
    later: "21",
    ears: earsC2,
    book: (dir: string) => openProgram(dir, Notebook, NotebookLive),
    brief: (dir: string) => openProgram(dir, Brief, BriefLive),
  },
  "the rival": {
    open: rival,
    first: firstRival,
    listens: listenRival,
    later: 'was not opened: the saved value of "model" does not fit',
    ears: earsRival,
    book: (dir: string) => openProgram(dir, rivalNotebook, rivalNotebook.layer),
    brief: (dir: string) => openProgram(dir, rivalBrief, rivalBrief.layer),
  },
};
const pair = (side: (typeof sides)[keyof typeof sides]) => {
  const dir = folder();
  for (const name of ["notebook", "brief"]) mkdirSync(join(dir, name));
  const book = () => side.book(join(dir, "notebook"));
  const brief = async (notebook: Awaited<ReturnType<typeof book>>) => {
    const b = await side.brief(join(dir, "brief"));
    const feed = await b.run(
      Effect.provideService(Listen.open(side.ears, notebook.p, b.p), Scope.Scope, b.scope),
    );
    return { ...b, caughtUp: () => b.run(feed.caughtUp) };
  };
  return { dir, book, brief, inbox: () => rows(join(dir, "brief"), "inbox/p").length };
};
const forged = { at: 1000, index: 0, seal: "x", event: { id: 9, text: "a lie a.ts" } };

for (const [name, side] of Object.entries(sides))
  describe(name, () => {
    it("control: the whole script on the changed build alone", async () => {
      expect((await play(side.open)).first).toBe(null);
    });

    it("an edit while Brief is down is heard once after it opens", async () => {
      const { book, brief, inbox } = pair(side);
      const notebook = await book();
      let b = await brief(notebook);
      await notebook.ask("save", { text: "see a.ts" });
      await b.caughtUp();
      await b.ask("connect", {});
      await b.kill();
      await notebook.ask("edit", { id: 1, text: "see b.ts" });
      b = await brief(notebook);
      await b.caughtUp();
      const count = inbox();
      expect(await b.ask("changed", { path: "a.ts" })).toEqual({ path: "a.ts", notes: [] });
      expect(await b.ask("changed", { path: "b.ts" })).toEqual({ path: "b.ts", notes: [1] });
      await b.kill();
      b = await brief(notebook);
      await b.caughtUp();
      expect(inbox()).toBe(count + 2); // The two `changed`, and no hearing again.
    });

    it("two edits of one note before Brief hears either: both are announced, the last text wins", async () => {
      const { dir, book } = pair(side);
      const notebook = await book();
      await notebook.ask("save", { text: "see a.ts" });
      await notebook.ask("edit", { id: 1, text: "see b.ts" });
      await notebook.ask("edit", { id: 1, text: "see c.ts" });
      await notebook.kill();
      const app = await side.open(dir);
      await app.send("c", "connect", {});
      expect(await app.send("m1", "changed", { path: "b.ts" })).toEqual({
        ok: { path: "b.ts", notes: [] },
      });
      expect(await app.send("m2", "changed", { path: "c.ts" })).toEqual({
        ok: { path: "c.ts", notes: [1] },
      });
      expect((await app.events()).map(({ tag }) => tag)).toEqual([
        "saved",
        "edited",
        "edited",
        "matched",
        "matched",
      ]);
      await app.close();
    });

    it("edits and matches at the same time: each match fits the notes as announced before it", async () => {
      const dir = folder();
      const app = await side.open(dir);
      await app.send("s1", "save", { text: "a.ts" });
      await app.send("s2", "save", { text: "b.ts" });
      await app.send("c", "connect", {});
      const wait: Array<Promise<unknown>> = [];
      for (let n = 0; n < 40; n++) {
        const edit = { id: (n % 2) + 1, text: `${n % 3 === 0 ? "a.ts" : "b.ts"} ${n}` };
        wait.push(app.send(`e${n}`, "edit", edit), app.send(`m${n}`, "changed", { path: "a.ts" }));
        if (n % 8 === 7) await Promise.all(wait.splice(0));
        if (n === 23) await app.reopen();
      }
      // `wrote` in the notebook's own record says what each edit made of its note, in the order they ran.
      const wrote = said(join(dir, "notebook")).flatMap((one) => (one.wrote ? [one.wrote] : []));
      const now = new Map<number, string>();
      let matches = 0;
      for (const { tag, data } of (await app.events()) as any) {
        if (tag !== "matched") {
          const note = wrote.shift();
          expect(note.id).toBe(data.id);
          now.set(note.id, note.text);
          continue;
        }
        matches++;
        const notes = [...now].filter(([, text]) => text.includes("a.ts")).map(([id]) => id);
        expect(data.notes).toEqual(notes);
      }
      expect([matches, wrote.length]).toEqual([40, 0]);
      await app.close();
    });

    it("a forged place is refused, keeps nothing, and Brief still hears", async () => {
      const { dir, book, brief } = pair(side);
      const notebook = await book();
      const b = await brief(notebook);
      expect(await b.how("hear", forged)).toContain("only the feed may send this input");
      await notebook.ask("save", { text: "true a.ts" });
      await b.caughtUp();
      await b.ask("connect", {});
      expect(await b.ask("changed", { path: "a.ts" })).toEqual({ path: "a.ts", notes: [1] });
      // The seals are in the saved record for anyone to read. One read there is over.
      const heard = rows(join(dir, "brief"), "inbox/p").find(
        ({ body }) => body.payload?.seal !== "x",
      )!;
      const { payload } = heard.body;
      expect(payload.seal).toMatch(/:2\.1$/);
      const lies = [
        payload,
        { ...payload, event: forged.event },
        { ...payload, at: 1000 },
        { ...payload, at: 1000, seal: payload.seal.replace(":2.", ":1000.") },
      ];
      for (const lie of lies)
        expect(await b.how("hear", lie)).toContain("only the feed may send this input");
      await notebook.ask("edit", { id: 1, text: "b.ts" });
      await b.caughtUp();
      expect(await b.ask("changed", { path: "a.ts" })).toEqual({ path: "a.ts", notes: [] });
      expect(await b.ask("changed", { path: "b.ts" })).toEqual({ path: "b.ts", notes: [1] });
    });

    it("one who stops waiting for the feed takes nothing from it", async () => {
      const { dir, book } = pair(side);
      const notebook = await book();
      const b = await side.brief(join(dir, "brief"));
      // Each message is taken in, and its step runs 40 ms later, also when its sender has gone.
      const slow = {
        ...b.p,
        send: (...all: Parameters<typeof b.p.send>) =>
          Effect.flatMap(
            Effect.forkDetach(Effect.delay(b.p.send(...all), "40 millis")),
            Fiber.join,
          ),
      } as typeof b.p;
      const feed = await b.run(
        Effect.provideService(Listen.open(side.ears, notebook.p, slow), Scope.Scope, b.scope),
      );
      await notebook.ask("save", { text: "a.ts" });
      await b.run(Effect.timeoutOption(feed.caughtUp, "20 millis"));
      await sleep(100); // The step ran after the wait was cut off, and nobody had sent the message again.
      await b.run(feed.caughtUp);
      expect(await b.ask("connect", {})).toEqual({ heard: 1 });
    });

    it("a hearing that a killed run left in the inbox is refused, and the feed brings the event again", async () => {
      const { dir, book, brief } = pair(side);
      const notebook = await book();
      await (await side.brief(join(dir, "brief"))).kill();
      await notebook.ask("save", { text: "a.ts" });
      // Another process on Brief's ledger puts the message in Brief's inbox while Brief is down.
      const other = await openProgram(join(dir, "brief"), Notebook, NotebookLive, "other");
      const event = { id: 1, text: "a.ts" };
      const payload = { at: 2, index: 1, seal: "an-older-run:2.1", event };
      const store = await other.run(Store.make("p", Store.defaults) as Effect.Effect<Store.Store>);
      await other.run(
        store.accept(
          "in:left",
          "input",
          { input: "hear", payload },
          () => false,
        ) as Effect.Effect<any>,
      );
      const b = await brief(notebook);
      await b.caughtUp();
      expect(await b.ask("connect", {})).toEqual({ heard: 1 });
      const ends = rows(join(dir, "brief"), "steps/p").map(({ type }) => type);
      // Two opens, the refused hearing, the true one, and `connect`.
      expect(ends).toEqual(["opened", "opened", "failed", "step", "step"]);
    });

    it("control for `retell`: the builds of `listen/` on a first build's record", async () => {
      const across = (n: number) =>
        playAcross(side.first, side.listens, n).then(
          ({ first }) => first,
          (error) => String(error),
        );
      // Two notes were saved before the swap. `connect` (move 11) must know them, and answers `heard: 0`.
      expect(await across(3)).toBe(11);
      // Brief had run before the swap. Candidate 2 opens and goes wrong later. The rival refuses to open.
      expect(String(await across(13))).toContain(side.later);
    });
  });

describe("the feed itself", () => {
  it("an event whose saved form is not its value, such as a date, is heard", async () => {
    const Rang = Schema.Struct({ when: Schema.Date });
    const Bell = Program.make("bell", {
      inputs: RpcGroup.make(Rpc.make("ring", { payload: {} })),
      events: { rang: Rang },
    });
    const Ear = Program.make("ear", {
      inputs: RpcGroup.make(Rpc.make("hear", { payload: Listen.heard(Rang) })),
      outputs: { ears: Listen.Place },
    });
    const dir = folder();
    for (const one of ["bell", "ear"]) mkdirSync(join(dir, one));
    const bell = await openProgram(
      join(dir, "bell"),
      Bell,
      Bell.toLayer(
        Effect.succeed({
          outputs: {},
          reads: {},
          inputs: { ring: () => Bell.emit("rang", { when: new Date(0) }) },
        }),
      ),
    );
    const ear = await openProgram(
      join(dir, "ear"),
      Ear,
      Ear.toLayer(
        Effect.gen(function* () {
          const at = yield* Listen.place("bell");
          return {
            outputs: { ears: State.get(at) },
            reads: {},
            inputs: {
              hear: ({ at: step, index, seal }) =>
                Listen.take(at, { at: step, index, seal }, Effect.void),
            },
          };
        }),
      ),
    );
    await bell.ask("ring");
    const ears = Listen.hears<typeof Bell, typeof Ear>()({
      name: "bell",
      event: "rang",
      input: "hear",
      place: "ears",
    });
    const feed = await ear.run(
      Effect.provideService(Listen.open(ears, bell.p, ear.p), Scope.Scope, ear.scope),
    );
    await ear.run(feed.caughtUp);
    expect(await ear.read("ears")).toEqual({ at: 2, index: 0 });
  });
});
