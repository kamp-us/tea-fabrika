import { join } from "node:path";

import { expect, it, vi } from "@effect/vitest";
import * as fc from "fast-check";

import { runsFor } from "../vitest/Depth.ts";
import { runBoundaries } from "./bin.ts";

const cwd = "/repo";
const rules = join(cwd, "boundary-rules.json");
const scratch = "/scratch/boundaries";
const root = {
  libraryRoots: ["kalfa"],
  libraries: { "kalfa/base": "base" },
  libraryTypes: { base: { imports: [], pure: false } },
};
const policy = (type = "local", imports: string[] = []) => ({ type, imports, pure: false });
const pnpm = ["list", "--recursive", "--depth", "-1", "--json"];
const graph = [
  ".",
  "--boundaries",
  "--ci",
  "--boundary-rules",
  join(scratch, "boundary-rules.json"),
];

function fixture(dirs = ["kalfa/local", "kalfa/absent"], status: number | null = 0) {
  const projects = [
    { name: "root", path: cwd },
    ...dirs.map((dir) => ({ name: dir, path: join(cwd, dir) })),
  ];
  const files = new Map([
    [rules, JSON.stringify(root)],
    ...projects.map(({ path }): [string, string] => [join(path, "package.json"), "{}"]),
  ]);
  const aliases = new Map<string, string>();
  const links = new Set<string>();
  const hardLinks = new Set<string>();
  const unreadable = new Set<string>();
  const writes = new Map<string, string>();
  const report = vi.fn<(message: string) => void>();
  const command = vi.fn(
    (
      file: string,
      _args: readonly string[],
      _options: { cwd: string; stdio: "pipe" | "inherit" },
    ) => (file === "pnpm" ? { status: 0, stdout: JSON.stringify(projects) } : { status }),
  );
  const edge = {
    realpath: (path: string) => aliases.get(path) ?? path,
    stat: (path: string) =>
      files.has(path)
        ? { isFile: () => !links.has(path), nlink: hardLinks.has(path) ? 2 : 1 }
        : undefined,
    read: (path: string) => {
      if (unreadable.has(path)) throw new Error("EACCES");
      return files.get(path) ?? "";
    },
    scratch: vi.fn(() => scratch),
    write: (path: string, text: string) => writes.set(path, text),
    remove: vi.fn(() => writes.clear()),
    command,
    report,
  };
  const local = (dir = dirs[0] ?? "kalfa/local") => join(cwd, dir, "boundary-rules.json");
  return {
    projects,
    files,
    aliases,
    links,
    hardLinks,
    unreadable,
    writes,
    edge,
    command,
    report,
    local,
  };
}

type Fixture = ReturnType<typeof fixture>;

function addProject(f: Fixture, name: string, path: string) {
  f.projects.push({ name, path });
  f.files.set(join(path, "package.json"), "{}");
}

function refuse({ edge, command, report, writes }: Fixture, identity: string) {
  expect(runBoundaries(cwd, edge)).not.toBe(0);
  expect(command.mock.calls.map(([file]) => file)).toEqual(["pnpm"]);
  expect(edge.scratch).not.toHaveBeenCalled();
  expect(writes.size).toBe(0);
  expect(report.mock.calls.flat().join("\n")).toContain(identity);
}

const badText = [
  ["truncated", '{"type":'],
  ["YAML", '{type: "local", imports: [], pure: false}'],
  ["JSON comments", '{"type":"local", /* comment */ "imports":[], "pure":false}'],
  ["JSON trailing comma", '{"type":"local", "imports":[], "pure":false,}'],
  ["duplicate", '{"type":"first", "type":"local", "imports":[], "pure":false}'],
  [
    "escaped duplicate with JSON CR whitespace",
    '{\r"type":"first",\r"t\\u0079pe":"local", "imports":[], "pure":false}',
  ],
  ["missing", '{"type":"local", "imports":[]}'],
  ["array", "[]"],
  ["null", "null"],
  ["wrong type", '{"type":"local", "imports":false, "pure":false}'],
  ["wrong pure", JSON.stringify({ ...policy(), pure: "false" })],
  ...["", "__proto__", "constructor", "toString", "Local", "local--type", "local\n"].map((id) => [
    `unsafe ${JSON.stringify(id)}`,
    JSON.stringify(policy(id)),
  ]),
  ...["path", "libraries", "allowImportNames", "libraryRoots"].map((key) => [
    `extra ${key}`,
    JSON.stringify({ ...policy(), [key]: "kalfa/local" }),
  ]),
];

it.each(badText)("vector: fails closed on declaration %s", (_, text) => {
  const f = fixture();
  f.files.set(f.local(), text);
  refuse(f, f.local());
});

it.each([
  '{"libraryRoots": [], "libraries": {}, "libraryTypes": {}, "other": [{"x": 1, "\\u0078": 2}]}',
  JSON.stringify({ ...root, libraries: [] }),
  JSON.stringify({ ...root, libraryTypes: [] }),
  JSON.stringify({ ...root, libraryRoots: ["../kalfa"] }),
  JSON.stringify({ ...root, libraries: { "kalfa/base": "constructor" } }),
])("vector: fails closed on bad root input %s", (text) => {
  const f = fixture();
  f.files.set(rules, text);
  refuse(f, rules);
});

it.each<[string, (f: Fixture) => void, string]>([
  ["unreadable file", (f) => f.unreadable.add(f.local()), "kalfa/local/boundary-rules.json"],
  ["symlinked declaration", (f) => f.links.add(f.local()), "kalfa/local/boundary-rules.json"],
  [
    "symlinked manifest",
    (f) => f.links.add(join(cwd, "kalfa/local/package.json")),
    "kalfa/local/package.json",
  ],
  ["hard-linked declaration", (f) => f.hardLinks.add(f.local()), "kalfa/local/boundary-rules.json"],
  [
    "hard-linked manifest",
    (f) => f.hardLinks.add(join(cwd, "kalfa/local/package.json")),
    "kalfa/local/package.json",
  ],
  [
    "symlinked directory",
    (f) => f.aliases.set(join(cwd, "kalfa/local"), join(cwd, "kalfa/elsewhere")),
    "kalfa/local",
  ],
  ["escape", (f) => addProject(f, "escaped", "/outside"), "/outside"],
  ["noncanonical path", (f) => addProject(f, "alias", `${cwd}/kalfa/../kalfa/alias`), "alias"],
  ["root declaration", (f) => f.files.set(rules, JSON.stringify(policy())), rules],
  [
    "duplicate workspace name",
    (f) => addProject(f, "kalfa/local", join(cwd, "kalfa/other")),
    "kalfa/local",
  ],
  [
    "duplicate workspace dir",
    (f) => addProject(f, "other", join(cwd, "kalfa/absent")),
    "kalfa/absent",
  ],
  ["missing census root", (f) => f.projects.shift(), cwd],
  ["malformed census", (f) => f.command.mockReturnValue({ status: 0, stdout: "not JSON" }), "pnpm"],
  [
    "relative census path",
    (f) => f.projects.push({ name: "relative", path: "relative" }),
    "relative",
  ],
  [
    "failed census",
    (f) => f.command.mockReturnValue({ status: 1, stdout: JSON.stringify(f.projects) }),
    "pnpm",
  ],
])("vector: fails closed on %s", (_, breakInput, identity) => {
  const f = fixture();
  f.files.set(f.local(), JSON.stringify(policy()));
  breakInput(f);
  refuse(f, identity);
});

it("refuses ineligible owners, collisions and bad imports regardless of discovery order", () => {
  fc.assert(
    fc.property(fc.stringMatching(/^[a-z][a-z0-9]{0,8}$/), fc.boolean(), (name, reverse) => {
      const dir = `kalfa/first-${name}`;
      const sibling = `kalfa-sibling/${name}`;
      const type = `local-${name}`;
      const cases = [
        { dirs: [dir, sibling], declarations: [[sibling, policy(type)]] },
        { dirs: [dir, "kalfa/base"], declarations: [["kalfa/base", policy(type)]] },
        { dirs: [dir], declarations: [[dir, policy("base")]] },
        {
          dirs: [dir, "kalfa/other"],
          declarations: [
            [dir, policy(type)],
            ["kalfa/other", policy(type)],
          ],
        },
        { dirs: [dir], declarations: [[dir, policy(type, ["base", "base"])]] },
        { dirs: [dir], declarations: [[dir, policy(type, ["unlisted-type"])]] },
      ] satisfies { dirs: string[]; declarations: [string, ReturnType<typeof policy>][] }[];
      for (const { dirs, declarations } of cases) {
        const f = fixture(reverse ? dirs.toReversed() : dirs);
        for (const [owner, declaration] of declarations)
          f.files.set(f.local(owner), JSON.stringify(declaration));
        refuse(f, "boundary-rules.json");
      }
    }),
    { numRuns: runsFor({ fast: 10, full: 50 }) },
  );
});

it.each([0, 1, 2, 42])(
  "pinned: Code Graph status %i passes through, with inherited streams and one removed rules file",
  (status) => {
    const f = fixture(undefined, status);
    f.files.set(f.local(), JSON.stringify(policy()));
    f.files.set(f.local("kalfa/off-census"), "not read");
    f.command.mockImplementationOnce(() => ({ status: 0, stdout: JSON.stringify(f.projects) }));
    f.command.mockImplementationOnce(() => {
      expect([...f.writes.keys()]).toEqual([graph[4]]);
      expect(JSON.parse(f.writes.get(graph[4] ?? "") ?? "")).toEqual({
        ...root,
        libraries: { ...root.libraries, "kalfa/local": "local" },
        libraryTypes: { ...root.libraryTypes, local: { imports: [], pure: false } },
      });
      return { status };
    });
    expect(runBoundaries(cwd, f.edge)).toBe(status);
    expect(f.command.mock.calls).toEqual([
      ["pnpm", pnpm, { cwd, stdio: "pipe" }],
      ["code-graph", graph, { cwd, stdio: "inherit" }],
    ]);
    expect(f.edge.scratch).toHaveBeenCalledOnce();
    expect(f.edge.remove).toHaveBeenCalledExactlyOnceWith(scratch);
    expect(f.writes.size).toBe(0);
    expect(f.report).not.toHaveBeenCalled();
  },
);

it.each([
  { status: null, error: new Error("ENOENT") },
  { status: null, signal: "SIGTERM" },
])("vector: Code Graph process failure %j is reported and cleaned up", (result) => {
  const f = fixture();
  f.command.mockImplementationOnce(() => ({ status: 0, stdout: JSON.stringify(f.projects) }));
  f.command.mockImplementationOnce(() => result);
  expect(runBoundaries(cwd, f.edge)).not.toBe(0);
  expect(f.edge.remove).toHaveBeenCalledExactlyOnceWith(scratch);
  expect(f.writes.size).toBe(0);
  expect(f.report.mock.calls.flat().join("\n")).toContain("code-graph");
});
