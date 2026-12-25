/**
 * CANDIDATE 3: the old attack (`../../w-attack/attack.test.ts`), run again. A title that says CURED was BROKE there.
 * A title that still says BROKE stands.
 *
 * The attack on candidate 2. Each case is named in `LOG.md`. A test asserts what was SEEN, so a break is a passing test. */
import { afterEach, describe, expect, it } from "vitest";

import { flat, folder, open, rows } from "../../test/kit.ts";
import { Vault, vaultLayer } from "../guards.ts";
import { Bank, BankLive } from "../pages.ts";
import {
  both,
  bothTurned,
  fault,
  Gate,
  gateLayer,
  GateNext,
  gateNextLayer,
  mode,
  Probe,
  probeLayer,
} from "../probe.ts";

afterEach(() => {
  fault.die = false;
  mode.how = "pass";
});
const start = async (dir: string, program: any, layer: any) => {
  const p = await open(dir, program, layer);
  return {
    ...p,
    query: (tag: string, payload: unknown) =>
      // Candidate 3: a read's answer is `Ok` or `Failed`. The typed client unwraps it. This old helper does it by hand.
      (p.run((p.p.view as any)(`read:${tag}`, payload)) as Promise<any>).then((answer) =>
        answer._tag === "Ok" ? answer.value : answer,
      ),
  };
};
type Told = { name: string; away: boolean; before: string; after: string };
const last = async (p: { read: (o: string) => Promise<any> }, output = "told") =>
  ((await p.read(output)) as Array<Told>).at(-1)!;

describe("Fold: the value before a step", () => {
  it("F0 control: a list that grows. `before` and `after` are right and `away` is never true", async () => {
    const p = await start(folder(), Probe, probeLayer);
    await p.ask("add", { n: 1 });
    await p.ask("add", { n: 2 });
    const told = (await p.read("told")) as Array<Told>;
    expect(told.map(({ away }) => away)).toEqual([false, false]);
    expect(JSON.parse(told[1]!.before).list).toEqual([1]);
    expect(JSON.parse(told[1]!.after).list).toEqual([1, 2]);
    await p.kill();
  });

  it("F1 CURED: a removed key. `put a`, `put b`, `drop a`: the fold is not told `away`", async () => {
    const p = await start(folder(), Probe, probeLayer);
    await p.ask("put", { key: "a", value: 1 });
    await p.ask("put", { key: "b", value: 2 });
    await p.ask("drop", { key: "a" });
    const told = await last(p);
    expect(JSON.parse(told.before).obj).toEqual({ a: 1, b: 2 });
    // expect(told.before).toContain(`"obj":{"b":2,"a":1}`); // the key came back at the end
    expect(told.away).toBe(false);
    await p.kill();
  });

  it("F2 CURED: a state whose saved form is not its type. `before` and `after` are both the type, and `away` is false", async () => {
    const p = await start(folder(), Probe, probeLayer);
    await p.ask("tick", { n: 3 });
    await p.ask("tick", { n: 5 });
    const told = await last(p);
    expect(JSON.parse(told.after).when).toBe(5);
    expect(JSON.parse(told.before).when).toBe(3);
    expect(told.away).toBe(false);
    await p.kill();
  });

  it("F3 HELD: a first write after a step that changed nothing. `before` is the first value and `away` is false", async () => {
    const p = await start(folder(), Probe, probeLayer);
    await p.ask("noop");
    await p.ask("add", { n: 1 });
    const told = await last(p);
    expect(JSON.parse(told.before).list).toEqual([]);
    expect(JSON.parse(told.after).list).toEqual([1]);
    expect(told.away).toBe(false);
    await p.kill();
  });

  it("F3b HELD: a first write on the first step of a process. The fold reads `before` as the first value", async () => {
    const p = await start(folder(), Probe, probeLayer);
    await p.ask("add", { n: 4 });
    expect([await p.read("sum"), await p.read("sumBehind")]).toEqual([4, false]);
    await p.kill();
  });

  it("F3c: a handler that only READS a state nobody wrote. What the fold is told", async () => {
    const dir = folder();
    const p = await start(dir, Probe, probeLayer);
    await p.ask("peek");
    await p.ask("peek");
    const told = (await p.read("told")) as Array<Told & { changed: Array<string> }>;
    expect(told.map(({ away, before, changed }) => ({ away, before, changed }))).toMatchSnapshot();
    await p.kill();
  });

  it("F4 CURED IN PART: a fold that throws and is mended. `fresh` is false while it is behind. This probe's fold does not look at `away`, so its value is still wrong after the mend", async () => {
    const dir = folder();
    let p = await start(dir, Probe, probeLayer);
    await p.ask("noop"); // so that the list has a value on record and F3b is not in play
    await p.ask("add", { n: 0 });
    await p.ask("add", { n: 1 });
    fault.die = true;
    await p.ask("add", { n: 10 });
    expect([await p.read("sum"), await p.read("sumBehind"), await p.read("sumFresh")]).toEqual([
      1,
      true,
      false, // fresh no longer lies
    ]);
    fault.die = false;
    await p.ask("add", { n: 100 });
    expect([await p.read("sum"), await p.read("sumBehind"), await p.read("sumFresh")]).toEqual([
      101,
      false,
      true,
    ]);
    expect(await p.read("list")).toEqual([0, 1, 10, 100]); // the true sum is 111
    await p.kill();
    p = await start(dir, Probe, probeLayer);
    await p.ask("add", { n: 1000 });
    expect([await p.read("sum"), await p.read("sumBehind"), await p.read("sumFresh")]).toEqual([
      1101,
      false,
      true,
    ]);
    await p.kill();
  });

  it("F5 BROKE: a read that becomes a write. A step that changed nothing puts on record the first value of every state a fold is over, and each fold's own state. A page with no fold keeps nothing for such states", async () => {
    const dir = folder();
    const p = await start(dir, Probe, probeLayer);
    await p.ask("noop");
    await p.ask("noop");
    const names = (at: string, id = "p") =>
      rows(at, `steps/${id}`)
        .filter(({ type }) => type !== "opened")
        .map(({ body }) =>
          ((body.changes ?? []) as Array<{ state: string }>).map(({ state }) => state).toSorted(),
        );
    expect(names(dir)[0]).toEqual(["list", "obj", "sum/fold", "told/fold", "told2/fold", "when"]);
    // `told` grows on each step by design. `sum` does not change, so the second step writes no more for it.
    expect(names(dir)[1]).toEqual(["told/fold", "told2/fold"]);
    await p.kill();
    // Control: a page with no fold. A refused save keeps no state, and a good one keeps the list alone, not `tries`.
    const plain = folder();
    const g = await start(plain, Gate, gateLayer);
    await g.ask("save", { n: 2 });
    expect(names(plain)[0]).toEqual(["list"]);
    await g.kill();
  });

  it("F6 HELD: two folds over the same states are told the same", async () => {
    const p = await start(folder(), Probe, probeLayer);
    await p.ask("put", { key: "a", value: 1 });
    await p.ask("add", { n: 1 });
    await p.ask("drop", { key: "a" });
    expect(await p.read("told2")).toEqual(await p.read("told"));
    await p.kill();
  });
});

describe("guards: what a middleware may do inside the step", () => {
  it("G0 control: a check that passes runs the handler once", async () => {
    const p = await start(folder(), Gate, gateLayer);
    expect(await p.ask("save", { n: 2 })).toBe(2);
    expect(await p.read("list")).toEqual([2]);
    await p.kill();
  });

  it("G1 HELD: a check that writes and then refuses keeps nothing", async () => {
    const dir = folder();
    const p = await start(dir, Gate, gateLayer);
    mode.how = "writeThenRefuse";
    expect(await p.how("save", { n: 2 })).toContain(`"Denied"`);
    expect([await p.read("tries"), await p.read("list")]).toEqual([0, []]);
    await p.kill();
  });

  it("G2 CURED: a check that runs the handler twice makes the step die. Nothing is kept", async () => {
    const dir = folder();
    const p = await start(dir, Gate, gateLayer);
    mode.how = "twice";
    expect(await p.how("save", { n: 2 })).toContain("was run twice in one step");
    expect(await p.read("list")).toEqual([]);
    await p.kill();
  });

  it("G3 BROKE: a check can swallow the handler's declared failure. The caller sees a success, and the record keeps it", async () => {
    const dir = folder();
    let p = await start(dir, Gate, gateLayer);
    mode.how = "swallow";
    expect(await p.ask("save", { n: 3 }, "m")).toBe(-1);
    await p.kill();
    mode.how = "pass";
    p = await start(dir, Gate, gateLayer);
    expect(await p.ask("save", { n: 3 }, "m")).toBe(-1); // the same message, replayed
    expect(await p.how("save", { n: 3 }, "m2")).toContain(`"Odd"`);
    await p.kill();
  });

  it("G3b: a swallowed failure turned into a value that does not fit the success schema", async () => {
    const p = await start(folder(), Gate, gateLayer);
    mode.how = "swallowBad";
    const how = await p.how("save", { n: 3 });
    expect(how).toMatchSnapshot();
    mode.how = "pass";
    expect(await p.how("save", { n: 4 })).toMatchSnapshot();
    await p.kill();
  });

  it("G4 HELD: a denied message stays denied after a kill and a reopen, with the lock off by then", async () => {
    const dir = folder();
    let p = await open(dir, Vault, vaultLayer());
    await p.ask("lock", { on: true });
    expect(await p.how("save", { text: "b" }, "m")).toContain(`"Denied"`);
    await p.ask("lock", { on: false });
    await p.kill();
    p = await open(dir, Vault, vaultLayer());
    expect(await p.how("save", { text: "b" }, "m")).toContain(`"Denied"`);
    expect(await p.read("notes")).toEqual([]);
    expect(await p.ask("save", { text: "b" }, "m2")).toMatchObject({ id: 1 });
    await p.kill();
  });
});

describe("the contract", () => {
  it("M1 BROKE: two libraries that both give `undo`. `merge` keeps the last, with no error, and the order of the merge picks the payload", () => {
    expect([...both.requests.keys()]).toEqual(["undo", "redo"]);
    expect(flat((both.requests.get("undo") as any).payloadSchema.ast).includes("edit")).toBe(true);
    expect(flat((bothTurned.requests.get("undo") as any).payloadSchema.ast).includes("steps")).toBe(
      true,
    );
  });
});

describe("a contract that changes with a record saved", () => {
  it("M2: the answer was a number, the next version says text. The old message, a new message, and the open", async () => {
    const dir = folder();
    let p = await start(dir, Gate, gateLayer);
    expect(await p.ask("save", { n: 2 }, "m")).toBe(2);
    await p.kill();
    const seen = await start(dir, GateNext, gateNextLayer).then(
      async (next) => {
        p = next;
        const out = {
          opened: true,
          old: await p.how("save", { n: 2 }, "m"),
          fresh: await p.how("save", { n: 4 }, "m2"),
          list: await p.tryRead("list"),
        };
        await p.kill();
        return out;
      },
      (error) => ({ opened: false, why: flat(error).slice(0, 300) }),
    );
    expect(seen).toMatchSnapshot();
  });
});

describe("Undo over a family", () => {
  const two = async (a: string, b: string) => {
    const dir = folder();
    let p = await start(dir, Bank, BankLive);
    await p.ask("open", { id: a, amount: 100 });
    await p.ask("open", { id: b, amount: 0 });
    await p.ask("transfer", { from: a, to: b, amount: 30 });
    const button = await p.read("nextUndo");
    await p.kill();
    p = await start(dir, Bank, BankLive);
    const undone = await p.how("undo", { edit: button.edit });
    const after = [await p.query("balance", { id: a }), await p.query("balance", { id: b })];
    await p.kill();
    p = await start(dir, Bank, BankLive);
    const redo = await p.read("nextRedo");
    const redone = redo._tag === "Ready" ? await p.how("redo", { edit: redo.edit }) : flat(redo);
    const again = [await p.query("balance", { id: a }), await p.query("balance", { id: b })];
    await p.kill();
    return { button: button._tag, undone, after, redone, again };
  };
  const good = {
    button: "Ready",
    undone: expect.stringContaining("undone"),
    after: [100, 0],
    redone: expect.stringContaining("redone"),
    again: [70, 30],
  };
  it("U0 control and U2: plain keys, undo after a reopen, redo after another", async () => {
    expect(await two("a", "b")).toEqual(good);
  });
  it("U3: one step over a plain state and a family member is taken back whole after a reopen, and put again", async () => {
    const dir = folder();
    let p = await start(dir, Bank, BankLive);
    await p.ask("open", { id: "a", amount: 100 });
    const button = await p.read("nextUndo");
    await p.kill();
    p = await start(dir, Bank, BankLive);
    const undone = await p.how("undo", { edit: button.edit });
    const mid = [await p.read("total"), await p.query("balance", { id: "a" })];
    // `ids` went back too: a transfer from `a` now finds no account.
    const gone = await p.how("transfer", { from: "a", to: "a", amount: 1 });
    const redo = await p.read("nextRedo");
    const redone = redo._tag === "Ready" ? await p.how("redo", { edit: redo.edit }) : flat(redo);
    const end = [await p.read("total"), await p.query("balance", { id: "a" })];
    await p.kill();
    expect({ button: button._tag, undone, mid, gone, redone, end }).toMatchSnapshot();
  });
  it.each([
    ["a/b", "a%2Fb"],
    ["_", "__"],
    ["a//b", "%"],
    ["", "x"],
  ])("U1: keys %j and %j", async (a, b) => {
    expect(await two(a, b)).toMatchSnapshot();
  });
});
