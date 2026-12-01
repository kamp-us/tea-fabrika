import { execFileSync } from "node:child_process";
import { appendFileSync, mkdtempSync, readFileSync, realpathSync, renameSync, writeFileSync } from "node:fs";
import { isAbsolute, join, resolve } from "node:path";
import { Result, Schema } from "effect";
import { fileKind, isTestPath } from "./scheduled.mjs";

const Report = Schema.fromJsonString(Schema.Struct({ testResults: Schema.Array(Schema.Unknown) }));
const File = Schema.Struct({
  name: Schema.String,
  status: Schema.Literals(["passed", "failed"]),
  startTime: Schema.optionalKey(Schema.Unknown),
  endTime: Schema.optionalKey(Schema.Unknown),
  assertionResults: Schema.Array(Schema.Unknown),
});
const Case = Schema.Struct({
  status: Schema.Literals(["passed", "failed", "skipped", "todo", "pending"]),
  duration: Schema.optionalKey(Schema.Unknown),
});
const decodeReport = Schema.decodeUnknownResult(Report);
const decodeFile = Schema.decodeUnknownResult(File);
const decodeCase = Schema.decodeUnknownResult(Case);

const duration = (ms: unknown) => (typeof ms === "number" && Number.isFinite(ms) && ms >= 0 ? ms : null);
const span = (start: unknown, end: unknown) =>
  typeof start === "number" && typeof end === "number" ? duration(end - start) : null;

const producers =
  /^(?:(?:kalfa|next\/(?:apps|packages|programs))\/[\w-][\w.-]*|fabrikalfa|scripts|\.github\/ci|\.agents\/skills\/[\w-][\w.-]*\/scripts)$/;
const manifest = "/package.json";
const trackedFiles = (tree: string) =>
  new Set(
    tree.split("\0").flatMap((entry) => {
      const header = /^(?:100644|100755) blob [a-f0-9]+\t/.exec(entry);
      return header === null ? [] : [entry.slice(header[0].length)];
    }),
  );

const reportAt = (root: string, pkg: string, kind: StageIO["kind"]) => {
  let folder = root;
  for (const segment of [...pkg.split("/"), ".turbo"]) {
    folder = join(folder, segment);
    if (kind(folder) !== "directory") return undefined;
  }
  const path = join(folder, "test-report.json");
  return kind(path) === "file" ? path : undefined;
};

const testPath = (name: string, roots: readonly string[], pkg: string, tracked: ReadonlySet<string>) => {
  const root = roots.find((root) => name.startsWith(`${root}/`));
  const path = root === undefined ? name : name.slice(root.length + 1);
  return path.startsWith(`${pkg}/`) && isTestPath(path) && tracked.has(path) ? path : undefined;
};

const project = (raw: string, roots: readonly string[], pkg: string, tracked: ReadonlySet<string>) => {
  const report = decodeReport(raw);
  if (Result.isFailure(report)) return [];
  return report.success.testResults.flatMap((row) => {
    const file = decodeFile(row);
    if (Result.isFailure(file)) return [];
    const { name, status, startTime, endTime, assertionResults } = file.success;
    const path = testPath(name, roots, pkg, tracked);
    if (path === undefined) return [];
    const cases = assertionResults.flatMap((row, index) => {
      const test = decodeCase(row);
      if (Result.isFailure(test)) return [];
      return [{ ordinal: index + 1, status: test.success.status, durationMs: duration(test.success.duration) }];
    });
    return [{ path, status, durationMs: span(startTime, endTime), cases }];
  });
};

interface StageIO {
  readonly canonicalRoot: (path: string) => string;
  readonly trackedTree: (root: string) => string;
  readonly kind: typeof fileKind;
  readonly readText: (path: string) => string;
  readonly publish: (temp: string, bytes: string, output: string) => void;
}

const node: StageIO = {
  canonicalRoot: realpathSync,
  trackedTree: (root) => {
    const git = fileKind(join(root, ".git"));
    if (git !== "file" && git !== "directory") return "";
    return execFileSync("git", ["ls-tree", "-rz", "--full-tree", "HEAD"], {
      cwd: root,
      encoding: "utf8",
      stdio: ["ignore", "pipe", "ignore"],
    });
  },
  kind: fileKind,
  readText: (path) => readFileSync(path, "utf8"),
  publish: (temp, bytes, output) => {
    const folder = mkdtempSync(join(temp, "vitest-results-"));
    const draft = join(folder, ".draft");
    const path = join(folder, "vitest-results.json");
    writeFileSync(draft, bytes, { flag: "wx" });
    renameSync(draft, path);
    appendFileSync(output, `path=${path}\n`);
  },
};

/** Read the exact report for each tracked producer and publish one safe leg projection. */
export const stage = (env: NodeJS.ProcessEnv, io: StageIO = node): void => {
  const { GITHUB_WORKSPACE: workspace, RUNNER_TEMP: temp, GITHUB_OUTPUT: output } = env;
  if (
    !workspace ||
    !temp ||
    !output ||
    !isAbsolute(workspace) ||
    !isAbsolute(temp) ||
    !isAbsolute(output) ||
    /[\r\n]/.test(temp)
  )
    return;
  const canonical = io.canonicalRoot(workspace);
  const roots = [resolve(workspace), canonical].toSorted((a, b) => b.length - a.length);
  const tracked = trackedFiles(io.trackedTree(canonical));
  const files = [...tracked]
    .filter((path) => path.endsWith(manifest))
    .flatMap((manifestPath) => {
      const pkg = manifestPath.slice(0, -manifest.length);
      if (!producers.test(pkg) || !tracked.has(`${pkg}/vitest.config.ts`)) return [];
      try {
        const input = reportAt(canonical, pkg, io.kind);
        return input === undefined ? [] : project(io.readText(input), roots, pkg, tracked);
      } catch {
        return [];
      }
    });
  if (files.length > 0) io.publish(temp, JSON.stringify({ files }), output);
};

if (import.meta.main) {
  try {
    stage(process.env);
  } catch {
    process.exitCode = 1;
  }
}
