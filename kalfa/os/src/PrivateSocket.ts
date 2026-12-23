/** A Unix socket in a folder that only this account can open: how two of a person's own processes talk on one computer. */
import { lstat, unlink } from "node:fs/promises";
import { join, relative } from "node:path";

import * as NodeSocket from "@effect/platform-node/NodeSocket";
import * as NodeSocketServer from "@effect/platform-node/NodeSocketServer";
import { Effect, Fiber, Option, Predicate } from "effect";
import { Socket, SocketServer } from "effect/socket";

import { storage } from "./ProjectFile.ts";

const mine = ({ uid, mode }: { readonly uid: number; readonly mode: number }) =>
  uid === process.geteuid?.() && (mode & 0o077) === 0;
const stat = (path: string) =>
  lstat(path).catch((error: unknown) => {
    if (Predicate.hasProperty(error, "code") && error.code === "ENOENT") return undefined;
    throw error;
  });
/**
 * File rights are what keep another account out: Node cannot ask who is at the other end.
 * The folder is the wall. Some systems ignore the socket's own mode, so it is only a second one.
 */
const find = async (folder: string, name: string) => {
  const info = await stat(folder);
  if (!info) return undefined;
  if (!info.isDirectory() || !mine(info)) throw new Error("Private folder required");
  const socket = await stat(join(folder, name));
  if (socket && (!socket.isSocket() || socket.uid !== info.uid))
    throw new Error("Own socket required");
  return socket;
};
const checked = async (folder: string, name: string) => {
  const socket = await find(folder, name);
  if (socket && !mine(socket)) throw new Error("Private socket required");
  return socket;
};
/** The socket when it is there and only this account can open it, or nothing when it is not there. */
export const live = (folder: string, name: string) =>
  Effect.tryPromise({ try: () => checked(folder, name), catch: storage });

// A socket's path has room for about 100 bytes, and a folder can be longer. A process that stays in
// or near the folder has a short path to it from there.
const short = (path: string) => {
  const near = relative(process.cwd(), path);
  return near.length < path.length ? near : path;
};

/**
 * Listens in a private folder. The caller must hold a lock that lets one process at a time listen
 * under this name: that makes any socket already here a dead one.
 */
export const listen = Effect.fnUntraced(function* (folder: string, name: string) {
  const path = join(folder, name);
  yield* Effect.tryPromise({
    try: async () => {
      if (await find(folder, name)) await unlink(path);
    },
    catch: storage,
  });
  const server = yield* NodeSocketServer.make({ path: short(path) }).pipe(Effect.mapError(storage));
  yield* Effect.tryPromise({
    try: async () => {
      if (!(await checked(folder, name))) throw new Error("Private socket required");
    },
    catch: storage,
  });
  const run: SocketServer.SocketServer["Service"]["run"] = Effect.fnUntraced(function* (handler) {
    const peers = new Map<NodeSocket.NetSocket["Service"], Fiber.Fiber<unknown, unknown>>();
    yield* Effect.forkScoped(
      server.run((socket) =>
        Effect.withFiber((fiber) =>
          Effect.gen(function* () {
            // The server gives each handler its connection, which its type does not say.
            const peer = Option.getOrThrow(yield* Effect.serviceOption(NodeSocket.NetSocket));
            peers.set(peer, fiber);
            peer.once("close", () => peers.delete(peer));
            yield* handler(socket);
          }),
        ),
      ),
    );
    // Closing waits until each peer has read its last text, and a frozen peer never does. All peers
    // are told at once, so none waits behind a frozen one, and what is left after a second is cut off.
    yield* Effect.addFinalizer(() =>
      Effect.suspend(() => {
        setTimeout(() => {
          for (const peer of peers.keys()) peer.destroy();
        }, 1000).unref();
        return Fiber.interruptAll(peers.values());
      }),
    );
    return yield* Effect.never;
  }, Effect.scoped);
  return SocketServer.SocketServer.of({ address: server.address, run });
});

/**
 * The other end, for a process that lives long. It never moves the process, and it checks the rights
 * again each time it connects. A socket that is not there, or not private, is a failed connection.
 */
export const dial = Effect.fnUntraced(function* (folder: string, name: string) {
  const socket = yield* NodeSocket.makeNet({ path: short(join(folder, name)) });
  const check = Effect.mapError(
    live(folder, name),
    (cause) =>
      new Socket.SocketError({
        reason: new Socket.SocketOpenError({ kind: "Unknown", cause }),
      }),
  );
  return Socket.make({ reader: Effect.andThen(check, socket.reader), writer: socket.writer });
});
