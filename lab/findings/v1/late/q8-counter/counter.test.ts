/**
 * Counter for question 8. `start` asks for outside work, so Undo blocks it. `report` is a plain input that writes
 * the result of that same outside work. It asks for nothing, so Undo may take it back.
 */
import { afterEach, expect, it } from "vitest";

import { flat, folder, open, said, until } from "../../test/kit.ts";
import { Deploys, deploysLayer } from "../../w-outside/Deploys.ts";
import { reset, worker } from "../../w-outside/worker.ts";

afterEach(reset);

it("Undo of `report` says `undone` for work that ran outside", async () => {
  const dir = folder();
  worker.remembers = true;
  let release!: () => void;
  worker.hold = new Promise<void>((resolve) => (release = resolve));
  const p = await open(dir, Deploys, deploysLayer("resend"));
  const seen = async () =>
    (await p.run((p.p.view as any)("read:status", { job: 1 }))) as Record<string, unknown>;
  const events = () => said(dir, "p").map((event) => flat(event));
  const got: Record<string, unknown> = {};

  await p.ask("start", { what: "site" });
  got.afterStart = await p.read("nextUndo");
  got.report = await p.ask("report", { job: 1, size: 5 });
  got.afterReport = await seen();
  const button = await p.read("nextUndo");
  got.button = { _tag: button._tag, of: button.of, reason: button.reason };
  if (button._tag === "Ready") got.undo = await p.ask("undo", { edit: button.edit });
  got.afterUndo = await seen();
  got.eventsAfterUndo = events();
  worker.hold = undefined;
  release();
  await until(async () => (await seen()).status === "done", 3000).catch(() => {});
  await new Promise((resolve) => setTimeout(resolve, 200));
  got.atEnd = await seen();
  got.eventsAtEnd = events();
  got.executions = worker.executions;
  await p.kill();
  console.log(JSON.stringify(got, null, 1));
  expect(got.afterStart).toMatchObject({ _tag: "Blocked", reason: "asked" });
  // The wanted behavior: Undo does not say it took back the result of work that ran outside.
  expect(got.undo).not.toBe("undone");
});
