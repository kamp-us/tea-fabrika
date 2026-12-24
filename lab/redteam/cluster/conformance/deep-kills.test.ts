// C4 stops at storage call 4. This prototype makes about 50 calls for one save, so calls 1 to 4 all fall before the
// input is even accepted. This sweep kills at every call from 5 to 50, over drawn operations of all the programs.
import { expect, it } from "vitest";
import { draw } from "../../../conformance/model.ts";
import { run } from "../../../conformance/run.ts";
import { make } from "./driver.ts";

it("a SIGKILL at storage call 5 to 50 of every operation, then the same input again, is the same run", async () => {
  const driver = make("suite");
  const points = Array.from({ length: 46 }, (_, i) => i + 5);
  const failures: Array<string> = [];
  const worker = async () => {
    for (let call = points.shift(); call !== undefined; call = points.shift()) {
      const ops = draw(100 + call, 10, { undo: true, watch: true, brief: true });
      const outcome = await run(driver, ops, { killInside: new Map(ops.map((_op, at) => [at, call!] as const)) });
      if (!outcome.ok) failures.push(`call ${call}, seed ${100 + call}: ${outcome.parted}`);
    }
  };
  await Promise.all([worker(), worker(), worker(), worker()]);
  expect(failures).toEqual([]);
}, 400_000);
