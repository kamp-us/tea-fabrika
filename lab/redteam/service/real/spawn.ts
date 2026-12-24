import { type ChildProcess, spawn } from "node:child_process";
import * as Fs from "node:fs";
import * as Path from "node:path";
import { fileURLToPath } from "node:url";

const file = fileURLToPath(new URL("./worker.ts", import.meta.url));

export interface Worker {
  readonly child: ChildProcess;
  readonly lines: Array<string>;
  readonly ready: Promise<void>;
  readonly ended: Promise<void>;
  readonly go: () => void;
}
export const worker = (mode: string, folder: string, who: string, count: number): Worker => {
  const child = spawn(process.execPath, [file, mode, folder, who, String(count)], { stdio: ["pipe", "pipe", "inherit"] });
  const lines: Array<string> = [];
  let ready!: () => void;
  const isReady = new Promise<void>((done) => (ready = done));
  let rest = "";
  child.stdout!.on("data", (chunk) => {
    const parts = (rest + chunk).split("\n");
    rest = parts.pop()!;
    for (const line of parts) line === "ready" ? ready() : lines.push(line);
  });
  child.stdin!.on("error", () => undefined);
  return { child, lines, ready: isReady, ended: new Promise((done) => child.on("close", () => done())), go: () => child.stdin!.write("go\n") };
};
export const oks = (each: Worker): Array<string> => each.lines.filter((line) => line.startsWith("ok ")).map((line) => line.split(" ")[1]!);
export const inputs = (folder: string): Set<string> =>
  new Set(
    Fs.readFileSync(Path.join(folder, "n.jsonl"), "utf8")
      .split("\n")
      .flatMap((line) => {
        try {
          const record = JSON.parse(line);
          return record._tag === "input" ? [record.id as string] : [];
        } catch {
          return [];
        }
      }),
  );
