// What two people type in the check on two real computers, and what each step has to see. The laws run these same steps over a team that answers wrongly.
import { word } from "./TwoComputers.answer.test-support.ts";
import { type Saved, tickets } from "./TwoComputers.project.test-support.ts";
import type { prompts } from "./TwoComputers.prompt.test-support.ts";
import { CheckStopped, ProductWrong } from "./TwoComputers.results.test-support.ts";

const use = (program: string) => `from /packs/fabrika/tickets use ${program}`;
const criteria = ["Works with the keyboard", "Opens in a new tab"];

export const talk = (
  /** The prompts of the run, once it has begun. */
  typist: () => Promise<Pick<ReturnType<typeof prompts>, "prompt" | "refusal">>,
  /** Stops the project and starts it again. */
  again: () => Promise<void>,
) => {
  const posted = word();
  const title = `Help ${word()}`;
  return {
    typed: {
      "3 the check says no: nobody answers a line": async () => {
        const { prompt } = await typist();
        await prompt("a", "/public", async (tab) => {
          const text = word();
          const post = await tab.post(text);
          // The slowest good answer in the logs before this check took 8.2 seconds.
          const { found } = await tab.find({ post, by: "b", answer: text }, 10_000);
          if (found === "answered") throw new CheckStopped("It saw an answer that nobody gave.");
        });
      },
      "4 b reads a post of a, once": async () => {
        const { prompt } = await typist();
        await prompt("a", "/public", (tab) => tab.post(posted));
        await prompt("b", "/public", (tab) => tab.reads("a", posted));
      },
      "5 a files a ticket and reads the answer": async () => {
        const { prompt } = await typist();
        await prompt("a", "/public/desk", async (tab) => {
          const job = word();
          await tab.say(use("file_ticket"));
          const list = JSON.stringify(JSON.stringify(criteria));
          const line = `file_ticket --title "${title}" --body "Link to support" --criteria ${list} as ${job}`;
          await tab.ask({ line, by: job, answer: "filed ticket 1" });
        });
      },
      "6 after a restart of the project, a new prompt has the post once and the ticket":
        async () => {
          await again();
          const { prompt } = await typist();
          await prompt("a", "/public", (tab) => tab.reads("a", posted));
          await prompt("a", "/public/desk", async (tab) => {
            const job = word();
            await tab.say(use("read_ticket"));
            const line = `read_ticket --ticket 1 as ${job}`;
            await tab.ask({ line, by: job, answer: "found ticket 1" });
          });
        },
      "7 b is refused at a closed room, and at no other": async () => {
        const { prompt, refusal } = await typist();
        const said = await refusal("b", "/public/desk");
        if (!said.endsWith("Couldn’t open /public/desk. Check the path and your access. [os.room]"))
          throw new ProductWrong(`b read this at the closed room:\n${said}`);
        await prompt("b", "/public", (tab) => tab.reads("a", posted));
      },
    },
    /** Step 8: the saved file holds the ticket as it was typed. */
    kept: (saved: Saved) => {
      const rows = tickets(saved).map(({ type, body }) => JSON.stringify([type, body]));
      const typed = [
        title,
        "Link to support",
        ...criteria,
        '"_tag":"human","id":"a"',
        '"room":"desk"',
      ];
      if (rows.length !== 1 || !typed.every((text) => rows[0]!.includes(text)))
        throw new ProductWrong(
          `The saved tickets are not the one that was typed:\n${rows.join("\n")}`,
        );
    },
  };
};
