// A stand-in for an agent's harness, as a process of its own. It writes down each prompt it gets, and answers it once it may. Of what it is
// told beside its prompts it writes down the message, the SHA-256 of the words, and whether the words are anywhere else in a message. It
// goes on when its input ends, as a harness in a container could, so only whoever stops its container ends it.
import { createHash } from "node:crypto";
import { appendFileSync, existsSync } from "node:fs";
import { createInterface } from "node:readline";

/** What one prompt costs. It reports this at once, or when a law that wants it quiet lets it. */
export const DOLLARS = 0.5;

if (import.meta.main) {
  const [folder = "", ...harness] = process.argv.slice(2);
  const say = (frame: object) =>
    process.stdout.write(JSON.stringify({ jsonrpc: "2.0", ...frame }) + "\n");
  // Nothing of a law that broke off may stay.
  setTimeout(() => process.exit(), 240_000);
  process.stdout.on("error", () => {});
  let prompts = 0;
  let words: string | undefined;
  createInterface({ input: process.stdin }).on("line", (line) => {
    const { id, method, params } = JSON.parse(line);
    if (id === undefined) return;
    const answer = (result: object) => say({ id, result });
    const { systemPrompt, ...rest } = params ?? {};
    if (systemPrompt) {
      words = systemPrompt.content.map(({ text }: { readonly text: string }) => text).join("");
      const hash = createHash("sha256").update(words!).digest("hex");
      appendFileSync(folder + "/briefed", [method, systemPrompt.mode, hash].join(" ") + "\n");
    }
    if (words && JSON.stringify(rest).includes(JSON.stringify(words).slice(1, -1)))
      appendFileSync(folder + "/briefed", method + " beside\n");
    if (method === "initialize")
      return answer({
        protocolVersion: 1,
        agentCapabilities: { sessionCapabilities: { resume: {}, systemPrompt: {} } },
      });
    if (method !== "session/prompt") return answer({ sessionId: "stand-in" });
    appendFileSync(folder + "/prompts", [process.pid, ...harness].join(" ") + "\n");
    const cost = { amount: DOLLARS * ++prompts, currency: "USD" };
    let told = false;
    const report = () => {
      told = true;
      say({
        method: "session/update",
        params: {
          sessionId: params.sessionId,
          update: { sessionUpdate: "usage_update", used: 1, size: 2, cost },
        },
      });
      appendFileSync(folder + "/told", process.pid + "\n");
    };
    const quiet = existsSync(folder + "/quiet");
    const look = setInterval(() => {
      const may = existsSync(folder + "/go");
      if (!told && (may || !quiet || existsSync(folder + "/tell"))) report();
      if (!may) return;
      clearInterval(look);
      answer({ stopReason: "end_turn" });
    }, 20);
  });
}
