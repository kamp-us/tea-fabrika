// The check of an installed project on two real computers (ticket 4739). A person starts it, and CI never does. One test is one step, and after the
// first that does not pass no other starts. How to run it: .kalfa/runbooks/check-an-installed-project.md.
import { afterAll, it } from "vitest";

import { word } from "./TwoComputers.answer.test-support.ts";
import { tickets } from "./TwoComputers.project.test-support.ts";
import { CheckStopped, ProductWrong } from "./TwoComputers.results.test-support.ts";
import { installedCheck } from "./TwoComputers.run.test-support.ts";

const check = installedCheck();
const step = (name: string, body: () => Promise<void>) => it(name, () => check.step(body));
afterAll(async () => {
  const left = await check.leave();
  if (left) console.log(left);
});

const use = (program: string) => `from /packs/fabrika/tickets use ${program}`;
const posted = word();
const title = `Help ${word()}`;
const criteria = ["Works with the keyboard", "Opens in a new tab"];

it("1 both computers have the same build of a clean checkout", ({ task }) =>
  check.step(async () => {
    task.meta.commit = await check.begin();
    await check.install();
  }));
step("2 the project and both receivers start", () => check.setUp());
step("3 the check says no: nobody answers a line", async () => {
  const { prompt } = await check.prompts();
  await prompt("a", "/public", async (tab) => {
    const text = word();
    const post = await tab.post(text);
    // The slowest good answer in the logs before this check took 8.2 seconds.
    const { found } = await tab.find({ post, by: "b", answer: text }, 10_000);
    if (found === "answered") throw new CheckStopped("It saw an answer that nobody gave.");
  });
});
step("4 b reads a post of a, once", async () => {
  const { prompt } = await check.prompts();
  await prompt("a", "/public", (tab) => tab.post(posted));
  await prompt("b", "/public", (tab) => tab.reads("a", posted));
});
step("5 a files a ticket and reads the answer", async () => {
  const { prompt } = await check.prompts();
  await prompt("a", "/public/desk", async (tab) => {
    const job = word();
    await tab.say(use("file_ticket"));
    const list = JSON.stringify(JSON.stringify(criteria));
    const line = `file_ticket --title "${title}" --body "Link to support" --criteria ${list} as ${job}`;
    await tab.ask({ line, by: job, answer: "filed ticket 1" });
  });
});
step(
  "6 after a restart of the project, a new prompt has the post once and the ticket",
  async () => {
    await check.again();
    const { prompt } = await check.prompts();
    await prompt("a", "/public", (tab) => tab.reads("a", posted));
    await prompt("a", "/public/desk", async (tab) => {
      const job = word();
      await tab.say(use("read_ticket"));
      await tab.ask({
        line: `read_ticket --ticket 1 as ${job}`,
        by: job,
        answer: "found ticket 1",
      });
    });
  },
);
step("7 b is refused at a closed room", async () => {
  const { refusal } = await check.prompts();
  const said = await refusal("b", "/public/desk");
  if (!said.endsWith("Couldn’t open /public/desk. Check the path and your access. [os.room]"))
    throw new ProductWrong(`b read this at the closed room:\n${said}`);
});
step("8 all three stop, and the saved file holds the ticket as it was typed", async () => {
  await check.stopAll();
  const rows = tickets(await check.saved()).map(({ type, body }) => JSON.stringify([type, body]));
  const typed = [title, "Link to support", ...criteria, '"_tag":"human","id":"a"', '"room":"desk"'];
  if (rows.length !== 1 || !typed.every((text) => rows[0]!.includes(text)))
    throw new ProductWrong(`The saved tickets are not the one that was typed:\n${rows.join("\n")}`);
});
step("9 the files of this run are gone", async () => {
  const told = await check.clean();
  if (told) console.log(told);
});
