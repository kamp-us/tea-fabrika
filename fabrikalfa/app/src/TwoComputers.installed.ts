// The check of an installed project on two real computers (ticket 4739). A person starts it, and CI never does. One test is one step, and after the
// first that does not pass no other starts. How to run it: .kalfa/runbooks/check-an-installed-project.md.
import { afterAll, it } from "vitest";

import { installedCheck } from "./TwoComputers.run.test-support.ts";
import { talk } from "./TwoComputers.steps.test-support.ts";

const check = installedCheck();
const { typed, kept } = talk(check.prompts, check.again);
const step = (name: string, body: () => Promise<void>) => it(name, () => check.step(body));
afterAll(async () => {
  const left = await check.leave();
  if (left) console.log(left);
});

it("1 both computers have the same build of a clean checkout", ({ task }) =>
  check.step(async () => {
    task.meta.commit = await check.begin();
    await check.install();
  }));
step("2 the project and both receivers start", () => check.setUp());
for (const [name, body] of Object.entries(typed)) step(name, body);
step("8 all three stop, and the saved file holds the ticket as it was typed", async () => {
  await check.stopAll();
  kept(await check.saved());
});
step("9 the files of this run are gone", async () => {
  const told = await check.clean();
  if (told) console.log(told);
});
