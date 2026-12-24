// An installed kalfa as people run it: a project and laptops in folders of their own, each command its own process, and the
// room prompt with pipes for its keys and its screen. It hands in nothing else, but where the project's `.local` name is.
import { spawn } from "node:child_process";
import { once } from "node:events";
import { copyFile, mkdir, writeFile } from "node:fs/promises";
import { createServer } from "node:net";
import { join } from "node:path";
import { createInterface } from "node:readline";
import { setTimeout } from "node:timers/promises";

import { expect } from "@effect/vitest";

// Every name is this machine. The installed command has no such control.
const lookup = `
import dns from "node:dns";
const lookup=dns.lookup;
dns.lookup=(host,...args)=>{
  if(!["mini.local","127.0.0.1"].includes(host)) throw Error("unexpected network");
  return lookup("127.0.0.1",...args);
};
if(process.env.WINDOW){
  const [columns,rows]=process.env.WINDOW.split("x").map(Number);
  for(const [stream,rest] of [[process.stdin,{setRawMode(){}}],[process.stdout,{columns,rows}]])
    Object.assign(stream,{isTTY:true,...rest});
}
`;
/** A window for a prompt's look-back screens, over the same pipes. Hand it to `prompt` as its last argument. */
export const sized = (columns: number, rows: number) => ({ WINDOW: columns + "x" + rows });
const clear = "\x1b[H\x1b[J";
const wait = async (what: string, ready: () => boolean | Promise<boolean>) => {
  const end = Date.now() + 25_000;
  while (!(await ready())) {
    if (Date.now() > end) throw Error("Still waiting for " + what);
    await setTimeout(50);
  }
};

/** The project computer and the laptops of its first two people. */
export type Who = "project" | "a" | "b";
/** The documented setup of a project and its first two people, up to the first `project serve`. The caller runs each step and moves each file. */
export const inOrder = async (
  step: (who: Who, args: string) => Promise<unknown>,
  move: (name: string, from: Who, to: Who) => Promise<unknown>,
  /** The project computer's `.local` name, address and port. */
  at: string,
) => {
  await step("project", "project init " + at);
  for (const to of ["a", "b"] as const) await move("project", "project", to);
  await step("b", "project candidate project.json");
  await move("candidate", "b", "a");
  await step("a", "project invite project.json candidate.json");
  for (const to of ["project", "b"] as const) await move("invitation", "a", to);
  await step("b", "project accept invitation.json");
  for (const to of ["project", "a"] as const) await move("answer", "b", to);
  await step("a", "project finish answer.json");
  await move("members", "a", "project");
};

interface Options {
  readonly temp: string;
  /** The folder of the built command. */
  readonly install: string;
  /** More for the machine under the command, such as its clock. */
  readonly preload?: string;
  readonly env?: NodeJS.ProcessEnv;
}

export const installed = ({ temp, install, preload = "", env = {} }: Options) => {
  const children = new Set<ReturnType<typeof spawn>>();
  const start = (home: string, args: string, cwd = home, more = {}) => {
    const child = spawn(
      process.execPath,
      ["--import", join(install, "lookup.mjs"), join(install, "kalfa"), ...args.split(" ")],
      { cwd, env: { HOME: home, NODE_COMPILE_CACHE: join(temp, "cache"), ...env, ...more } },
    );
    children.add(child);
    const ended = once(child, "close").then(([code]) => {
      children.delete(child);
      return code;
    });
    return { child, ended };
  };
  /** A receiver or the project: each line typed there gets one JSON answer. */
  const service = async (cwd: string, args: string, state = "ready") => {
    const { child, ended } = start(cwd, args);
    const lines = createInterface({ input: child.stdout })[Symbol.asyncIterator]();
    /** Every answer so far, whole. */
    const said: Record<string, unknown>[] = [];
    const ask = async (line: string) => {
      if (line) child.stdin.write(line + "\n");
      let answer = await lines.next();
      // What setup still needs is a plain sentence, and no answer to a line.
      while (!answer.done && !answer.value.startsWith("{")) answer = await lines.next();
      if (answer.done) return "exit " + (await ended);
      said.push(JSON.parse(answer.value));
      const found = /"state":"([a-z]+)"/u.exec(answer.value);
      return found?.[1] ?? answer.value;
    };
    expect(await ask(""), args).toBe(state);
    return {
      ask,
      said,
      until: (line: string, state: string) =>
        wait(line + " " + state, async () => (await ask(line)) === state),
      stop: async () => {
        expect(await ask("stop")).toBe("stopped");
        child.stdin.end();
        expect(await ended).toBe(0);
      },
      kill: async () => {
        child.kill("SIGKILL");
        await ended;
      },
    };
  };
  const step = async (cwd: string, args: string) => {
    const { child, ended } = start(cwd, args);
    child.stdin.end();
    expect(await ended, args).toBe(0);
  };
  /** The command a person runs in a second tab, with its keys and screen as pipes. */
  const prompt = (home: string, room = "/public", cwd = home, more = {}) => {
    const { child, ended } = start(home, "program fabsh --room " + room, cwd, more);
    let text = "";
    const chunks: (readonly [length: number, at: number])[] = [];
    for (const stream of [child.stdout, child.stderr])
      stream.on("data", (data) => {
        text += data;
        chunks.push([text.length, performance.now()]);
      });
    const count = (part: string) => text.split(part).length - 1;
    return {
      count,
      /** The look-back screen as it was last drawn, line by line. */
      screen: () => text.slice(text.lastIndexOf(clear) + clear.length).split("\r\n"),
      /** When the first of these words was on the screen. */
      at: (part: string) => {
        const end = text.indexOf(part) + part.length;
        return chunks.find(([length]) => length >= end)?.[1];
      },
      press: (keys: string) => child.stdin.write(keys),
      type: (line: string) => child.stdin.write(line + "\n"),
      see: (part: string, times = 1) =>
        wait(part + " in " + text, () => count(part) >= times).catch(() => {
          throw Error("Never saw " + part + " in " + JSON.stringify(text));
        }),
      close: async (code = 0) => {
        child.stdin.end();
        expect(await ended, text).toBe(code);
        return text;
      },
      ended: async () => [await ended, text] as const,
      kill: async () => {
        child.kill("SIGKILL");
        await ended;
      },
    };
  };
  const transfer = async (from: string, to: string, name: string) =>
    copyFile(join(from, name + ".json"), join(to, name + ".json"));
  /** The documented setup of a project and its first two people, step by step, up to the first `project serve`. */
  const setUp = async (mini: string, a: string, b: string) => {
    await Promise.all([mini, a, b].map((path) => mkdir(path, { mode: 0o700 })));
    await writeFile(join(install, "lookup.mjs"), lookup + preload);
    const free = createServer().listen(0, "127.0.0.1");
    await once(free, "listening");
    const address = free.address();
    if (!address || typeof address === "string") throw Error("Missing port");
    free.close();
    await once(free, "close");
    const homes = { project: mini, a, b };
    await inOrder(
      (who, args) => step(homes[who], args),
      (name, from, to) => transfer(homes[from], homes[to], name),
      "mini.local 127.0.0.1 " + address.port,
    );
  };
  const close = () => {
    for (const child of children) child.kill("SIGKILL");
  };
  return { start, service, step, prompt, transfer, setUp, close };
};
