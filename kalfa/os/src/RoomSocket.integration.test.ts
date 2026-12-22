import { spawn, spawnSync } from "node:child_process";
import { once } from "node:events";
import { chmod, chown, mkdir, mkdtemp, realpath, rm, symlink } from "node:fs/promises";
import { connect as dial } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { expect, it } from "@effect/vitest";
import { Deferred, Effect, Exit, Fiber, Scope, Terminal } from "effect";

import { listen, reach, version } from "./RoomSocket.ts";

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
const home = process.cwd();
const place = Effect.acquireRelease(
  Effect.promise(async () => {
    const outer = await realpath(await mkdtemp(join(tmpdir(), "way-")));
    // The way to the folder is open to everyone. Only the folder itself is private.
    await chmod(outer, 0o755);
    const folder = join(outer, "private");
    await mkdir(folder, { mode: 0o700 });
    return { outer, folder, path: join(folder, "room.sock") };
  }),
  ({ outer }) =>
    Effect.promise(() => {
      // Reaching a socket moves the process into its folder.
      process.chdir(home);
      return rm(outer, { recursive: true, force: true });
    }),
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
    const { outer, folder, path } = yield* place;
    const prompt = () => Effect.as(none(), undefined);
    expect(yield* reach(folder)).toBeUndefined();
    for (const mode of [0o755, 0o711, 0o770]) {
      yield* Effect.promise(() => chmod(folder, mode));
      const refused = yield* Effect.flip(Effect.scoped(listen(folder, prompt)));
      expect(refused.reason).toBe("storage");
      expect((yield* Effect.flip(reach(folder))).reason).toBe("storage");
    }
    yield* Effect.promise(() => chmod(folder, 0o700));
    // A link to a private folder is not one.
    const link = join(outer, "link");
    yield* Effect.promise(() => symlink(folder, link));
    expect((yield* Effect.flip(Effect.scoped(listen(link, prompt)))).reason).toBe("storage");
    expect((yield* Effect.flip(reach(link))).reason).toBe("storage");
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
        await chmod(path, 0o600);
        await chown(folder, nobody, nobody);
      });
      expect((yield* Effect.flip(reach(folder))).reason).toBe("storage");
      yield* Effect.promise(async () => {
        await chown(folder, 0, 0);
        await chown(path, nobody, nobody);
      });
      expect((yield* Effect.flip(reach(folder))).reason).toBe("storage");
      // Someone else's socket is not a dead one to replace.
      expect((yield* Effect.flip(Effect.scoped(listen(folder, prompt)))).reason).toBe("storage");
    }
  }).pipe(Effect.scoped),
);

it.live("RP12 a tab that stops reading does not hold up a stopping receiver", () =>
  Effect.gen(function* () {
    yield* umask;
    const { folder, path } = yield* place;
    const receiver = yield* Scope.make();
    const shown = yield* Deferred.make<void>();
    let drawing = 0;
    yield* listen(
      folder,
      Effect.fnUntraced(function* ({ room }) {
        const terminal = yield* Terminal.Terminal;
        // The room prompt too draws once more when it is stopped.
        yield* Effect.addFinalizer(() => Effect.ignore(terminal.display("last words")));
        if (++drawing === 3) yield* Deferred.succeed(shown, undefined);
        for (let frame = 0; room === "/full" && frame < 100; frame++)
          yield* Effect.orDie(terminal.display("x".repeat(100_000)));
        return yield* Effect.never;
      }, Effect.scoped),
    ).pipe(Scope.provide(receiver));
    const tab = (room: string) =>
      Effect.acquireRelease(
        Effect.sync(() => {
          const socket = dial(path);
          const can = { canPrompt: true, canColor: false, canAnimate: true };
          const open = { _tag: "open", room, folder: "/", can, columns: 80, rows: 6 };
          socket.on("error", () => {});
          socket.write(JSON.stringify({ version }) + "\n" + JSON.stringify(open) + "\n");
          return socket;
        }),
        (socket) => Effect.sync(() => socket.destroy()),
      );
    const reading = Effect.fnUntraced(function* () {
      const socket = yield* tab("/public");
      const seen = { text: "", ended: once(socket, "close") };
      socket.on("data", (data) => {
        seen.text += data;
      });
      yield* Effect.promise(() => once(socket, "connect"));
      return seen;
    });
    const before = yield* reading();
    // Nobody reads this one.
    const frozen = yield* tab("/full");
    yield* Effect.promise(() => once(frozen, "connect"));
    const after = yield* reading();
    yield* Deferred.await(shown);
    yield* Effect.sleep("300 millis");
    // Closing cannot be interrupted, so it runs apart from the wait.
    const closing = yield* Effect.forkDetach(Scope.close(receiver, Exit.void));
    yield* Fiber.join(closing).pipe(
      Effect.timeoutOrElse({
        duration: "10 seconds",
        orElse: () => Effect.die("the receiver still waits for a tab"),
      }),
    );
    // A tab that does read still gets everything, whichever was opened first.
    for (const seen of [before, after]) {
      yield* Effect.promise(() => seen.ended);
      expect(seen.text).toContain("last words");
    }
  }).pipe(Effect.scoped),
);
