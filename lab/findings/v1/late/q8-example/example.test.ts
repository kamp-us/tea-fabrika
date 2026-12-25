/** Question 8, example: Undo never says it took back work that already ran outside. Made-up data, a fake worker. */
import { afterEach, expect, it } from "vitest";

import { folder, open, until } from "../../test/kit.ts";
import { Deploys, deploysLayer } from "../../w-outside/Deploys.ts";
import { reset, worker } from "../../w-outside/worker.ts";

afterEach(reset);

it("after the outside work ran, no Undo answers `undone` for it, and the job stays done", async () => {
  const p = await open(folder(), Deploys, deploysLayer("resend"));
  const status = async () =>
    ((await p.run((p.p.view as any)("read:status", { job: 1 }))) as any).status as string;

  await p.ask("start", { what: "site" });
  await until(async () => (await status()) === "done", 3000);
  expect(worker.executions).toBe(1);

  // The button for the step that asked: not `Ready`, so it holds no edit to send.
  const button = await p.read("nextUndo");
  expect(button).toMatchObject({ _tag: "Blocked", of: "start", reason: "asked" });

  // A caller that sends an Undo anyway, with a name it made up, is not told `undone`.
  for (const edit of ["", "0", "1", "start"]) {
    const answer = await p.ask("undo", { edit }).catch(() => "refused");
    expect(answer).not.toBe("undone");
  }

  // A later edit goes back by itself. The work that ran is still there.
  await p.ask("label", { job: 1, label: "new" });
  const next = await p.read("nextUndo");
  expect(next).toMatchObject({ _tag: "Ready", of: "label" });
  expect(await p.ask("undo", { edit: next.edit })).toBe("undone");
  expect(await p.read("jobs")).toEqual([
    { job: 1, what: "site", label: "site", status: "done", size: 100 },
  ]);
  expect(await p.read("nextUndo")).toMatchObject({ _tag: "Blocked", reason: "asked" });
  expect(worker.executions).toBe(1);
  await p.kill();
});
