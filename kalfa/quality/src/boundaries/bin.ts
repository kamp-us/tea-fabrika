import { spawnSync } from "node:child_process";
import {
  existsSync,
  lstatSync,
  mkdtempSync,
  readFileSync,
  realpathSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { dirname, isAbsolute, join, normalize, relative, sep } from "node:path";

import { Schema } from "effect";

import { assemble } from "./Input.ts";

const rulesFile = "boundary-rules.json";
const Projects = Schema.fromJsonString(
  Schema.Array(Schema.Struct({ name: Schema.NonEmptyString, path: Schema.NonEmptyString })),
);
const readProjects = Schema.decodeUnknownSync(Projects);

type Edge = {
  readonly realpath: (path: string) => string;
  readonly stat: (path: string) => { isFile(): boolean; nlink: number } | undefined;
  readonly read: (path: string) => string;
  readonly scratch: () => string;
  readonly write: (path: string, text: string) => void;
  readonly remove: (path: string) => void;
  readonly command: (
    file: string,
    args: readonly string[],
    options: { cwd: string; stdio: "pipe" | "inherit" },
  ) => {
    status: number | null;
    signal?: string | null;
    error?: Error | undefined;
    stdout?: string | null;
    stderr?: string | null;
  };
  readonly report: (message: string) => void;
};

export const nodeEdge: Edge = {
  realpath: realpathSync.native,
  stat: (path) => lstatSync(path, { throwIfNoEntry: false }),
  read: (path) => readFileSync(path, "utf8"),
  scratch: () => mkdtempSync(join(tmpdir(), "boundary-rules-")),
  write: writeFileSync,
  remove: (path) => rmSync(path, { recursive: true, force: true }),
  command: (file, args, options) => spawnSync(file, args, { ...options, encoding: "utf8" }),
  report: (message) => console.error(message),
};

function ownedFile(edge: Edge, path: string, required: boolean) {
  const stat = edge.stat(path);
  if (stat === undefined && !required) return false;
  if (!stat?.isFile() || stat.nlink !== 1 || edge.realpath(path) !== path) {
    throw new Error(`${path}: expected an owned regular file`);
  }
  return true;
}

function readText(edge: Edge, path: string) {
  try {
    return edge.read(path);
  } catch (cause) {
    throw new Error(`${path}: ${cause instanceof Error ? cause.message : String(cause)}`, {
      cause,
    });
  }
}

function discover(edge: Edge, cwd: string) {
  const result = edge.command("pnpm", ["list", "--recursive", "--depth", "-1", "--json"], {
    cwd,
    stdio: "pipe",
  });
  if (result.error || result.status !== 0) {
    throw new Error(
      `pnpm list (${cwd}): ${result.error?.message ?? result.signal ?? result.status}: ${result.stderr ?? ""}`,
    );
  }
  let projects: typeof Projects.Type;
  try {
    projects = readProjects(result.stdout);
  } catch (cause) {
    throw new Error(
      `pnpm list (${cwd}): ${cause instanceof Error ? cause.message : String(cause)}`,
      { cause },
    );
  }
  const names = new Set<string>();
  const dirs = new Set<string>();
  const locals = [];
  for (const { name, path } of projects) {
    const rel = relative(cwd, path);
    if (
      !isAbsolute(path) ||
      normalize(path) !== path ||
      rel === ".." ||
      rel.startsWith(`..${sep}`) ||
      isAbsolute(rel) ||
      edge.realpath(path) !== path
    ) {
      throw new Error(
        `pnpm list: ${name} has a noncanonical or outside workspace directory ${path}`,
      );
    }
    if (names.has(name) || dirs.has(path))
      throw new Error(`pnpm list: duplicate workspace name or directory: ${name} (${path})`);
    names.add(name);
    dirs.add(path);
    ownedFile(edge, join(path, "package.json"), true);
    if (path === cwd) continue; // The fixed filename at the root holds central policy, never a local declaration.
    const file = join(path, rulesFile);
    if (ownedFile(edge, file, false))
      locals.push({ dir: rel.split(sep).join("/"), path: file, text: readText(edge, file) });
  }
  if (!dirs.has(cwd)) throw new Error(`pnpm list: missing workspace root ${cwd}`);
  return locals;
}

export function runBoundaries(cwd: string, edge = nodeEdge): number {
  try {
    const root = edge.realpath(cwd);
    const locals = discover(edge, root);
    const path = join(root, rulesFile);
    ownedFile(edge, path, true);
    const rules = assemble({ path, text: readText(edge, path) }, locals);
    const scratch = edge.scratch();
    try {
      const input = join(scratch, rulesFile);
      edge.write(input, JSON.stringify(rules));
      const result = edge.command(
        "code-graph",
        [".", "--boundaries", "--ci", "--boundary-rules", input],
        {
          cwd: root,
          stdio: "inherit",
        },
      );
      if (result.error || result.status === null) {
        throw new Error(
          `code-graph: ${result.error?.message ?? result.signal ?? "missing exit status"}`,
        );
      }
      return result.status;
    } finally {
      edge.remove(scratch);
    }
  } catch (error) {
    edge.report(error instanceof Error ? error.message : String(error));
    return 2;
  }
}

/** The nearest folder at or above `from` that holds a pnpm-workspace.yaml: the workspace whose rules this checks. */
const workspaceRoot = (from: string): string =>
  existsSync(join(from, "pnpm-workspace.yaml")) || dirname(from) === from
    ? from
    : workspaceRoot(dirname(from));

if (import.meta.main) process.exitCode = runBoundaries(workspaceRoot(process.cwd()));
