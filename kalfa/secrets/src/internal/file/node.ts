// The only Node edge. Never resolve a relative path against the current working directory.
import { execFile } from "node:child_process";
import { randomUUID } from "node:crypto";
import { constants, type BigIntStats } from "node:fs";
import { link, lstat, mkdir, open, rename, unlink } from "node:fs/promises";
import { dirname, isAbsolute, join, normalize, resolve, sep } from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import { promisify } from "node:util";

import { Effect, Predicate, Redacted } from "effect";

import { refused } from "./access.ts";
import { macAccess, windows } from "./acl.ts";
import type { Disk, Files, Info } from "./disk.ts";

const system = process.platform;
const io = <A>(operation: () => Promise<A>) =>
  Effect.tryPromise({ try: operation, catch: (cause) => refused(system, cause) });
const code = (cause: unknown, name: string) =>
  Predicate.hasProperty(cause, "code") && cause.code === name;
const run = promisify(execFile);
const windowsAccess = async (
  path: string,
  kind: "directory" | "file",
  action: "create" | "check",
) => {
  const { stdout } = await run(
    String.raw`C:\Windows\System32\WindowsPowerShell\v1.0\powershell.exe`,
    [
      "-NoLogo",
      "-NoProfile",
      "-NonInteractive",
      "-EncodedCommand",
      Buffer.from(windows, "utf16le").toString("base64"),
    ],
    {
      windowsHide: true,
      env: {
        SystemRoot: String.raw`C:\Windows`,
        STORE_PATH: path,
        STORE_KIND: kind,
        STORE_ACTION: action,
      },
    },
  );
  return stdout.trim();
};

const access = async (path: string, stats: BigIntStats): Promise<Info["acl"]> => {
  if (system === "linux") return "private";
  if (!stats.isDirectory() && !stats.isFile()) return "unknown";
  const permission =
    system === "win32"
      ? await windowsAccess(path, stats.isDirectory() ? "directory" : "file", "check")
      : system === "darwin"
        ? macAccess((await run("/bin/ls", ["-ldne", path], { env: { LC_ALL: "C" } })).stdout)
        : "unknown";
  // Only accept a path-based ACL while the path still names the opened object.
  const after = await lstat(path, { bigint: true });
  if (after.dev !== stats.dev || after.ino !== stats.ino || after.ctimeNs !== stats.ctimeNs)
    return "unknown";
  return permission === "private" || permission === "trusted" ? permission : "unknown";
};
const info = async (path: string, stats: BigIntStats): Promise<Info> => ({
  kind: stats.isDirectory()
    ? "directory"
    : stats.isFile()
      ? "file"
      : stats.isSymbolicLink()
        ? "link"
        : "special",
  dev: stats.dev,
  ino: stats.ino,
  nlink: stats.nlink,
  uid: stats.uid,
  mode: stats.mode,
  ctimeNs: stats.ctimeNs,
  mtimeNs: stats.mtimeNs,
  acl: await access(path, stats),
});

const disk: Disk = {
  system,
  get uid() {
    return process.geteuid ? BigInt(process.geteuid()) : undefined;
  },
  stat: (path) =>
    io(async () => {
      const stats = await lstat(path, { bigint: true }).catch((error: unknown) => {
        if (code(error, "ENOENT")) return undefined;
        throw error;
      });
      return stats && info(path, stats);
    }),
  mkdir: (path) =>
    io(async () => {
      if (system === "win32") {
        if ((await windowsAccess(path, "directory", "create")) !== "created")
          throw new Error("directory creation refused");
        return;
      }
      await mkdir(path, { mode: 0o700 }).catch((error: unknown) => {
        if (!code(error, "EEXIST")) throw error;
      });
    }),
  open: (path, create) =>
    io(async () => {
      if (system === "win32" && create) {
        const created = await windowsAccess(path, "file", "create");
        if (created === "exists") return undefined;
        if (created !== "created") throw new Error("file creation refused");
      }
      const flags =
        system === "win32"
          ? create
            ? constants.O_WRONLY
            : constants.O_RDONLY
          : constants.O_NOFOLLOW |
            constants.O_NONBLOCK |
            (create
              ? constants.O_WRONLY | constants.O_CREAT | constants.O_EXCL
              : constants.O_RDONLY);
      const handle = await open(path, flags, 0o600).catch((error: unknown) => {
        if (create && code(error, "EEXIST")) return undefined;
        throw error;
      });
      if (!handle) return undefined;
      return {
        identity: io(() => handle.stat({ bigint: true })),
        stat: io(async () => info(path, await handle.stat({ bigint: true }))),
        read: io(async () => {
          const bytes = await handle.readFile();
          try {
            return Redacted.make(
              new TextDecoder("utf-8", { fatal: true, ignoreBOM: true }).decode(bytes),
            );
          } finally {
            bytes.fill(0);
          }
        }),
        write: (text: Redacted.Redacted<string>) =>
          io(async () => {
            const bytes = Buffer.from(Redacted.value(text));
            try {
              await handle.writeFile(bytes);
            } finally {
              bytes.fill(0);
            }
          }),
        sync: io(() => handle.sync()),
        close: io(() => handle.close()),
      };
    }),
  publish: (source, target, replace) =>
    io(async () => {
      if (replace) {
        await rename(source, target);
        return true;
      }
      return link(source, target)
        .then(() => true)
        .catch((error: unknown) => {
          if (code(error, "EEXIST")) return false;
          throw error;
        });
    }),
  unlink: (path) => io(() => unlink(path)),
  // Exponential backoff lets the OS complete another process's link cleanup or
  // rename. Stop after about four seconds of waiting, without breaking a lock.
  wait: (attempt) =>
    attempt < 10 ? Effect.promise(() => delay(4 * 2 ** attempt, true)) : Effect.succeed(false),
  temporary: (path) => path + "." + randomUUID() + ".tmp",
};

export const local = (home: string, dir: string): Files["Service"] => {
  const invalid = { disk, parents: [], directory: "" };
  if (!isAbsolute(home) || !dir) return invalid;
  // A trailing separator would make lstat follow a directory symlink. Resolve only
  // after requiring a fully qualified drive on Windows, so no process cwd is read.
  if (
    system === "win32" &&
    (!/^[A-Za-z]:[\\/]/u.test(home) || (isAbsolute(dir) && !/^[A-Za-z]:[\\/]/u.test(dir)))
  )
    return invalid;
  // Check the relative path before joining. Walking above home and then back
  // into a directory with its name also crosses the boundary.
  if (!isAbsolute(dir) && normalize(dir).split(sep)[0] === "..") return invalid;
  const directory = resolve(isAbsolute(dir) ? dir : join(home, dir));
  if (system === "win32" && directory.slice(2).includes(":")) return invalid;
  const parents: string[] = [];
  let current = directory;
  while (dirname(current) !== current) {
    current = dirname(current);
    parents.unshift(current);
  }
  return parents.length ? { disk, directory, parents } : invalid;
};
