// A small git tree for the text rules' laws (no-em-dash.test.ts, no-home-path.test.ts, tracked-text.test.ts): the
// files given, each staged unless it is listed as untracked, with the repo's own `.oxlintrc.json` unless a law gives
// its own. Each tree sits in one temp folder per test file, removed after the file's laws.
import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { Record as Rec } from "effect";

const REAL_CONFIG = readFileSync(join(import.meta.dirname, "..", ".oxlintrc.json"), "utf8");

/** What a tree holds: tracked files, untracked ones, tracked symlinks (path to target), and a config's text. */
export interface Tree {
  readonly files: Readonly<Record<string, string | Uint8Array>>;
  readonly untracked?: Readonly<Record<string, string>>;
  readonly links?: Readonly<Record<string, string>>;
  readonly config?: string;
}

/** One folder for a test file's trees, and its cleanup for `afterAll`. */
export const trees = () => {
  const home = mkdtempSync(join(tmpdir(), "tracked-text-"));
  let made = 0;

  const git = (root: string, ...args: ReadonlyArray<string>) => {
    const ran = spawnSync("git", ["-c", "user.name=Tests", "-c", "user.email=tests@example.invalid", ...args], {
      cwd: root,
      encoding: "utf8",
    });

    if (ran.status !== 0) {
      throw new Error(`git ${args.join(" ")}: ${ran.stderr}`);
    }
  };

  /** Writes a new tree and answers its root. */
  const tree = ({ files, untracked = {}, links = {}, config = REAL_CONFIG }: Tree): string => {
    made += 1;
    const root = join(home, String(made));
    mkdirSync(root);
    git(root, "init", "-q");

    const write = (path: string, body: string | Uint8Array) => {
      mkdirSync(dirname(join(root, path)), { recursive: true });
      writeFileSync(join(root, path), body);
    };

    write(".oxlintrc.json", config);

    for (const [path, body] of Rec.toEntries(files)) {
      write(path, body);
    }

    for (const [path, target] of Rec.toEntries(links)) {
      mkdirSync(dirname(join(root, path)), { recursive: true });
      symlinkSync(target, join(root, path));
    }

    git(root, "add", "-A", "--", ".oxlintrc.json", ...Rec.keys(files), ...Rec.keys(links));

    for (const [path, body] of Rec.toEntries(untracked)) {
      write(path, body);
    }

    return root;
  };

  return { tree, remove: () => rmSync(home, { recursive: true, force: true }) };
};

/** The kinds of file a place sits in: two that oxlint lints, four that tracked-text.ts reads. */
export type Kind = "ts" | "tsx" | "md" | "json" | "yaml" | "sh";

/**
 * One place a hit can sit: its file kind, whether it sits inside a quoted string (where a lone backslash
 * is written doubled), and its lines, the last holding `@@` once where the hit goes. `i` keeps names apart.
 */
export interface Place {
  readonly name: string;
  readonly kind: Kind;
  readonly quoted: boolean;
  readonly lines: (i: number) => ReadonlyArray<string>;
}

/** Every place of the plan's place list (d): line start, after a space, a quote, a backtick, `(`, `=` or `file://`, in a string, a template, a comment and JSX text, and in each text file kind. */
export const PLACES: ReadonlyArray<Place> = [
  { name: "template line start", kind: "ts", quoted: true, lines: (i) => [`export const t${i} = \``, "@@/work`;"] },
  { name: "comment after a space", kind: "ts", quoted: false, lines: () => ["// see @@/work"] },
  { name: "string after a double quote", kind: "ts", quoted: true, lines: (i) => [`export const d${i} = "@@/work";`] },
  { name: "string after a single quote", kind: "ts", quoted: true, lines: (i) => [`export const q${i} = '@@/work';`] },
  { name: "template after a backtick", kind: "ts", quoted: true, lines: (i) => [`export const b${i} = \`@@/work\`;`] },
  { name: "comment after (", kind: "ts", quoted: false, lines: () => ["// (@@/work)"] },
  { name: "block comment after =", kind: "ts", quoted: false, lines: () => ["/* path=@@/work */"] },
  { name: "string after file://", kind: "ts", quoted: true, lines: (i) => [`export const u${i} = "file://@@/work";`] },
  { name: "JSX text", kind: "tsx", quoted: false, lines: (i) => [`export const j${i} = <p>@@/work</p>;`] },
  { name: "tsx comment", kind: "tsx", quoted: false, lines: () => ["// @@/work"] },
  { name: "Markdown line start", kind: "md", quoted: false, lines: () => ["@@/work"] },
  { name: "Markdown after a space", kind: "md", quoted: false, lines: () => ["See @@/work here."] },
  { name: "Markdown after a backtick", kind: "md", quoted: false, lines: () => ["Run `@@/work` once."] },
  { name: "Markdown after (", kind: "md", quoted: false, lines: () => ["A link (@@/work)."] },
  { name: "JSON string", kind: "json", quoted: true, lines: () => ['{ "path": "@@/work" }'] },
  { name: "YAML after a space", kind: "yaml", quoted: false, lines: () => ["path: @@/work"] },
  { name: "YAML string", kind: "yaml", quoted: false, lines: () => ["link: 'file://@@/work'"] },
  { name: "shell after a space", kind: "sh", quoted: false, lines: () => ["cd @@/work"] },
  { name: "shell after =", kind: "sh", quoted: false, lines: () => ["DIR=@@/work"] },
  { name: "shell after a double quote", kind: "sh", quoted: false, lines: () => ['open "@@/work"'] },
];

/** Where each kind of file sits in a planted tree, at a path no allow list names. */
export const FILE_OF: Readonly<Record<Kind, string>> = {
  ts: "packages/planted/src/text.ts",
  tsx: "packages/planted/src/text.tsx",
  md: "docs/planted.md",
  json: "docs/planted.json",
  yaml: "docs/planted.yaml",
  sh: "scripts/planted.sh",
};

const UTF8 = new TextEncoder();

/**
 * The files that put each hit at its place, `hits[i]` at `PLACES[i]` as `render` writes it there, and each file's
 * expected fires as `line:column`, the column counting UTF-8 bytes from 1 as oxlint does. `at(hit)` says where in
 * a hit's own text each fire starts, in UTF-16 units: none for a look-alike.
 */
export const placed = (
  hits: ReadonlyArray<string>,
  render: (hit: string, place: Place) => string,
  at: (written: string) => ReadonlyArray<number>,
) => {
  const lines: Record<string, Array<string>> = {};
  const fires: Record<string, Array<string>> = {};

  PLACES.forEach((place, i) => {
    const file = FILE_OF[place.kind];
    const into = (lines[file] ??= []);
    const expected = (fires[file] ??= []);
    const written = render(hits[i] ?? "", place);

    for (const line of place.lines(i)) {
      const mark = line.indexOf("@@");

      if (mark !== -1) {
        for (const start of at(written)) {
          expected.push(`${into.length + 1}:${UTF8.encode(line.slice(0, mark) + written.slice(0, start)).length + 1}`);
        }
      }

      into.push(line.replace("@@", () => written));
    }
  });

  return {
    files: Rec.map(lines, (each) => `${each.join("\n")}\n`),
    fires,
  };
};
