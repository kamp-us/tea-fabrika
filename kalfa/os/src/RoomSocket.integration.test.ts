import { spawn, spawnSync } from "node:child_process";
import { once } from "node:events";
import { chmod, lstat, mkdir, mkdtemp, realpath, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { expect, it } from "@effect/vitest";
import { Effect } from "effect";

import { listen, reach } from "./RoomSocket.ts";

// Another account on this machine: directly as root, or through sudo where it asks nothing.
const root = process.geteuid?.() === 0;
const nobody = 65534;
const able = root || spawnSync("sudo", ["-n", "-u", "#" + nobody, "true"]).status === 0;
/** Connects as an account and prints what the kernel answered. */
const connect = async (path: string, other: boolean) => {
  const script =
    'const s=require("node:net").connect(process.argv[1]);' +
    's.on("connect",()=>{console.log("connected");s.destroy()});' +
    's.on("error",(e)=>console.log(e.code))';
  const args = [process.execPath, "-e", script, path];
  const child =
    other && !root
      ? spawn("sudo", ["-n", "-u", "#" + nobody, ...args], { cwd: "/" })
      : spawn(args[0]!, args.slice(1), {
          cwd: "/",
          ...(other ? { uid: nobody, gid: nobody } : {}),
        });
  let text = "";
  for (const stream of [child.stdout, child.stderr])
    stream.on("data", (data) => {
      text += data;
    });
  await once(child, "close");
  return text.trim();
};
const place = Effect.acquireRelease(
  Effect.promise(async () => {
    const outer = await realpath(await mkdtemp(join(tmpdir(), "way-")));
    // The way to the folder is open to everyone. Only the folder itself is private.
    await chmod(outer, 0o755);
    const folder = join(outer, "private");
    await mkdir(folder, { mode: 0o700 });
    return { outer, folder, path: join(folder, "room.sock") };
  }),
  ({ outer }) => Effect.promise(() => rm(outer, { recursive: true, force: true })),
);
const umask = Effect.acquireRelease(
  Effect.sync(() => process.umask(0o077)),
  (old) => Effect.sync(() => process.umask(old)),
);
const none = () => Effect.void;

// CI must be able to switch accounts. Elsewhere a machine without sudo has nobody to try as.
it.live.runIf(able || !!process.env["CI"])(
  "RP2 another account cannot reach the receiver, by the folder's rights or by the socket's own",
  () =>
    Effect.gen(function* () {
      yield* umask;
      const { folder, path } = yield* place;
      yield* listen(folder, () => Effect.as(none(), undefined));
      const seen = [];
      for (const mode of [0o700, 0o755]) {
        yield* Effect.promise(() => chmod(folder, mode));
        seen.push(yield* Effect.promise(() => connect(path, false)));
        seen.push(yield* Effect.promise(() => connect(path, true)));
      }
      expect(seen).toEqual(["connected", "EACCES", "connected", "EACCES"]);
    }).pipe(Effect.scoped),
);

it.live("RP3 neither end uses a folder or a socket that others can open", () =>
  Effect.gen(function* () {
    yield* umask;
    const { folder, path } = yield* place;
    const prompt = () => Effect.as(none(), undefined);
    expect(yield* reach(folder)).toBeUndefined();
    for (const mode of [0o755, 0o711, 0o770]) {
      yield* Effect.promise(() => chmod(folder, mode));
      const refused = yield* Effect.flip(Effect.scoped(listen(folder, prompt)));
      expect(refused.reason).toBe("storage");
      expect((yield* Effect.flip(reach(folder))).reason).toBe("storage");
    }
    yield* Effect.promise(() => chmod(folder, 0o700));
    // A process that lets others in by default is caught after it listens.
    process.umask(0);
    const open = yield* Effect.flip(Effect.scoped(listen(folder, prompt)));
    expect(open.reason).toBe("storage");
    process.umask(0o077);
    yield* listen(folder, prompt);
    expect(yield* reach(folder)).toBeDefined();
    yield* Effect.promise(() => chmod(path, 0o660));
    expect((yield* Effect.flip(reach(folder))).reason).toBe("storage");
    if (root) {
      yield* Effect.promise(async () => {
        const { chown } = await import("node:fs/promises");
        await chmod(path, 0o600);
        await chown(folder, nobody, nobody);
      });
      expect((yield* Effect.flip(reach(folder))).reason).toBe("storage");
      yield* Effect.promise(async () => {
        const { chown } = await import("node:fs/promises");
        await chown(folder, 0, 0);
        await chown(path, nobody, nobody);
      });
      expect((yield* Effect.flip(reach(folder))).reason).toBe("storage");
    }
    // A path the system would cut short is refused, never shortened.
    const long = join(folder, "x".repeat(120));
    yield* Effect.promise(() => mkdir(long, { mode: 0o700 }));
    const refused = yield* Effect.flip(Effect.scoped(listen(long, prompt)));
    expect(refused.reason).toBe("storage");
    expect((yield* Effect.promise(() => lstat(folder))).isDirectory()).toBe(true);
  }).pipe(Effect.scoped),
);
