/** Every move against both kinds of worker. Counts are actual executions, then answers from memory. */
import { afterEach, describe, expect, it } from "vitest";

import { flat, folder, open, said, until } from "../test/kit.ts";
import { Deploys, deploysLayer } from "./Deploys.ts";
import { reset, worker } from "./worker.ts";

afterEach(reset);
type Kind = "R" | "N" | "N-naive";
const kinds: ReadonlyArray<Kind> = ["R", "N"];
const layerOf = (kind: Kind) => deploysLayer(kind === "N" ? "refuse" : "resend");
const start = async (dir: string, kind: Kind) => {
  worker.remembers = kind === "R";
  const p = await open(dir, Deploys, layerOf(kind));
  const query = (tag: string, payload: unknown) =>
    p.run((p.p.view as any)(`read:${tag}`, payload)) as Promise<any>;
  return {
    ...p,
    status: async (job = 1) => (await query("status", { job })).status as string,
    seen: (job = 1) => query("status", { job }),
  };
};
const counts = () => `${worker.executions}/${worker.saved}`;
const gate = (which: "door" | "hold") => {
  let release!: () => void;
  worker[which] = new Promise<void>((resolve) => (release = resolve));
  return () => {
    worker[which] = undefined;
    release();
  };
};
const sleep = (ms = 300) => new Promise((resolve) => setTimeout(resolve, ms));
const events = (dir: string) => said(dir, "p").map((event) => flat(event));
const tagOf = (how: string) =>
  /"_tag":"(Ended|NoJob|Unanswerable|Stopped|StepRefused)"/.exec(how)?.[1] ?? how.slice(0, 160);
/** Starts a job, cuts the line at a point, kills the process there, lets the worker finish, and reopens. */
const stopAt = async (kind: Kind, point: "before" | "accepted" | "done") => {
  const dir = folder();
  let p = await start(dir, kind);
  const cut = new Promise<void>((resolve) => (worker.onCut = resolve));
  worker.cut = point;
  const told = await p.ask("start", { what: "site" });
  await cut;
  await p.kill().catch(() => {});
  await sleep(50);
  p = await start(dir, kind);
  await until(async () => (await p.status()) !== "running", 3000).catch(() => {});
  await sleep(100);
  const end = {
    told: told.status,
    status: await p.status(),
    counts: counts(),
    events: events(dir),
  };
  return { dir, p, end };
};

describe("a job that starts work outside the process", () => {
  it("0 control: start answers `running` at once, the worker runs once, the job is done, one event", async () => {
    for (const kind of kinds) {
      const dir = folder();
      const p = await start(dir, kind);
      expect(await p.ask("start", { what: "site" })).toEqual({
        job: 1,
        what: "site",
        label: "site",
        status: "running",
      });
      await until(async () => (await p.status()) === "done", 3000);
      expect(counts()).toBe("1/0");
      expect(events(dir)).toEqual([`{"ended":{"job":1,"status":"done"}}`]);
      expect(await p.seen(9)).toEqual({ _tag: "NoJob", job: 9 });
      await p.kill();
      reset();
    }
  });

  it("1 to 3: the process stops before the worker accepts, after it accepts, after the work is done", async () => {
    const seen: Record<string, string> = {};
    for (const kind of ["R", "N", "N-naive"] as const)
      for (const point of ["before", "accepted", "done"] as const) {
        const { p, end } = await stopAt(kind, point);
        seen[`${kind} ${point}`] = `${end.counts} ${end.status} events:${end.events.length}`;
        await p.kill();
        reset();
      }
    expect(seen).toEqual({
      "R before": "1/0 done events:1",
      "R accepted": "1/1 done events:1",
      "R done": "1/1 done events:1",
      "N before": "0/0 unknown events:0",
      "N accepted": "1/0 unknown events:0",
      "N done": "1/0 unknown events:0",
      "N-naive before": "1/0 done events:1",
      "N-naive accepted": "2/0 done events:1",
      "N-naive done": "2/0 done events:1",
    });
  });

  it("THE DECIDING CASE. The worker does not remember, and the process died between sending and keeping. `before` and `accepted` leave the same record, so the page says `unknown` for both. A hook or a person ends it", async () => {
    const records: Array<string> = [];
    for (const point of ["before", "accepted"] as const) {
      const { dir, p, end } = await stopAt("N", point);
      records.push(`${flat(await p.seen())} ${end.events.length}`);
      if (point === "accepted") {
        // The work did run. The outside says so by the hook: the job ends, and nothing ran twice.
        expect(await p.ask("report", { job: 1, size: 100 })).toBe("taken");
        expect(await p.status()).toBe("done");
        expect(counts()).toBe("1/0");
        expect(events(dir)).toEqual([`{"ended":{"job":1,"status":"done"}}`]);
      } else {
        // A person looked, saw no work, and asks again: one execution in all.
        expect((await p.ask("again", { job: 1 })).status).toBe("running");
        await until(async () => (await p.status()) === "done", 3000);
        expect(counts()).toBe("1/0");
      }
      await p.kill();
      reset();
    }
    expect(records[0]).toBe(records[1]);
    expect(records[0]).toBe(`{"job":1,"what":"site","label":"site","status":"unknown"} 0`);
  });

  it("4: the reply of start is lost and it is sent again under the same message id: the same job, one job, one execution", async () => {
    for (const kind of kinds) {
      const p = await start(folder(), kind);
      const first = await p.ask("start", { what: "site" }, "m1");
      const second = await p.ask("start", { what: "site" }, "m1");
      await until(async () => (await p.status()) === "done", 3000);
      expect(second).toEqual(first);
      expect((await p.read("jobs")).length).toBe(1);
      expect(counts()).toBe("1/0");
      await p.kill();
      reset();
    }
  });

  it("5 to 7: cancel before the worker accepts, while the work runs, and after it is done", async () => {
    const seen: Record<string, string> = {};
    for (const kind of kinds) {
      for (const when of ["before", "while", "after"] as const) {
        const dir = folder();
        const p = await start(dir, kind);
        const release = when === "after" ? () => {} : gate(when === "before" ? "door" : "hold");
        await p.ask("start", { what: "site" });
        if (when === "while") await until(() => worker.executions === 1, 3000);
        if (when === "after") await until(async () => (await p.status()) === "done", 3000);
        const how = tagOf(await p.how("cancel", { job: 1 }));
        await sleep(100);
        release();
        await sleep(300);
        seen[`${kind} ${when}`] =
          `${counts()} ${await p.status()} ${how.includes("canceled") ? "ok" : how} events:${events(dir).length}`;
        await p.kill();
        reset();
      }
    }
    expect(seen).toEqual({
      "R before": "0/0 canceled ok events:1",
      "R while": "1/0 canceled ok events:1",
      "R after": "1/0 done Ended events:1",
      "N before": "1/0 canceled ok events:1",
      "N while": "1/0 canceled ok events:1",
      "N after": "1/0 done Ended events:1",
    });
  });

  it("8 to 10: cancel then a late result, a late result after a reopen, the same result twice", async () => {
    for (const kind of kinds) {
      const dir = folder();
      const release = gate("hold");
      let p = await start(dir, kind);
      await p.ask("start", { what: "a" });
      await p.ask("start", { what: "b" });
      await p.ask("cancel", { job: 1 });
      expect(await p.ask("report", { job: 1, size: 7 })).toBe("late");
      expect(await p.status(1)).toBe("canceled");
      await p.kill().catch(() => {});
      p = await start(dir, kind);
      expect(await p.ask("report", { job: 2, size: 100 })).toBe("taken");
      expect(await p.ask("report", { job: 2, size: 100 })).toBe("same");
      expect(await p.ask("report", { job: 2, size: 5 })).toBe("late");
      release();
      await sleep(300);
      expect(flat(await p.seen(2))).toContain(`"status":"done","size":100`);
      expect(events(dir)).toEqual([
        `{"ended":{"job":1,"status":"canceled"}}`,
        `{"ended":{"job":2,"status":"done"}}`,
      ]);
      expect(tagOf(await p.how("report", { job: 9, size: 1 }))).toBe("NoJob");
      await p.kill();
      reset();
    }
  });

  it("11 and 12: a result that does not fit its schema, by the hook and by the worker", async () => {
    const seen: Record<string, string> = {};
    for (const kind of kinds) {
      const dir = folder();
      const release = gate("hold");
      const p = await start(dir, kind);
      await p.ask("start", { what: "site" });
      const hook = await p.how("report", { job: 1, size: 1.5 });
      worker.size = 1.5;
      release();
      await sleep(500);
      seen[kind] =
        `${hook.includes("Failure") ? "refused" : "taken"} ${await p.status()} ${counts()} events:${events(dir).length}`;
      seen[`${kind} hook`] = hook.slice(0, 300);
      await p.kill().catch(() => {});
      reset();
    }
    expect(seen["R hook"]).toContain(`"_tag":"Die"`);
    expect(seen.R).toBe("refused running 1/0 events:0");
    expect(seen.N).toBe("refused running 1/0 events:0");
  });

  it("13 and 14: Undo of start is `Blocked, asked`. Undo of a later label takes the label back and leaves the job running", async () => {
    for (const kind of kinds) {
      const dir = folder();
      const release = gate("hold");
      const p = await start(dir, kind);
      await p.ask("start", { what: "site" });
      expect(await p.read("nextUndo")).toMatchObject({
        _tag: "Blocked",
        of: "start",
        reason: "asked",
      });
      await p.ask("label", { job: 1, label: "new" });
      const button = await p.read("nextUndo");
      expect(button).toMatchObject({ _tag: "Ready", of: "label" });
      expect(await p.ask("undo", { edit: button.edit })).toBe("undone");
      expect(await p.seen()).toMatchObject({ label: "site", status: "running" });
      expect(await p.read("nextUndo")).toMatchObject({ _tag: "Blocked", reason: "asked" });
      release();
      await until(async () => (await p.status()) === "done", 3000);
      expect(counts()).toBe("1/0");
      expect(events(dir).length).toBe(1);
      await p.kill();
      reset();
    }
  });

  it("15: Undo and Redo of a label around the result. 16: a bad answer and a reopen. 17: cancel of an `unknown` job", async () => {
    const seen: Record<string, string> = {};
    for (const kind of kinds) {
      // 15a
      let dir = folder();
      let release = gate("hold");
      let p = await start(dir, kind);
      await p.ask("start", { what: "site" });
      await p.ask("label", { job: 1, label: "new" });
      const undo = await p.read("nextUndo");
      release();
      await until(async () => (await p.status()) === "done", 3000);
      const after = await p.read("nextUndo");
      seen[`${kind} 15a`] =
        `${after._tag} ${after.reason ?? ""} old button: ${await p.ask("undo", { edit: undo.edit })} ${flat(await p.seen())}`;
      await p.kill();
      reset();
      // 15b
      dir = folder();
      release = gate("hold");
      p = await start(dir, kind);
      await p.ask("start", { what: "site" });
      await p.ask("label", { job: 1, label: "new" });
      await p.ask("undo", { edit: (await p.read("nextUndo")).edit });
      release();
      await until(async () => (await p.status()) === "done", 3000);
      const redo = await p.read("nextRedo");
      seen[`${kind} 15b`] =
        `${redo._tag} ${redo.reason ?? ""} ${redo.edit === undefined ? "" : await p.ask("redo", { edit: redo.edit })} ${flat(await p.seen())} ${counts()} events:${events(dir).length}`;
      await p.kill();
      reset();
      // 16
      dir = folder();
      worker.size = 1.5;
      p = await start(dir, kind);
      await p.ask("start", { what: "site" });
      await sleep(300);
      await p.kill().catch(() => {});
      p = await start(dir, kind);
      await sleep(400);
      seen[`${kind} 16`] = `${counts()} ${await p.status()} events:${events(dir).length}`;
      await p.kill().catch(() => {});
      reset();
    }
    // 17
    const { dir, p } = await stopAt("N", "accepted");
    const told = await p.ask("cancel", { job: 1 });
    await sleep(200);
    seen["N 17"] = `${counts()} ${told.status} ${events(dir).join(" ")}`;
    await p.kill();
    const label = (to: string) =>
      `{"job":1,"what":"site","label":"${to}","status":"done","size":100}`;
    expect(seen).toEqual({
      "R 15a": `Ready  old button: undone ${label("site")}`,
      "R 15b": `Ready  redone ${label("new")} 1/0 events:1`,
      "R 16": "1/1 running events:0",
      "N 15a": `Ready  old button: undone ${label("site")}`,
      "N 15b": `Ready  redone ${label("new")} 1/0 events:1`,
      "N 16": "1/0 unknown events:0",
      "N 17": `1/0 canceled {"ended":{"job":1,"status":"canceled"}}`,
    });
  });
});
