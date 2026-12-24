import { Process, Program, State, Tool } from "@kalfa/program";
import { Effect, Schema } from "effect";
import { describe, expect, it } from "vitest";
import { join } from "node:path";

import * as App from "../host/app.ts";
import * as Disk from "../host/disk.ts";
import * as Brief from "../programs/brief.fab.ts";
import * as Notes from "../programs/notes-undo.fab.ts";
import * as Watch from "../programs/watch-full.fab.ts";
import { folder, one, program, rows, saved, services, sleep, until } from "./support.ts";

const Empty = Schema.Struct({});
const host = (answer: () => ReadonlyArray<{ path: string; change: string }>, asked = { n: 0 }) =>
  services([Watch.Worktree, { contract: Watch.changes, call: () => Effect.sync(() => (asked.n++, answer())) }]);

describe("T11 a slow step", () => {
  it("a step that waits at the host holds every later input: each is taken into the inbox at once, and handled after it", async () => {
    const dir = folder();
    let go!: () => void;
    const gate = new Promise<void>((resolve) => (go = resolve));
    const order: Array<string> = [];
    const p = await one(dir, program("p", { slow: Empty, quick: Empty }, {}, () => ({
      inputs: {
        slow: () => Effect.andThen(Effect.promise(() => gate), Effect.sync(() => order.push("slow"))),
        quick: () => Effect.sync(() => void order.push("quick")),
      },
    })));
    await p.post("slow");
    await p.post("quick"); // The sender has its answer: the message is kept.
    await sleep(100);
    expect(order).toEqual([]);
    go();
    await until(() => order.length === 2);
    expect(order).toEqual(["slow", "quick"]);
  });

  it("a deferred tool lets go of the process: the step ends, others run, and the answer is a later step, after a restart too", async () => {
    const dir = folder();
    let token: any;
    const ask = Tool.deferred("scan", {
      parameters: Empty,
      success: Schema.Array(Schema.String),
      execute: (_, _key, given) => Effect.sync(() => void (token = given)),
    });
    const seen = State.make("seen", { schema: Schema.Array(Schema.String), defaultValue: () => [] });
    const pair = program("p", { scan: Empty, quick: Empty, scanned: ask.answer }, {}, () => ({
      inputs: {
        scan: () => ask({}),
        quick: () => seen.update((all) => [...all, "quick"]),
        scanned: ({ result }) =>
          seen.update((all) => [...all, ...(result._tag === "success" ? result.value : ["no answer"])]),
      },
    }));
    let p = await one(dir, pair);
    await p.tell("scan");
    await p.tell("quick");
    expect(saved(dir).seen).toEqual(["quick"]);
    await p.kill();
    p = await one(dir, pair);
    const answer = Tool.succeed(token, ["a.ts"]);
    await p.post("scanned", answer, "answer");
    await until(() => saved(dir).seen.length === 2);
    expect(saved(dir).seen).toEqual(["quick", "a.ts"]);
    // The same answer under another id is taken once: the token was used.
    await p.post("scanned", answer, "answer-again");
    await p.tell("quick");
    expect(saved(dir).seen).toEqual(["quick", "a.ts", "quick"]);
  });
});

describe("T12 every so often, across a restart", () => {
  const args = { folder: "repo", every: 150 };
  it("tells each change once, sets the next round in the same step, and goes on after a restart with no repeat and no loss", async () => {
    const dir = folder();
    let answer = [{ path: "a", change: "1" }];
    const asked = { n: 0 };
    let p = await one(dir, Watch, { args, services: host(() => answer, asked) });
    await until(async () => (await p.said()).length === 1 && asked.n >= 2);
    await p.kill();
    answer = [{ path: "a", change: "1" }, { path: "b", change: "1" }];
    p = await one(dir, Watch, { args, services: host(() => answer, asked) });
    await until(async () => (await p.said()).length === 2);
    const now = asked.n;
    await until(() => asked.n >= now + 2);
    expect((await p.said()).map((event) => event.changed.path)).toEqual(["a", "b"]);
  });

  it("a round that fell due while the process was down runs once at the next start, however many were missed", async () => {
    const dir = folder();
    const asked = { n: 0 };
    let p = await one(dir, Watch, { args: { ...args, every: 400 }, services: host(() => [], asked) });
    await p.kill();
    await sleep(1300);
    expect(asked.n).toBe(0);
    p = await one(dir, Watch, { args: { ...args, every: 400 }, services: host(() => [], asked) });
    await sleep(200);
    expect(asked.n).toBe(1);
  });

  it("the wait counts from the end of a round, so rounds drift: a round never overlaps the one before it", async () => {
    const dir = folder();
    const at: Array<number> = [];
    const slow = services([
      Watch.Worktree,
      { contract: Watch.changes, call: () => Effect.andThen(Effect.sync(() => at.push(Date.now())), Effect.as(Effect.sleep("100 millis"), [])) },
    ]);
    await one(dir, Watch, { args, services: slow });
    await until(() => at.length >= 3);
    expect(at[2]! - at[1]!).toBeGreaterThanOrEqual(245);
  });
});

describe("connections", () => {
  const world = (dir: string, brief: App.Start["program"], notes: App.Start["program"]) =>
    App.open(Disk.open(join(dir, "ledger.db")), {
      programs: [brief, notes],
      start: [{ name: "today", program: brief }, { name: "mine", program: notes }],
      connections: [{ from: "mine", event: "found", to: "today", input: "heard", map: ({ text, notes }) => ({ text, notes }) }],
    });

  it("a message whose carrier died is carried by the next copy: the sender's saved step is the only record it needs", async () => {
    const dir = folder();
    const [brief, notes] = [App.load(Brief), App.load(Notes)];
    let app = await world(dir, brief, notes);
    await app.send("mine", "s", { _tag: "save", data: { text: "readme.md" } });
    await app.send("mine", "f", { _tag: "find", data: { text: "" } });
    await app.kill(); // before anything was carried
    expect(rows(dir, "inbox/today")).toEqual([]);
    app = await world(dir, brief, notes);
    await app.settle();
    await app.settle();
    expect(rows(dir, "inbox/today").length).toBe(1);
    expect(saved(dir, "today").notes.length).toBe(1);
    await app.kill();
  });

  it("a receiver that ended for good refuses the message at the append: nothing is dropped in silence, and the event stays with its sender", async () => {
    const dir = folder();
    const [brief, notes] = [App.load(Brief), App.load(Notes)];
    const app = await world(dir, brief, notes);
    await app.run(app.service.terminateChild(Process.Name.make("today"), { id: "stop" }) as Effect.Effect<void>);
    await app.send("mine", "f", { _tag: "find", data: { text: "" } });
    await expect(app.settle()).rejects.toMatchObject({ _tag: "NoProcess" });
    expect((await app.events("mine")).length).toBe(1);
    await app.kill();
  });
});
