/**
 * Q6. Three programs that are not Notes, on the same API: the author page, answers refused when bad, edits named by
 * origin, Undo by button. Each has its control first, then what Notes never asked of the design.
 */
import { afterEach, describe, expect, it } from "vitest";

import { Bank, bankLayer, fault as bank } from "../programs/Bank.ts";
import { Board, BoardLive } from "../programs/Board.ts";
import { Jobs, JobsLive, outside } from "../programs/Jobs.ts";
import { flat, folder, type Opened, open, rows, said, until } from "./kit.ts";

afterEach(() => {
  bank.mints = false;
  Object.assign(outside, { size: 100, fails: false, hold: undefined });
  outside.runs.length = 0;
});
const reason = (how: string) =>
  /"reason":"([^"]+)"/.exec(how)?.[1] ?? /"_tag":"(\w+)"[^_]*\}\]\}\}$/.exec(how)?.[1] ?? how;

describe("Board: a list that is reordered", () => {
  const cards = async (p: Opened) =>
    ((await p.read("cards")) as ReadonlyArray<{ id: number; title: string; column: string }>)
      .map((card) => `${card.id}${card.title}:${card.column}`)
      .join(" ");

  it("control: add, rename, move, a typed failure, and Undo by button through a reorder. No wrong card is ever changed, since only the newest edit can be taken back", async () => {
    const p = await open(folder(), Board, BoardLive);
    for (const title of ["a", "b", "c"]) await p.ask("add", { title });
    await p.ask("rename", { id: 2, title: "B" });
    const rename = await p.read("nextUndo");
    await p.ask("move", { id: 3, column: "doing", to: 0 });
    expect(await cards(p)).toBe("3c:doing 1a:todo 2B:todo");
    expect(await p.ask("undo", { edit: rename.edit })).toBe("changed");
    expect(await p.ask("undo", { edit: (await p.read("nextUndo")).edit })).toBe("undone");
    expect(await cards(p)).toBe("1a:todo 2B:todo 3c:todo");
    expect(await p.ask("undo", { edit: rename.edit })).toBe("undone");
    expect(await cards(p)).toBe("1a:todo 2b:todo 3c:todo");
    expect(await p.how("move", { id: 99, column: "done", to: 0 })).toContain(`"NoCard"`);
    await p.kill();
  });

  it("WHERE NOTES SHOWS. In a list of 100, a rename costs 542 bytes on record, moving a card one place 5,403, and moving the last to the front 13,650. A change is kept by place in the list, so a reorder is kept as most of the list, and twice", async () => {
    const dir = folder();
    const p = await open(dir, Board, BoardLive);
    for (let i = 0; i < 100; i++) await p.ask("add", { title: `card ${i}` });
    const before = rows(dir, "steps/p").length;
    await p.ask("rename", { id: 100, title: "renamed" });
    await p.ask("move", { id: 100, column: "todo", to: 0 });
    await p.ask("move", { id: 50, column: "todo", to: 51 });
    const [rename, front, one] = rows(dir, "steps/p")
      .slice(before)
      .map(({ size }) => size) as [number, number, number];
    expect(rename).toBeLessThan(600);
    expect(front).toBeGreaterThan(rename * 20);
    expect(one).toBeGreaterThan(rename * 8);
    await p.kill();
  }, 60000);
});

describe("Bank: a family of states, a read with an argument, a rule over every step", () => {
  const start = async (
    rule: "local" | "older",
    memory: "closure" | "state" = "state",
    dir = folder(),
  ) => {
    const p = await open(dir, Bank, bankLayer(rule, memory));
    await p.ask("open", { id: "a", amount: 100 });
    await p.ask("open", { id: "b", amount: 0 });
    return { dir, p };
  };

  it("control: a transfer, two typed failures, the total", async () => {
    const { p } = await start("local");
    expect(await p.ask("transfer", { from: "a", to: "b", amount: 30 })).toBe(70);
    expect(await p.read("balances")).toEqual({ a: 70, b: 30 });
    expect(await p.how("transfer", { from: "a", to: "b", amount: 500 })).toContain(
      `"Short","has":70`,
    );
    expect(await p.how("transfer", { from: "a", to: "zz", amount: 5 })).toContain(`"NoAccount"`);
    expect(await p.read("total")).toBe(100);
    await p.kill();
  });

  it("WHERE NOTES SHOWS. Undo is given states, and a family is not a state. Under the local rule the first `open` is `Blocked, shared` and stays the top of the history for good. Under the older rule a transfer is no edit at all", async () => {
    const seen: Record<string, string> = {};
    for (const rule of ["local", "older"] as const) {
      const { p } = await start(rule);
      await p.ask("transfer", { from: "a", to: "b", amount: 30 });
      const button = await p.read("nextUndo");
      const undo =
        button.edit === undefined ? "no button" : await p.ask("undo", { edit: button.edit });
      seen[rule] =
        `${button._tag} ${button.of} ${button.reason ?? ""}, ${undo}, ${flat(await p.read("balances"))}`;
      await p.kill();
    }
    expect(seen).toEqual({
      local: `Blocked open shared, no button, {"a":70,"b":30}`,
      older: `Ready open , blocked, {"a":70,"b":30}`,
    });
  });

  it("WHERE NOTES SHOWS. An output takes no argument, so `balance of a` is an input: ten reads are ten steps on record, about 37 bytes each", async () => {
    const { dir, p } = await start("local");
    const before = rows(dir, "steps/p").length;
    for (let i = 0; i < 10; i++) expect(await p.ask("balance", { id: "a" })).toBe(100);
    const added = rows(dir, "steps/p").slice(before);
    expect(added.length).toBe(10);
    expect(added.reduce((sum, row) => sum + row.size, 0)).toBeGreaterThan(360);
    await p.kill();
  });

  it("a rule as a watcher works: a transfer that makes money is refused whole. But the caller gets `StepRefused`, which the input never declared, and the mended code cannot answer that message id again", async () => {
    const { p } = await start("local");
    bank.mints = true;
    expect(reason(await p.how("transfer", { from: "a", to: "b", amount: 30 }, "m"))).toBe(
      "a transfer changed the total from 100 to 130",
    );
    expect(await p.read("balances")).toEqual({ a: 100, b: 0 });
    bank.mints = false;
    expect(reason(await p.how("transfer", { from: "a", to: "b", amount: 30 }, "m"))).toBe(
      "a transfer changed the total from 100 to 130",
    );
    expect(await p.ask("transfer", { from: "a", to: "b", amount: 30 }, "m2")).toBe(70);
    await p.kill();
  });

  it("COUNTEREXAMPLE. A watcher is given changes and not the values before. A page that remembers the last total in a variable refuses the first good transfer after a reopen. Kept in a state that the watcher writes, it holds", async () => {
    const seen: Record<string, string> = {};
    for (const memory of ["closure", "state"] as const) {
      const { dir, p } = await start("local", memory);
      await p.ask("transfer", { from: "a", to: "b", amount: 10 });
      await p.kill();
      const again = await open(dir, Bank, bankLayer("local", memory));
      seen[memory] = reason(await again.how("transfer", { from: "a", to: "b", amount: 10 }));
      await again.kill();
    }
    expect(seen.closure).toBe("a transfer changed the total from 0 to 100");
    expect(seen.state).toContain(`"value":80`);
  });
});

describe("Jobs: work outside the process", () => {
  const jobs = async (p: Opened) =>
    ((await p.read("jobs")) as ReadonlyArray<{ id: number; status: string; size?: number }>)
      .map((job) => `${job.id}:${job.status}${job.size === undefined ? "" : `:${job.size}`}`)
      .join(" ");
  const gate = () => {
    let release!: () => void;
    outside.hold = new Promise<void>((resolve) => (release = resolve));
    return () => {
      outside.hold = undefined;
      release();
    };
  };

  it("control: `start` answers at once with the job's id. The result comes as a second step, with its event", async () => {
    const dir = folder();
    const p = await open(dir, Jobs, JobsLive);
    expect(await p.ask("start", { url: "u" })).toBe(1);
    await until(async () => (await jobs(p)) === "1:done:100", 3000);
    expect(said(dir, "p")).toEqual([{ done: { id: 1, size: 100 } }]);
    expect(rows(dir, "steps/p").filter(({ type }) => type === "step").length).toBe(2);
    await p.kill();
  });

  it("WHERE NOTES SHOWS. Once the answer has come, the `start` cannot be taken back: `Blocked, moved`, and it stays the top of the history", async () => {
    const p = await open(folder(), Jobs, JobsLive);
    await p.ask("start", { url: "u" });
    await until(async () => (await jobs(p)) === "1:done:100", 3000);
    expect(await p.read("nextUndo")).toMatchObject({
      _tag: "Blocked",
      of: "start",
      reason: "moved",
    });
    await p.kill();
  });

  it("COUNTEREXAMPLE. Undo while the fetch runs: `undone`, the job is gone, and the fetch goes on. It runs again after a restart, with the same request id, and its answer comes to a job that is not there. Undo takes back the state and not the ask", async () => {
    const dir = folder();
    const release = gate();
    let p = await open(dir, Jobs, JobsLive);
    await p.ask("start", { url: "u" });
    expect(await p.ask("undo", { edit: (await p.read("nextUndo")).edit })).toBe("undone");
    expect(await jobs(p)).toBe("");
    await p.kill().catch(() => {});
    release();
    p = await open(dir, Jobs, JobsLive);
    await new Promise((resolve) => setTimeout(resolve, 500));
    expect(outside.runs.length).toBe(2);
    expect(new Set(outside.runs).size).toBe(1);
    // The page guards its answer handler, so nothing is said. A page that does not says `done` for a job nobody has.
    expect(await jobs(p)).toBe("");
    expect(said(dir, "p")).toEqual([]);
    expect(rows(dir, "steps/p").filter(({ type }) => type === "step").length).toBe(3);
    await p.kill();
  });

  it("a cancel, then the answer: the job stays cancelled and no event is said, because the page checks in its answer handler. Nothing but the author's care makes it so", async () => {
    const dir = folder();
    const release = gate();
    const p = await open(dir, Jobs, JobsLive);
    await p.ask("start", { url: "u" });
    expect(await p.ask("cancel", { id: 1 })).toMatchObject({ status: "cancelled" });
    release();
    await new Promise((resolve) => setTimeout(resolve, 500));
    expect(await jobs(p)).toBe("1:cancelled");
    expect(said(dir, "p")).toEqual([]);
    await p.kill();
  });

  it("COUNTEREXAMPLE. The outside answers with a value that does not fit (1.5 for a whole number): the job stays `running` with no step, no event and no failure. The process goes on. After the outside is mended, a reopen asks again and the job ends", async () => {
    const dir = folder();
    outside.size = 1.5;
    let p = await open(dir, Jobs, JobsLive);
    await p.ask("start", { url: "u" });
    await new Promise((resolve) => setTimeout(resolve, 500));
    expect(await jobs(p)).toBe("1:running");
    expect(said(dir, "p")).toEqual([]);
    expect(await p.ask("start", { url: "v" })).toBe(2);
    await p.kill().catch(() => {});
    outside.size = 100;
    p = await open(dir, Jobs, JobsLive);
    await until(async () => (await jobs(p)) === "1:done:100 2:done:100", 3000);
    await p.kill();
  });

  it("the outside fails with its typed failure: the job is `failed`, with its event", async () => {
    const dir = folder();
    outside.fails = true;
    const p = await open(dir, Jobs, JobsLive);
    await p.ask("start", { url: "u" });
    await until(async () => (await jobs(p)) === "1:failed", 3000);
    expect(said(dir, "p")).toEqual([{ failed: { id: 1 } }]);
    await p.kill();
  });
});
