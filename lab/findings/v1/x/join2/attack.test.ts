/** The joined kernel with the message id, attacked in the pairs that nobody had run. */
import { cpSync } from "node:fs";

import { Effect, Exit, Schema } from "effect";
import { afterEach, describe, expect, it } from "vitest";

import { closeAll, folder, open, rows, sleep, until } from "../../w-doors/kit.ts";
import { Joined2, NoThing, reset, room, test } from "./room.ts";

afterEach(async () => {
  await closeAll();
  reset();
});
const start = (dir: string, made = room()) => open(Joined2, dir, made.Room, made.RoomLive);
type P = Awaited<ReturnType<typeof start>>;
const replay = (p: P, place: number): Promise<any> => p.run(p.p.replay(place));
const things = (p: P): Promise<any> => p.run(p.p.view("things"));
const failure = (exit: Exit.Exit<unknown, unknown>) =>
  Exit.isFailure(exit) ? exit.cause.reasons.map((reason: any) => reason.error ?? reason) : [];

describe("control: a step reads its message's id, its place and its time", () => {
  it("the same id again, also after a reopen, runs nothing and gives the same thing", async () => {
    const dir = folder();
    let p = await start(dir);
    const before = Date.now();
    expect(await p.how("add", { text: "a" }, "m1")).toBe('ok "in:m1/0"');
    expect(test.seen).toMatchObject([{ id: "in:m1", at: 1 }]);
    expect(test.seen[0]!.time).toBeGreaterThanOrEqual(before);
    expect(await p.how("add", { text: "a" }, "m1")).toBe('ok "in:m1/0"');
    await p.kill();
    p = await start(dir);
    expect(await p.how("add", { text: "a" }, "m1")).toBe('ok "in:m1/0"');
    expect(test.seen).toHaveLength(1);
  });
});

describe("a refused step and its replay by a person", () => {
  it("both see the same id and the same time, and two different places", async () => {
    const dir = folder();
    let p = await start(dir);
    test.bug = true;
    expect(await p.how("add", { text: "a" }, "m1")).toBe("refused: died");
    expect(await things(p)).toEqual([]);
    await p.kill();
    await sleep(30);
    test.bug = false;
    p = await start(dir);
    expect(await replay(p, 1)).toMatchObject({ _tag: "step", cursor: 2, reply: "in:m1/0" });
    const [first, second] = test.seen;
    expect(second).toEqual({ id: "in:m1", at: 2, time: first!.time });
    expect(first!.at).toBe(1);
    expect(await things(p)).toEqual([{ id: "in:m1/0", text: "a" }]);
  });

  it("a replay that dies too is replayed by its own place, and the id is still the first message's", async () => {
    const p = await start(folder());
    test.bug = true;
    await p.how("add", { text: "a" }, "m1");
    expect(await replay(p, 1)).toMatchObject({ _tag: "refused", cursor: 2 });
    test.bug = false;
    expect(await replay(p, 2)).toMatchObject({ _tag: "step", cursor: 3, reply: "in:m1/0" });
    // No place gives a second thing: each was replayed once, and the good one cannot be.
    expect(await replay(p, 1)).toMatchObject({ _tag: "refused", cursor: 2 });
    expect(await replay(p, 3)).toMatchObject({ _tag: "refused", reason: "nothing to replay" });
    expect(await things(p)).toHaveLength(1);
    expect(test.seen.map(({ at, id }) => [id, at])).toEqual([
      ["in:m1", 1],
      ["in:m1", 2],
      ["in:m1", 3],
    ]);
  });

  it("replayed in a preview and in the original, the thing has one id, at two places", async () => {
    const dir = folder();
    let p = await start(dir);
    test.bug = true;
    await p.how("add", { text: "a" }, "m1");
    test.bug = false;
    await p.kill();
    const copy = folder();
    cpSync(dir, copy, { recursive: true });
    p = await start(dir);
    const preview = await start(copy);
    await p.how("add", { text: "b" }, "m2");
    expect((await replay(preview, 1)).reply).toBe("in:m1/0");
    expect((await replay(p, 1)).reply).toBe("in:m1/0");
    expect(test.seen.filter(({ id }) => id === "in:m1").map(({ at }) => at)).toEqual([1, 2, 3]);
  });

  it("smallest counterexample: the sender is told `refused` for good, though the replay ran", async () => {
    const dir = folder();
    let p = await start(dir);
    test.bug = true;
    await p.how("add", { text: "a" }, "m1");
    test.bug = false;
    expect((await replay(p, 1)).reply).toBe("in:m1/0");
    expect(await p.how("add", { text: "a" }, "m1")).toBe("refused: died");
    await p.kill();
    p = await start(dir);
    expect(await p.how("add", { text: "a" }, "m1")).toBe("refused: died");
    // So a sender that believes it sends the text under a new id, and the thing is there twice.
    expect(await p.how("add", { text: "a" }, "m2")).toBe('ok "in:m2/0"');
    expect(await things(p)).toEqual([
      { id: "in:m1/0", text: "a" },
      { id: "in:m2/0", text: "a" },
    ]);
  });
  it.fails("wanted: after a good replay the old id gives the replay's answer", async () => {
    const p = await start(folder());
    test.bug = true;
    await p.how("add", { text: "a" }, "m1");
    test.bug = false;
    await replay(p, 1);
    expect(await p.how("add", { text: "a" }, "m1")).toBe('ok "in:m1/0"');
  });

  it("after new code: a dead message of a renamed input replays", async () => {
    const dir = folder();
    let p = await start(dir);
    test.bug = true;
    await p.how("add", { text: "a" }, "m1");
    test.bug = false;
    await p.kill();
    p = await start(dir, room("put"));
    expect((await replay(p, 1)).reply).toBe("in:m1/0");
  });
});

describe("a kill in the middle of a step, and a reopen", () => {
  it("the step runs again with the same id, place and time", async () => {
    const dir = folder();
    let p = await start(dir);
    // A real kill: the disk is gone while the step runs, so nothing of it is kept.
    test.hook = () => void p.kill();
    void p.post("add", { text: "a" }, "m1").catch(() => {});
    await until(() => test.seen.length === 1);
    test.hook = () => {};
    await sleep(40);
    p = await start(dir);
    expect(await p.how("add", { text: "a" }, "m1")).toBe('ok "in:m1/0"');
    expect(test.seen).toHaveLength(2);
    expect(test.seen[1]).toEqual(test.seen[0]);
    expect(await things(p)).toHaveLength(1);
  });

  it("a replay that is killed runs again by itself, with the same id, place and time", async () => {
    const dir = folder();
    let p = await start(dir);
    test.bug = true;
    await p.how("add", { text: "a" }, "m1");
    test.bug = false;
    test.hook = () => void p.kill();
    void replay(p, 1).catch(() => {});
    await until(() => test.seen.length === 2);
    test.hook = () => {};
    await sleep(40);
    p = await start(dir);
    await until(() => test.seen.length === 3);
    expect(test.seen[2]).toEqual(test.seen[1]);
    expect(test.seen[2]).toMatchObject({ id: "in:m1", at: 2, time: test.seen[0]!.time });
    expect((await replay(p, 1)).reply).toBe("in:m1/0");
    expect(await things(p)).toHaveLength(1);
  });
});

describe("the step of an answer from outside", () => {
  const deadAnswer = async (dir: string) => {
    const p = await start(dir);
    test.bug = true;
    await p.how("ask", { text: "a" }, "m1");
    await until(() => test.seen.length === 1);
    await until(async () => (await p.requests())[0]?.stuck !== undefined);
    test.bug = false;
    await sleep(30);
    return p;
  };

  it("smallest counterexample: a dead answer has two mends, and they give two ids and two times", async () => {
    const byReplay = await deadAnswer(folder());
    expect(test.seen[0]).toMatchObject({ id: "answer:1.0", at: 2 });
    expect(await replay(byReplay, 2)).toMatchObject({ _tag: "step" });
    expect(test.seen[1]).toEqual({ ...test.seen[0]!, at: 3 });
    expect(await byReplay.requests()).toEqual([]);
    reset();
    const byRetry = await deadAnswer(folder());
    await byRetry.retry("1.0");
    await until(() => test.seen.length === 2);
    // `retry` is a message of its own: another id each time, and the host's clock.
    expect(test.seen[1]!.id).toMatch(/^retry:/);
    expect(test.seen[1]!.time).toBeGreaterThanOrEqual(test.seen[0]!.time + 25);
  });

  it("both mends, one after the other, make one thing", async () => {
    const p = await deadAnswer(folder());
    await replay(p, 2);
    await p.retry("1.0");
    await p.how("add", { text: "later" }, "m9");
    expect(await things(p)).toHaveLength(2);
    reset();
    const q = await deadAnswer(folder());
    await q.retry("1.0");
    await q.how("add", { text: "later" }, "m9");
    await replay(q, 2);
    expect(await things(q)).toHaveLength(2);
  });

  it("smallest counterexample: a preview and the original hand one id to two different things", async () => {
    const dir = folder();
    const copy = folder();
    const p = await start(dir);
    const preview = await start(copy);
    await p.how("ask", { text: "tea" }, crypto.randomUUID());
    await preview.how("ask", { text: "coffee" }, crypto.randomUUID());
    await until(async () => (await things(p)).length + (await things(preview)).length === 2);
    expect(await things(p)).toEqual([{ id: "answer:1.0/0", text: "tea" }]);
    expect(await things(preview)).toEqual([{ id: "answer:1.0/0", text: "coffee" }]);
  });
});

describe("the id that the kernel gives to outside work, in a copy (the kernel as it is, no patch)", () => {
  it("smallest counterexample: a copy and the original ask for two jobs under one id", async () => {
    const dir = folder();
    let p = await start(dir);
    await p.how("add", { text: "a" }, "m1");
    await p.kill();
    const copy = folder();
    cpSync(dir, copy, { recursive: true });
    p = await start(dir);
    const preview = await start(copy);
    await p.how("ask", { text: "tea" }, crypto.randomUUID());
    await preview.how("ask", { text: "coffee" }, crypto.randomUUID());
    await until(() => test.work.length === 2);
    const ids = test.work.map((line) => line.split(" ")[0]);
    expect(test.work.map((line) => line.split(" ")[1]).toSorted()).toEqual(["coffee", "tea"]);
    expect(ids[0]).toBe(ids[1]);
  });
});

describe("a reply that no longer reads, with a replay", () => {
  it("smallest counterexample: `outdated` is a refusal, but its step was kept", async () => {
    const dir = folder();
    let p = await start(dir);
    await p.how("add", { text: "a" }, "m1");
    test.bug = true;
    await p.how("add", { text: "b" }, "m2");
    test.bug = false;
    expect((await replay(p, 2)).reply).toBe("in:m2/0");
    await p.kill();
    p = await start(dir, room("add", Schema.Struct({ id: Schema.String })));
    expect(await p.how("add", { text: "a" }, "m1")).toBe("refused: outdated");
    // `StepRefused` says "nothing of it is kept". This one was kept.
    expect(await things(p)).toHaveLength(2);
    // It is no dead message, so a person cannot replay it, and asking again for the good replay gives the raw record.
    expect(await replay(p, 1)).toMatchObject({ reason: "nothing to replay" });
    expect((await replay(p, 2)).reply).toBe("in:m2/0");
  });
});

describe("a view that fails with a declared failure", () => {
  it("from outside: the failure comes through, nothing is on record, and the process goes on", async () => {
    const dir = folder();
    const p = await start(dir);
    const exit: any = await p.run(Effect.exit(p.p.view("first")));
    expect(failure(exit)).toEqual([new NoThing({ id: "in:first/0" })]);
    expect(rows(dir, "steps/p").filter(({ type }) => type !== "opened")).toEqual([]);
    await p.how("add", { text: "a" }, "first");
    expect(await p.view("first")).toBe('ok "a"');
  });

  it("in a step: the write before it is taken back, the failure is kept, and it is not replayed", async () => {
    const dir = folder();
    let p = await start(dir);
    const need = (id: string) =>
      p
        .run(Effect.exit(p.p.send("need", { id: "x" }, { id })))
        .then((exit) => failure(exit as any));
    expect(await need("n1")).toEqual([new NoThing({ id: "x" })]);
    expect(await things(p)).toEqual([]);
    expect(await replay(p, 1)).toMatchObject({ reason: "nothing to replay" });
    await p.kill();
    p = await start(dir);
    expect(await need("n1")).toEqual([new NoThing({ id: "x" })]);
  });
});
