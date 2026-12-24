// Test code only: stands where the `claude` program would, and the pinned adapter starts it. It asks no model. It writes down that it ran
// and each line it is sent, and says yes to every control request, which is all that opening a session needs.
import { appendFileSync } from "node:fs";
import { createInterface } from "node:readline";

const log = process.env["STAND_IN_LOG"]!;
const write = (line: object) => appendFileSync(log, JSON.stringify(line) + "\n");
const [program, ...args] = process.argv.slice(1);
write({ ran: program, args });
if (args[0] === "auth") {
  process.stdout.write(
    JSON.stringify({ loggedIn: true, authMethod: "oauth_token", apiProvider: "firstParty" }) + "\n",
  );
  process.exit(0);
}
createInterface({ input: process.stdin })
  .on("close", () => process.exit(0))
  .on("line", (line) => {
    const sent = JSON.parse(line);
    write({ sent });
    if (sent.type !== "control_request") return;
    process.stdout.write(
      JSON.stringify({
        type: "control_response",
        response: {
          subtype: "success",
          request_id: sent.request_id,
          response: { commands: [], models: [], agents: [], account: {}, output_style: "default" },
        },
      }) + "\n",
    );
  });
