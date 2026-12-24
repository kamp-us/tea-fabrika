// A stand-in for an agent's harness that can say which conversation it is in (ticket 4422). It keeps its talks in files, so one that is opened
// again is known by its id and its folder. For each request it writes down the talk and the folder, and for each prompt what it found there.
import { execFileSync } from "node:child_process";
import { createHash, randomUUID } from "node:crypto";
import {
  appendFileSync,
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  writeFileSync,
} from "node:fs";
import { basename, join } from "node:path";
import { createInterface } from "node:readline";

/** What one prompt costs. */
export const DOLLARS = 0.5;
export const hashOf = (text: string) => createHash("sha256").update(text).digest("hex");
/** One request that a harness got. */
export interface Heard {
  readonly method: "session/new" | "session/resume" | "session/prompt";
  readonly talk: string;
  readonly folder: string;
  /** For a prompt: its text, the prompts that this talk had before, and what its folder held. */
  readonly text?: string;
  readonly before?: number;
  readonly found?: string;
}
/** What the agent says of a commit at the end of its turn. */
export const wordsOn = (commit: string) =>
  "# Verdict: changes\n\n## Note\n\nThis is " + commit + ".";
/** All that is in a folder: its one commit, and whatever else is left there. */
const LOOK =
  "git rev-parse HEAD; git status --porcelain --ignored; git config --get core.hooksPath || true";
/** Changes, a commit and settings of its own, as an agent may leave them. */
const LEAVE = `
echo mine > left.txt
git add -A
git -c user.name=agent -c user.email=agent@example.invalid commit -q -m mine
git config core.hooksPath /nonexistent
echo more >> left.txt
rm -f a.txt
`;

if (import.meta.main) {
  const [root = ""] = process.argv.slice(2);
  const say = (frame: object) =>
    process.stdout.write(JSON.stringify({ jsonrpc: "2.0", ...frame }) + "\n");
  // Nothing of a law that broke off may stay.
  setTimeout(() => process.exit(), 240_000);
  process.stdout.on("error", () => {});
  mkdirSync(join(root, "talks"), { recursive: true });
  const talkFile = (talk: string) => join(root, "talks", talk);
  const write = (heard: Heard) => appendFileSync(join(root, "heard"), JSON.stringify(heard) + "\n");
  /** The folder on this computer that stands for one in a container. */
  const inside = (cwd: string, script: string) => {
    const boxes = join(root, "boxes");
    const box = readdirSync(boxes).find((name) => existsSync(join(boxes, name, basename(cwd))))!;
    const env = { PATH: process.env["PATH"], HOME: join(boxes, box) };
    const at = { cwd: join(boxes, box, basename(cwd)), env, encoding: "utf8" } as const;
    return execFileSync("/bin/sh", ["-c", script + " 2>&1"], at).trim();
  };
  const once = (is: () => boolean, then: () => void) => {
    if (is()) return then();
    const look = setInterval(() => {
      if (!is()) return;
      clearInterval(look);
      then();
    }, 20);
  };
  const has = (name: string) => existsSync(join(root, name));
  let cwd = "";
  createInterface({ input: process.stdin }).on("line", (line) => {
    const { id, method, params } = JSON.parse(line);
    if (id === undefined) return;
    const answer = (result: object) => say({ id, result });
    if (method === "initialize")
      return answer({
        protocolVersion: 1,
        agentCapabilities: { sessionCapabilities: { resume: {} } },
      });
    if (method === "session/new") {
      const talk = randomUUID();
      ({ cwd } = params);
      writeFileSync(talkFile(talk), JSON.stringify({ cwd, prompts: 0 }));
      write({ method, talk, folder: basename(cwd) });
      return answer({ sessionId: talk });
    }
    const talk: string = params.sessionId;
    const known = existsSync(talkFile(talk))
      ? (JSON.parse(readFileSync(talkFile(talk), "utf8")) as { cwd: string; prompts: number })
      : undefined;
    if (method === "session/resume") {
      write({ method, talk, folder: basename(params.cwd) });
      if (known?.cwd !== params.cwd)
        return say({ id, error: { code: -32602, message: "no such talk" } });
      ({ cwd } = params);
      if (has("hold-resume")) writeFileSync(join(root, "hold-resume.at"), "");
      return once(
        () => !has("hold-resume"),
        () => answer({}),
      );
    }
    if (method !== "session/prompt" || !known) return answer({});
    const text = params.prompt.map((part: { text?: string }) => part.text ?? "").join("");
    const found = inside(cwd, LOOK);
    write({
      method,
      talk,
      folder: basename(cwd),
      text: hashOf(text),
      before: known.prompts,
      found,
    });
    writeFileSync(talkFile(talk), JSON.stringify({ cwd, prompts: known.prompts + 1 }));
    const update = (update: object) =>
      say({ method: "session/update", params: { sessionId: talk, update } });
    once(
      () => has("go"),
      () => {
        inside(cwd, LEAVE);
        // The total of the whole talk. It is not said when the talk is opened again, so nobody can tell what the next turn cost.
        const cost = { amount: (known.prompts + 1) * DOLLARS, currency: "USD" };
        update({ sessionUpdate: "usage_update", used: 1, size: 2, cost });
        const content = { type: "text", text: wordsOn(found.split("\n")[0]!) };
        update({ sessionUpdate: "agent_message_chunk", content });
        answer({ stopReason: "end_turn" });
      },
    );
  });
}
