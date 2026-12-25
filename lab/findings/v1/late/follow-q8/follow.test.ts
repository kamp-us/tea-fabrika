/**
 * Follow-up for question 8. A copy of `../q8-counter/counter.test.ts` that asserts the two things that test only
 * printed: the job's state after Undo of a hand-typed `report`, and the count of `ended` events at the end.
 */
import { afterEach, expect, it } from "vitest";

import { flat, folder, open, said, until } from "../../test/kit.ts";
import { Deploys, deploysLayer } from "../../w-outside/Deploys.ts";
import { reset, worker } from "../../w-outside/worker.ts";

afterEach(reset);

it("after Undo of `report` the job runs again, and one run of outside work ends twice", async () => {
  const dir = folder();
  worker.remembers = true;
  let release!: () => void;
  worker.hold = new Promise<void>((resolve) => (release = resolve));
  const p = await open(dir, Deploys, deploysLayer("resend"));
  const seen = async () =>
    (await p.run((p.p.view as any)("read:status", { job: 1 }))) as Record<string, unknown>;
  const ended = () =>
    said(dir, "p")
      .map((event) => flat(event))
      .filter((event) => JSON.stringify(event).includes("ended"));

  await p.ask("start", { what: "site" });
  await p.ask("report", { job: 1, size: 5 });
  const endedAfterReport = ended().length;
  const button = await p.read("nextUndo");
  expect(button._tag).toBe("Ready");
  const undo = await p.ask("undo", { edit: button.edit });
  const afterUndo = await seen();
  const endedAfterUndo = ended().length;
  worker.hold = undefined;
  release();
  await until(async () => (await seen()).status === "done", 3000).catch(() => {});
  await new Promise((resolve) => setTimeout(resolve, 200));
  const atEnd = await seen();
  const endedAtEnd = ended();
  const executions = worker.executions;
  await p.kill();
  console.log(JSON.stringify({ undo, afterUndo, endedAfterReport, endedAfterUndo, atEnd, endedAtEnd, executions }, null, 1));

  expect(undo).toBe("undone");
  expect(afterUndo.status).toBe("running");
  expect(endedAfterReport).toBe(1);
  expect(atEnd.status).toBe("done");
  expect(executions).toBe(1);
  expect(endedAtEnd.length).toBe(2);
});
