// The adapter to lab/conformance/driver.ts. Each `Running` is a child process; `kill` is SIGKILL.
import { type ChildProcess, fork } from "node:child_process";
import { join } from "node:path";
import type { Driver, Host, Running } from "../../../conformance/driver.ts";

const script = join(import.meta.dirname, "world.ts");
const spawn = () => fork(script, [], { execArgv: ["--no-warnings"], stdio: ["ignore", "pipe", "pipe", "ipc"] });
// Children that have loaded their code and wait for a folder. They hold no state, so a kill still drops everything.
const spare: Array<ChildProcess> = [];
const take = () => {
  while (spare.length < 3) spare.push(spawn());
  return spare.shift()!;
};
process.on("exit", () => spare.forEach((c) => c.kill("SIGKILL")));

export const make = (programs: "builder" | "suite"): Driver => ({
  name: `cluster-${programs}`,
  can: { undo: true, watch: true, brief: true, killAtStorageCall: true },
  start: async (dir: string, host: Host): Promise<Running> => {
    const child = take();
    let next = 0;
    let dead: Error | undefined;
    let out = "";
    child.stdout!.on("data", (d) => (out += d));
    child.stderr!.on("data", (d) => (out += d));
    const calls = new Map<number, { resolve: (v: any) => void; reject: (e: Error) => void }>();
    const gone = new Promise<void>((resolve) => child.once("exit", (code, signal) => {
      dead = new Error(`the copy is dead (${signal ?? code}) ${signal === "SIGKILL" ? "" : out.slice(-2000)}`);
      for (const c of calls.values()) c.reject(dead);
      calls.clear();
      resolve();
    }));
    child.on("message", (m: any) => {
      if (m.host !== undefined) {
        void host.changes("repo").then((changes) => dead ?? child.send({ answer: m.host, changes }, () => {}));
        return;
      }
      const c = calls.get(m.id);
      calls.delete(m.id);
      if (m.error !== undefined) c?.reject(new Error(m.error));
      else c?.resolve(m.ok);
    });
    const ask = (m: object) =>
      new Promise<any>((resolve, reject) => {
        if (dead !== undefined) return reject(dead);
        const id = ++next;
        calls.set(id, { resolve, reject });
        child.send({ id, ...m }, () => {});
      });
    await ask({ do: "start", dir, programs });
    return {
      send: (to, input) => ask({ do: "send", to, input }),
      settle: () => ask({ do: "settle" }),
      said: (of) => ask({ do: "said", of }),
      kill: async () => {
        child.kill("SIGKILL");
        await gone;
      },
      killAtStorageCall: (n) => void ask({ do: "arm", n: Number.isFinite(n) ? n : null }).catch(() => {}),
    };
  },
});
