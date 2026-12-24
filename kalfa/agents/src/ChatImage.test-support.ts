/**
 * Test code only: images over a harmless stand-in for Claude Code. The chat's image is made by its own `Containerfile`, as it
 * ships. Nothing here is Claude Code, asks npm for it or has a login.
 */
import { execFile } from "node:child_process";
import { cp, mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";

import { build, tool } from "@kalfa/container/test/image";

import { AGENT } from "./Mac.process.test-support.ts";

const exec = promisify(execFile);
const claude = fileURLToPath(new URL("../claude", import.meta.url));

/** Where the stand-in says that it ran, one line for each start. */
export const MARKS = "/session/marks";
/** It says who and where it is, with all of its environment, and then speaks the protocol as the script of the other laws. */
const ADAPTER = `#!/usr/bin/perl
{
  use Cwd; open(my $file, ">>", "${MARKS}") or die;
  open(my $status, "<", "/proc/self/status"); my ($caps) = join("", <$status>) =~ /^CapEff:\\s*(\\w+)/m;
  print $file join("|", getcwd(), join(",", map { "$_=$ENV{$_}" } sort keys %ENV), "$<:$>:$(", $caps, @ARGV), "\\n";
  # A container that stops right after this would else lose the mark, and a law would take that for no start.
  close($file); system("/usr/bin/sync");
}
${AGENT}
`;
const digestOf = async (tag: string) => {
  const { stdout } = await exec(tool, ["image", "inspect", tag]);
  const digest = /"digest"\s*:\s*"(sha256:[0-9a-f]{64})"/.exec(stdout)?.[1];
  if (!digest) throw new Error("no digest in what the tool says of the image");
  return `${tag}@${digest}`;
};
const made = async (tag: string, folder: string, ...more: readonly string[]) => {
  await exec(
    tool,
    ["build", "--tag", tag, ...more, "--file", join(folder, "Containerfile"), folder],
    {
      maxBuffer: 64 * 1024 * 1024,
    },
  );
  return digestOf(tag);
};
const inFolder = async <A>(use: (folder: string) => Promise<A>) => {
  const folder = await mkdtemp(join(tmpdir(), "kalfa-agents-chat-"));
  try {
    return await use(folder);
  } finally {
    await rm(folder, { recursive: true });
  }
};

/** The image with tools, with the stand-in where Claude's own `Containerfile` puts the adapter and Claude Code. */
export const buildTools = async (tag: string) => {
  const base = tag.replace(":", "-base:");
  if ((await build(base)) === "") return "";
  return inFolder(async (folder) => {
    const at = join(folder, "adapter");
    const code = join(at, "node_modules/@anthropic-ai", `claude-agent-sdk-linux-${process.arch}`);
    await mkdir(code, { recursive: true });
    await mkdir(join(at, "node_modules/.bin"));
    await writeFile(join(code, "claude"), "#!/bin/sh\necho a stand-in\n", { mode: 0o755 });
    await writeFile(join(at, "node_modules/.bin/claude-agent-acp"), ADAPTER, { mode: 0o755 });
    await cp(join(claude, "package-lock.json"), join(at, "package-lock.json"));
    await writeFile(
      join(folder, "Containerfile"),
      `FROM ${base}
COPY adapter/ /opt/claude-agent-acp/0.109.1/
RUN mkdir -p /etc/claude-code \\
  && printf '%s' '{"permissions":{"defaultMode":"default"}}' > /etc/claude-code/managed-settings.json \\
  && chmod 644 /etc/claude-code/managed-settings.json
`,
    );
    return made(tag, folder);
  });
};
/** The chat's image as it ships, over that one. */
export const buildChatOver = (tag: string, tools: string) =>
  made(tag, join(claude, "chat"), "--build-arg", `BASE=${tools.split("@")[0]}`);
/** One image with one more step. */
export const buildChanged = (tag: string, from: string, step: string) =>
  inFolder(async (folder) => {
    await writeFile(join(folder, "Containerfile"), `FROM ${from.split("@")[0]}\n${step}\n`);
    return made(tag, folder);
  });
export const removeImage = (tag: string) => exec(tool, ["image", "rm", tag]);
