/**
 * Undo and the result of outside work. One page (`./Deploys.ts`, a copy of `w-outside`), five ways to wire Undo.
 * Wanted: a result of outside work, once recorded, is never taken back, one run ends once, and a plain edit made
 * before the result can still go back.
 */
import { afterEach, describe, expect, it } from "vitest";

import { flat, folder, open, said, until } from "../../test/kit.ts";
import { reset, worker } from "../../w-outside/worker.ts";
import { Deploys, deploysLayer, type Way } from "./Deploys.ts";

afterEach(reset);

const page = async (way: Way, dir = folder()) => {
  const p = await open(dir, Deploys, deploysLayer("resend", way));
  return {
    p,
    dir,
    seen: async (job = 1) =>
      (await p.run((p.p.view as any)("read:status", { job }))) as Record<string, any>,
    ended: () =>
      said(dir, "p")
        .map((event) => flat(event))
        .filter((event) => event.includes('"ended"')).length,
  };
};
const held = () => {
  worker.remembers = true;
  let release!: () => void;
  worker.hold = new Promise<void>((resolve) => (release = resolve));
  return () => {
    worker.hold = undefined;
    release();
  };
};
const settle = () => new Promise((resolve) => setTimeout(resolve, 250));
const ways: ReadonlyArray<Way> = ["state", "input", "said", "page"];

describe("control", () => {
  it("as w-outside: Undo takes the result back, and one run ends twice", async () => {
    const release = held();
    const { p, seen, ended } = await page("none");
    await p.ask("start", { what: "site" });
    await p.ask("report", { job: 1, size: 5 });
    const button = await p.read("nextUndo");
    expect(button).toMatchObject({ _tag: "Ready", of: "report" });
    expect(await p.ask("undo", { edit: button.edit })).toBe("undone");
    expect((await seen()).status).toBe("running");
    release();
    await until(async () => (await seen()).status === "done", 3000);
    await settle();
    expect(worker.executions).toBe(1);
    expect(ended()).toBe(2);
    await p.kill();
  });

  for (const way of ["none", ...ways] as const)
    it(`${way}: a plain label still goes back and comes again`, async () => {
      const release = held();
      const { p, seen } = await page(way);
      await p.ask("start", { what: "site" });
      await p.ask("label", { job: 1, label: "blue" });
      const button = await p.read("nextUndo");
      expect(button).toMatchObject({ _tag: "Ready", of: "label" });
      expect(await p.ask("undo", { edit: button.edit })).toBe("undone");
      expect((await seen()).label).toBe("site");
      const again = await p.read("nextRedo");
      expect(await p.ask("redo", { edit: again.edit })).toBe("redone");
      expect((await seen()).label).toBe("blue");
      release();
      await p.kill();
    });
});

for (const way of ways)
  describe(way, () => {
    it("the result stays, with a fresh button and with one held from before", async () => {
      const release = held();
      const { p, seen, ended } = await page(way);
      await p.ask("start", { what: "site" });
      await p.ask("label", { job: 1, label: "blue" });
      const old = await p.read("nextUndo");
      await p.ask("report", { job: 1, size: 5 });
      const fresh = await p.read("nextUndo");
      // The held button names the label. It may take the label back. It may not take the result back.
      await p.ask("undo", { edit: old.edit });
      if (fresh._tag === "Ready") await p.ask("undo", { edit: fresh.edit });
      expect(await seen()).toMatchObject({ status: "done", size: 5 });
      release();
      await settle();
      expect(await seen()).toMatchObject({ status: "done", size: 5 });
      expect(worker.executions).toBe(1);
      expect(ended()).toBe(1);
      await p.kill();
    });

    it("after a reopen and the same report sent again, the result still stays and ends once", async () => {
      const release = held();
      const first = await page(way);
      await first.p.ask("start", { what: "site" });
      await first.p.ask("report", { job: 1, size: 5 }, "m-report");
      await first.p.kill();
      release();
      const { p, seen, ended } = await page(way, first.dir);
      await p.ask("report", { job: 1, size: 5 }, "m-report");
      const button = await p.read("nextUndo");
      if (button._tag === "Ready") await p.ask("undo", { edit: button.edit });
      await settle();
      expect(await seen()).toMatchObject({ status: "done", size: 5 });
      expect(ended()).toBe(1);
      await p.kill();
    });
  });

/** What each way does with the two things that are wanted beside the result staying. */
const table: Record<Way, { button: boolean; label: boolean }> = {
  none: { button: false, label: false },
  state: { button: true, label: true },
  input: { button: true, label: false },
  said: { button: true, label: false },
  page: { button: false, label: false },
};
describe("the smallest inputs that still break a way", () => {
  for (const way of ways) {
    const { button, label } = table[way];
    (button ? it : it.fails)(`${way}: the button does not offer the result`, async () => {
      const release = held();
      const { p } = await page(way);
      await p.ask("start", { what: "site" });
      await p.ask("report", { job: 1, size: 5 });
      const next = await p.read("nextUndo");
      release();
      await p.kill();
      expect(next._tag === "Ready" && next.of === "report").toBe(false);
    });
    (label ? it : it.fails)(
      `${way}: a label of job 2, made before the result of job 1, still goes back`,
      async () => {
        const release = held();
        const { p, seen } = await page(way);
        await p.ask("start", { what: "site" });
        await p.ask("start", { what: "docs" });
        await p.ask("label", { job: 2, label: "blue" });
        await p.ask("report", { job: 1, size: 5 });
        const next = await p.read("nextUndo");
        if (next._tag === "Ready") await p.ask("undo", { edit: next.edit });
        const two = await seen(2);
        const one = await seen(1);
        release();
        await p.kill();
        expect(one.status).toBe("done");
        expect(two.label).toBe("docs");
      },
    );
  }
});
