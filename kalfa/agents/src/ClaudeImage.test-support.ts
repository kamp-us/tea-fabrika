/** Builds the image that Claude Code runs in, for the check of a real one and for the laws in a container. */
import { execFile } from "node:child_process";
import { cp, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";

import { build, tool } from "@kalfa/container/test/image";

const exec = promisify(execFile);
const folder = fileURLToPath(new URL("../claude", import.meta.url));

/** The same file, with a scripted agent at the adapter's path in place of the one step that asks npm for it. */
const scripted = async (agent: string) => {
  const root = await mkdtemp(join(tmpdir(), "kalfa-agents-claude-"));
  const text = await readFile(join(folder, "Containerfile"), "utf8");
  const [before, after, ...more] = text.split(/^RUN npm .*\n/m);
  if (after === undefined || more.length > 0) throw new Error("not one step that asks npm");
  await cp(folder, root, { recursive: true });
  await cp(agent, join(root, "agent.ts"));
  // Node takes the types out of a file only outside `node_modules`, and a link there is what npm makes too.
  await writeFile(
    join(root, "Containerfile"),
    `${before}COPY --chmod=755 agent.ts ./\nRUN mkdir -p node_modules/.bin && ln -s ../../agent.ts node_modules/.bin/claude-agent-acp\n${after}`,
  );
  return root;
};

/** Which of the two builds failed: our own image, or Claude's over it. The cause holds what the tool said. */
export class NotBuilt extends Error {
  readonly step: "base" | "claude";
  constructor(step: "base" | "claude", cause: unknown) {
    super(`the image was not built: ${step}`, { cause });
    this.step = step;
  }
}
const step = (name: NotBuilt["step"]) => (cause: unknown) => {
  throw new NotBuilt(name, cause);
};

const digestOf = async (name: string) => {
  const { stdout } = await exec(tool, ["image", "inspect", name]);
  const digest = /"digest"\s*:\s*"(sha256:[0-9a-f]{64})"/.exec(stdout)?.[1];
  if (!digest) throw new Error(`no digest in what "image inspect" says: ${stdout.slice(0, 500)}`);
  return digest;
};

/** The name of an image that is here already, given as `name@digest`. Nothing is built, and another digest is a failure. */
export const foundChat = async (image: string) => {
  const [name = "", digest] = image.split("@");
  const found = await digestOf(name);
  if (found !== digest)
    throw new Error(`${name} is ${found}, and not ${digest ?? "named by a digest"}`);
  process.stdout.write(`the laws run on ${name}@${found}, and nothing is built\n`);
  return name;
};

/**
 * The image under this name, as `name@digest`, over a base of its own from the container package. With `agent`, a file
 * of ours stands in for the adapter, and nothing is asked of npm.
 */
export const buildClaude = async (tag: string, agent?: string) => {
  const base = tag.replace(":", "-base:");
  if ((await build(base).catch(step("base"))) === "") return "";
  const from = agent === undefined ? folder : await scripted(agent);
  try {
    await exec(
      tool,
      [
        "build",
        "--tag",
        tag,
        "--build-arg",
        `BASE=${base}`,
        "--file",
        join(from, "Containerfile"),
        from,
      ],
      { maxBuffer: 64 * 1024 * 1024 },
    ).catch(step("claude"));
  } finally {
    if (from !== folder) await rm(from, { recursive: true });
  }
  return `${tag}@${await digestOf(tag)}`;
};

/** The image for a chat under this name, over an image of Claude's own. It needs no digest: only these laws start it. */
export const buildChat = async (tag: string) => {
  const base = tag.replace(":", "-base:");
  if ((await buildClaude(base)) === "") return "";
  const from = join(folder, "chat");
  await exec(
    tool,
    [
      "build",
      "--tag",
      tag,
      "--build-arg",
      `BASE=${base}`,
      "--file",
      join(from, "Containerfile"),
      from,
    ],
    {
      maxBuffer: 64 * 1024 * 1024,
    },
  );
  return tag;
};
