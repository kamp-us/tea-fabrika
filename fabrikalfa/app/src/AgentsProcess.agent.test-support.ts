// A stand-in for an agent's harness, as a process of its own. It writes down each prompt it gets, and answers it once it may. It
// goes on when its input ends, as a harness in a container could, so only whoever stops its container ends it.
import { appendFileSync, existsSync } from "node:fs";
import { createInterface } from "node:readline";

/** What it says at the end of each turn. */
export const SAYS = "Rooms: one.";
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
  createInterface({ input: process.stdin }).on("line", (line) => {
    const { id, method, params } = JSON.parse(line);
    if (id === undefined) return;
    const answer = (result: object) => say({ id, result });
    if (method === "initialize")
      return answer({
        protocolVersion: 1,
        agentCapabilities: { sessionCapabilities: { resume: {} } },
      });
    if (method !== "session/prompt") {
      appendFileSync(folder + "/calls", method + "\n");
      return answer({ sessionId: "stand-in" });
    }
    appendFileSync(folder + "/prompts", [process.pid, ...harness].join(" ") + "\n");
    appendFileSync(folder + "/texts", JSON.stringify(params.prompt) + "\n");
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
      const content = { type: "text", text: SAYS };
      const update = { sessionUpdate: "agent_message_chunk", content };
      say({ method: "session/update", params: { sessionId: params.sessionId, update } });
      answer({ stopReason: "end_turn" });
    }, 20);
  });
}
