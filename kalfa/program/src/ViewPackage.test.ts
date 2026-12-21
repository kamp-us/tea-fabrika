// V13: what the view entry point's own files say. It reads the files at head as text, as L15 reads the ledger entry point's, and runs in memory
// on every pull request. A page imports the view, so its files may not bring the Ledger or a drawing library with them. The words it looks for
// are written in pieces, so this file does not hold them whole.
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";

import { expect, it } from "@effect/vitest";
import { Effect, Schema } from "effect";

const root = join(import.meta.dirname, "..");

const repo = join(root, "..", "..");

const part = (...pieces: ReadonlyArray<string>): string => pieces.join("");

const LEDGER = part("@kal", "fa/ledger");

const LayerRules = Schema.Struct({
  layers: Schema.Array(Schema.Struct({ name: Schema.String, paths: Schema.Array(Schema.String) })),
});

/** The product files a layer rule names, repo-relative: each path a file or a `*` pattern in one folder, but tests and test support. */
const ruleFiles = (rule: string): ReadonlyArray<string> => {
  const rules = Schema.decodeUnknownSync(Schema.fromJsonString(LayerRules))(
    readFileSync(join(repo, "layer-rules.json"), "utf8"),
  );
  const paths = rules.layers.find((layer) => layer.name === rule)?.paths ?? [];

  return paths.flatMap((path) => {
    const folder = path.slice(0, path.lastIndexOf("/"));
    const name = new RegExp(
      `^${path
        .slice(path.lastIndexOf("/") + 1)
        .replaceAll(".", "\\.")
        .replaceAll("*", ".*")}$`,
    );

    return readdirSync(join(repo, folder))
      .filter(
        (file) =>
          name.test(file) && !file.endsWith(".test.ts") && !file.endsWith(".test-support.ts"),
      )
      .map((file) => join(folder, file));
  });
};

/** Each module a source file names, and whether the whole statement is `import type`. */
const importsOf = (
  text: string,
): ReadonlyArray<{ readonly from: string; readonly typeOnly: boolean }> =>
  [...text.matchAll(/^(?:import|export)\s+(type\s+)?(?:[^;]*?\s+from\s+)?"([^"]+)";$/gms)].flatMap(
    (found) =>
      found[2] === undefined ? [] : [{ from: found[2], typeOnly: found[1] !== undefined }],
  );

/** Every file of this repository `start` reaches through run-time imports, repo-relative: `import type` and `export type` lines are not followed. */
const reachedFrom = (start: string): ReadonlyArray<string> => {
  const seen = new Set<string>([start]);
  const queue = [start];

  for (let file = queue.shift(); file !== undefined; file = queue.shift()) {
    for (const { from, typeOnly } of importsOf(readFileSync(join(repo, file), "utf8"))) {
      const next = join(file, "..", from);

      if (!typeOnly && from.startsWith(".") && !seen.has(next)) {
        seen.add(next);
        queue.push(next);
      }
    }
  }

  return [...seen];
};

const VIEW_RULE = part("kalfa-program", "-view");

const LEDGER_RULE = part("kalfa-program", "-ledger");

const REACT = part("re", "act");

// V13. Plant: import `Revision` from the Ledger as a value, and the type-only line is red; import the Ledger at run time in
// `internal/streams.ts`, and the reached line is red; import `ProcessLedger.ts`, and the ledger-rule line
// is red; import the drawing library in `ViewDefine.ts`, and the outside line is red; drop `admissions` or `outputStream` from the entry, and
// the exports line is red.
it.effect(
  "V13 scenario: the view's product files, the kalfa-program-view rule's paths but tests, import only effect, the Ledger with `import type` alone, and this package's files outside the ledger rule, and none names the drawing library; no file the entry reaches through run-time imports imports the Ledger or the drawing library at run time or is a file of the ledger entry point; and the entry exports exactly its sixteen names",
  () =>
    // scenario: the files at head, read as text; no generated input says what a file imports.
    Effect.gen(function* () {
      const files = ruleFiles(VIEW_RULE);
      const ledgerFiles = new Set(ruleFiles(LEDGER_RULE));

      expect(files.toSorted(), "the rule's product files").toEqual([
        "kalfa/program/src/ViewAdmission.ts",
        "kalfa/program/src/ViewDefine.ts",
        "kalfa/program/src/ViewEntry.ts",
        "kalfa/program/src/ViewPage.ts",
        "kalfa/program/src/view.ts",
      ]);
      expect(ledgerFiles.size, "the ledger rule's files are read").toBeGreaterThan(0);

      for (const file of files) {
        const text = readFileSync(join(repo, file), "utf8");
        const imported = importsOf(text);

        expect(imported.length, `${file}'s imports are read`).toBeGreaterThan(0);
        expect(
          imported.filter(
            ({ from }) =>
              from !== "effect" && !from.startsWith("effect/") && !from.startsWith("./"),
          ),
          `${file} imports only effect, the Ledger's types and this package's files`,
        ).toEqual(imported.filter(({ from, typeOnly }) => from === LEDGER && typeOnly));
        expect(
          imported.filter(
            ({ from }) => from.startsWith("./") && ledgerFiles.has(join(file, "..", from)),
          ),
          `${file} imports no file of the ledger entry point`,
        ).toEqual([]);
        expect(
          new RegExp(`\\b${REACT}\\b`, "i").test(text),
          `${file} names no drawing library`,
        ).toBe(false);
      }

      const reached = reachedFrom("kalfa/program/src/view.ts");

      expect(reached, "the walk reaches the core files the view uses").toEqual(
        expect.arrayContaining([
          "kalfa/program/src/ViewAdmission.ts",
          "kalfa/program/src/internal/streams.ts",
        ]),
      );

      for (const file of reached) {
        const runTime = importsOf(readFileSync(join(repo, file), "utf8")).filter(
          ({ typeOnly }) => !typeOnly,
        );

        expect(
          runTime.filter(
            ({ from }) => from === LEDGER || from.startsWith(`${LEDGER}/`) || from === REACT,
          ),
          `${file}, reached from the entry, imports neither the Ledger nor the drawing library at run time`,
        ).toEqual([]);
        expect(
          ledgerFiles.has(file),
          `${file}, reached from the entry, is no file of the ledger entry point`,
        ).toBe(false);
      }

      const entry = yield* Effect.promise(() => import("./view.ts"));

      expect(Object.keys(entry).toSorted(), "the entry's names").toEqual(
        [
          "define",
          "keyed",
          "props",
          "page",
          "press",
          "sent",
          "heard",
          "decodeEntry",
          "Shown",
          "Refused",
          "OutputEntry",
          "InboxAdmission",
          "LiveNameAdmission",
          "WriterAdmission",
          "admissions",
          "outputStream",
        ].toSorted(),
      );
    }),
);

/** A process name with a slash and a colon in it, as a pane's id may be. */
const NAME = "board/team:7";

// O8. Plants: drop the slash (`outputs` and the name); export `outputStream` from the ledger entry only (the view entry has none).
it.effect(
  "O8 scenario: the view entry's outputStream names a process's output stream: outputs/ and the process name whole, for a name with a slash and a colon",
  () =>
    // scenario: one string rule, read as it is; the export list is V13's.
    Effect.gen(function* () {
      const entry = yield* Effect.promise(() => import("./view.ts"));

      expect(entry.outputStream(NAME), "the kind first, then the name whole").toBe(
        `outputs/${NAME}`,
      );
    }),
);
