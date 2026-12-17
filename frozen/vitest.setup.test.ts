// The law for frozen's test setup: a `vitest run` in `frozen/` never touches the person's own home, `~/.fabrika` or
// `~/.tsh`. Today's app runs from this checkout every day, so a test that wrote to the real ones would hit the person
// who runs it. The setup file (`vitest.setup.ts`) has already run when this file loads.
import { userInfo } from "node:os";
import { isAbsolute, join, relative } from "node:path";

import { describe, expect, inject, it } from "vitest";

/** The socket path today's app may use, in bytes: `MAX_SOCKET_PATH` in `apps/fabrika/src/host/socket.ts`. */
const SOCKET_LIMIT = 103;

const XDG = ["XDG_CONFIG_HOME", "XDG_DATA_HOME", "XDG_CACHE_HOME", "XDG_STATE_HOME"];

const inside = (folder: string, path: string): boolean => {
  const from = relative(folder, path);
  return from !== "" && !from.startsWith("..") && !isAbsolute(from);
};

const env = (name: string): string => {
  const value = process.env[name];
  if (value === undefined) {
    throw new Error(`${name} is not set`);
  }
  return value;
};

describe("frozen's test home", () => {
  const folder = inject("runFolder");

  it("scenario: the run folder is provided to the worker", () => {
    expect(typeof folder).toBe("string");
    expect(isAbsolute(folder)).toBe(true);
  });

  it.each(["HOME", "FABRIKA_HOME", "TSH_HOME"])(
    "scenario: %s sits inside the run folder",
    (name) => {
      expect(inside(folder, env(name))).toBe(true);
    },
  );

  it("scenario: no home is the person's own", () => {
    const own = userInfo().homedir;
    for (const name of ["HOME", "FABRIKA_HOME", "TSH_HOME"]) {
      expect(env(name)).not.toBe(own);
      expect(inside(own, env(name))).toBe(false);
    }
  });

  it("scenario: tsh's home is under the fresh HOME, as `~/.tsh` is", () => {
    expect(env("TSH_HOME")).toBe(join(env("HOME"), ".tsh"));
  });

  it("scenario: FABRIKA_HOME is its own folder, not HOME", () => {
    expect(env("FABRIKA_HOME")).not.toBe(env("HOME"));
  });

  it("scenario: the host socket in FABRIKA_HOME fits the platform's limit", () => {
    expect(Buffer.byteLength(join(env("FABRIKA_HOME"), "host", "sock"))).toBeLessThan(SOCKET_LIMIT);
  });

  it("scenario: no XDG folder is set, so a program falls back to the fresh HOME", () => {
    for (const name of XDG) {
      expect(process.env[name]).toBeUndefined();
    }
  });
});
