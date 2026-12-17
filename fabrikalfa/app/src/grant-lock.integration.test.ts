// L8, X1 (tickets 2667 and 3660): only Grant.ts asks for an access grant, joins the GitHub grant adapter, logs in as the
// App, declares a secret or starts Secrets, and only Grant.ts, Ask.ts and worker.ts reach the Worker's env. The lock is
// one oxlint override, in this package's own .oxlintrc.json: it is a rule on files, and code-graph holds only package
// edges. The law copies every tracked oxlint config, and each file they extend, into a temp tree, writes one more module with a drawn name
// and a drawn banned import, and runs oxlint there with no flags, as `pnpm lint:oxlint` does. A test file with the same
// import passes, and so does a module outside fabrikalfa/app/src.
import { execFileSync, spawnSync } from "node:child_process";
import { cpSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, relative, resolve } from "node:path";

import { describe, expect, it } from "@effect/vitest";
import { runsFor } from "@kalfa/quality/vitest";
import { Schema } from "effect";
import * as fc from "fast-check";

const root = resolve(import.meta.dirname, "../../..");
const oxlint = join(root, "node_modules/.bin/oxlint");

/** Each import X1 refuses outside its three files, written so the module uses what it imports. */
const banned = [
  'import { Secrets } from "@kalfa/secrets";\nexport const used = [Secrets];\n',
  'import { Secret } from "@kalfa/secrets";\nexport const used = [Secret];\n',
  'import * as Adapter from "@kalfa/codehost/github";\nexport const used = [Adapter];\n',
  'import { AccessGrant } from "@kalfa/codehost";\nexport const used = [AccessGrant];\n',
  'import * as Live from "@kalfa/github/live";\nexport const used = [Live];\n',
  'import { Login } from "@kalfa/github";\nexport const used = [Login];\n',
  'import { WorkerVersion } from "@kalfa/secrets/cloudflare";\nexport const used = [WorkerVersion];\n',
  'import { layer } from "@kalfa/secrets/cloudflare";\nexport const used = [layer];\n',
  'import { store } from "@kalfa/secrets/cloudflare";\nexport const used = [store];\n',
  'import { env } from "cloudflare:workers";\nexport const used = [env];\n',
  'import { WorkerEnvironment } from "@alchemy.run/cloudflare";\nexport const used = [WorkerEnvironment];\n',
];

const Extends = Schema.Struct({ extends: Schema.optionalKey(Schema.Array(Schema.String)) });

/** A config's `extends` list; its whole-line comments are taken out, as oxlint reads JSON with comments. */
const extendsOf = (file: string) =>
  Schema.decodeUnknownSync(Extends)(
    JSON.parse(
      readFileSync(file, "utf8")
        .split("\n")
        .filter((line) => !/^\s*\/\//.test(line))
        .join("\n"),
    ),
  ).extends ?? [];

/** Every tracked oxlint config, and each file one extends, by its path from the root. */
const configs = (): ReadonlyArray<string> => {
  const found = new Set<string>();
  const add = (file: string): void => {
    if (found.has(file)) {
      return;
    }

    found.add(file);

    for (const entry of extendsOf(join(root, file))) {
      add(relative(root, join(root, dirname(file), entry)));
    }
  };

  for (const file of execFileSync("git", ["ls-files", "--", "*.oxlintrc.json"], {
    cwd: root,
    encoding: "utf8",
  })
    .split("\n")
    .filter((line) => line !== "")) {
    add(file);
  }

  return [...found];
};

/** A temp tree with every oxlint config and what each extends, at their paths from the root. */
const tree = () => {
  const home = mkdtempSync(join(tmpdir(), "x1-lock-"));

  for (const file of configs()) {
    mkdirSync(dirname(join(home, file)), { recursive: true });
    cpSync(join(root, file), join(home, file));
  }

  return home;
};

/** Runs oxlint in `home` with no flags and answers its exit code and the files it reported on. */
const lint = (home: string) => {
  const run = spawnSync(oxlint, ["-f", "json"], { cwd: home, encoding: "utf8" });
  const out: {
    readonly diagnostics: ReadonlyArray<{ readonly code?: string; readonly filename: string }>;
  } = JSON.parse(run.stdout);

  return { status: run.status, found: out.diagnostics.map((d) => `${d.filename} ${d.code}`) };
};

const write = (home: string, file: string, text: string) => {
  mkdirSync(dirname(join(home, file)), { recursive: true });
  writeFileSync(join(home, file), text);
};

describe("L8: the X1 lock", () => {
  it("a new fabrikalfa/app module that reaches the grant, Secrets or the Worker's env fails lint; a test or another package does not", () => {
    fc.assert(
      fc.property(
        fc.stringMatching(/^[A-Z][A-Za-z]{0,11}$/),
        fc.constantFrom(...banned),
        (name, text) => {
          const home = tree();

          try {
            write(home, `fabrikalfa/app/src/${name}.ts`, text);
            expect(lint(home), text).toEqual({
              status: 1,
              found: [`fabrikalfa/app/src/${name}.ts eslint(no-restricted-imports)`],
            });

            rmSync(join(home, "fabrikalfa/app/src"), { recursive: true });
            write(home, `fabrikalfa/app/src/${name}.test.ts`, text);
            write(home, `kalfa/other/src/${name}.ts`, text);
            expect(lint(home), text).toEqual({ status: 0, found: [] });
          } finally {
            rmSync(home, { recursive: true, force: true });
          }
        },
      ),
      { numRuns: runsFor({ fast: banned.length, full: 100 }) },
    );
  });
});
