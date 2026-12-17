// Law L4's hook (ticket 2758), loaded into the code-graph CLI with `NODE_OPTIONS=--import`. It wraps
// native-preview's `SyncRpcChannel.prototype.writeTuple`, the one door every message to the tsgo server passes,
// and counts the requests among them (message type 1). Answers to the server's own file reads are not counted: how
// many there are differs from run to run, and the requests do not. The CLI loads the same module, since Node keys a
// module by its real path.
//
// - `TSGO_COUNT_TO=<file>`: only count, and write the count to the file when the process exits.
// - `TSGO_KILL_AT=<n>` and `TSGO_KILL_SIDE=before|after`: at request n, kill the server with SIGKILL and wait until it
//   is a zombie, before or after the real write. `TSGO_KILLED_TO=<file>` gets a line once the kill is done.
import type { ChildProcess } from "node:child_process";
import { realpathSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { dirname, join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

import { waitForZombie } from "./code-graph-tsgo-proc.test-support.ts";

interface Channel {
  readonly child: ChildProcess;
  writeTuple(...args: Array<unknown>): void;
}

const codeGraph = fileURLToPath(import.meta.resolve("@demlik/code-graph/dist/index.js"));
const nativePreview = dirname(
  createRequire(codeGraph).resolve("@typescript/native-preview/package.json"),
);
const channelFile = realpathSync(join(nativePreview, "dist", "api", "syncChannel.js"));
const { SyncRpcChannel } = (await import(pathToFileURL(channelFile).href)) as {
  readonly SyncRpcChannel: { readonly prototype: Channel };
};

const { TSGO_COUNT_TO, TSGO_KILL_AT, TSGO_KILL_SIDE, TSGO_KILLED_TO } = process.env;
const killAt = TSGO_KILL_AT === undefined ? undefined : Number(TSGO_KILL_AT);

const kill = (channel: Channel): void => {
  const { pid } = channel.child;

  if (pid === undefined) {
    throw new Error("the tsgo server has no pid");
  }

  process.kill(pid, "SIGKILL");
  waitForZombie(pid);

  if (TSGO_KILLED_TO !== undefined) {
    writeFileSync(TSGO_KILLED_TO, `killed at ${killAt} ${TSGO_KILL_SIDE}\n`);
  }
};

/** native-preview's message type for a request from this side (`MSG_REQUEST` in syncChannel.js). */
const REQUEST = 1;

let requests = 0;
const write = SyncRpcChannel.prototype.writeTuple;

SyncRpcChannel.prototype.writeTuple = function (this: Channel, ...args: Array<unknown>) {
  const request = args[0] === REQUEST;
  requests += request ? 1 : 0;
  const now = request && requests === killAt;

  if (now && TSGO_KILL_SIDE === "before") {
    kill(this);
  }

  write.apply(this, args);

  if (now && TSGO_KILL_SIDE === "after") {
    kill(this);
  }
};

if (TSGO_COUNT_TO !== undefined) {
  process.on("exit", () => writeFileSync(TSGO_COUNT_TO, String(requests)));
}
