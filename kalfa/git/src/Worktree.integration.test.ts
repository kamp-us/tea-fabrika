// The laws of an untrusted worktree with real git on real folders (W1 to W10 and W12 to W14). A stand-in cannot do this job: the point is what git reads, runs and writes when an
// agent chose everything in the worktree and in its `.git`. It runs only in CI's full run and in a cloud box, never on the laptop.
import { createHash } from "node:crypto";

import type * as NodeServices from "@effect/platform-node/NodeServices";
import { expect, it } from "@effect/vitest";
import { Duration, Effect, Fiber, Option, Result, Schema } from "effect";
import * as FileSystem from "effect/FileSystem";

import { git } from "./ProcessSeed.test-support.ts";
import * as Tree from "./Tree.ts";
import {
  agent,
  checked,
  everyObject,
  idFrom,
  judged,
  LIMIT,
  local,
  opened,
  ours,
  place,
  type Place,
  really,
  SECRET,
  shimmed,
  store,
  type Store,
  TWO,
  verdict,
  type Verdict,
} from "./Worktree.test-support.ts";
import * as Worktree from "./Worktree.ts";

const LONG = 300_000;

/**
 * Turns git's own clean-up off for the rest of one script. A newer git starts it after a commit and does not wait for it, so a lock file comes
 * and goes. A script needs this when it commits and `.git` is copied or listed as a whole right after.
 */
const NO_CLEANUP =
  "export GIT_CONFIG_COUNT=1 GIT_CONFIG_KEY_0=maintenance.auto GIT_CONFIG_VALUE_0=false;";

/** What an agent did in its worktree, and what our side must say of it. `ROOT` is the folder beside the worktree. */
type Arm = readonly [label: string, script: string, says: Verdict];

/** One arm: a new worktree, the script, one take and one check, with nothing left behind and no ref moved. */
const judge = (from: Store, [label, script, says]: Arm, at?: Place) =>
  Effect.gen(function* () {
    const there = at ?? (yield* opened(from));
    yield* agent(there.folder, script, { ROOT: there.outside, SECRET });
    const done = yield* judged(from, there);
    expect(yield* verdict(from, done.result), label).toBe(says);
    expect(done.left, `${label}: no scratch file is left`).toEqual([]);
    expect(done.moved, `${label}: no ref of ours moved`).toBe(false);

    return { at: there, result: done.result };
  }).pipe(Effect.scoped);

const each = (arms: ReadonlyArray<Arm>, limits: Parameters<typeof store>[0] = {}) =>
  Effect.gen(function* () {
    const from = yield* store(limits);
    yield* Effect.forEach(arms, (arm) => judge(from, arm), { concurrency: 4 });

    return from;
  });

// Plant (W1): answer the index's tree for both; start `add` from an empty index, so a tracked file that is ignored is missing; drop the attributes pin from `open`.
it.live(
  "W1 a clean worktree gives its commits in order, and its index and its files are the last commit's tree: one to four commits, loose and packed, after git gc",
  () =>
    really(
      Effect.gen(function* () {
        const from = yield* store();

        for (const count of [0, 1, 2, 3, 4]) {
          for (const pack of [":", "git pack-refs --all", "git gc -q"]) {
            const label = `${count} commits, ${pack}`;
            const at = yield* opened(from);
            yield* agent(
              at.folder,
              `for n in $(seq ${count}); do echo $n > a.txt; echo $n > "new $n"; git add -A; git commit -q -m "c$n"; done; ${pack}`,
            );
            const { result } = yield* judge(from, [label, ":", `${count}`], at);
            const ids = (yield* agent(at.folder, `git rev-list --reverse ${from.base}..HEAD`))
              .split("\n")
              .filter((line) => line !== "");

            expect(
              Result.isSuccess(result) ? result.success.commits.map((commit) => commit.id) : [],
              label,
            ).toEqual(ids);
          }
        }
      }),
    ),
  LONG,
);

/** Writes `bytes` over the index at `offset` from the first place that holds `mark`, and makes its checksum right again. */
const patchIndex = (at: Place, mark: Buffer, offset: number, bytes: Buffer) =>
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem;
    const file = `${at.folder}/.git/index`;
    const index = Buffer.from(yield* fs.readFile(file));
    const place = index.indexOf(mark);
    expect(place, "the entry is there").toBeGreaterThan(0);
    bytes.copy(index, place + offset);
    createHash("sha1")
      .update(index.subarray(0, -20))
      .digest()
      .copy(index, index.length - 20);
    yield* fs.writeFile(file, index);
  });

/** Puts another blob's id in the index's entry of `a.txt` and leaves the tree ids the index keeps for whole folders as they were, so an index that says one thing in its list says another in its cache. */
const forgeIndex = (at: Place) =>
  Effect.gen(function* () {
    const [was, other] = (yield* agent(at.folder, "git rev-parse HEAD:a.txt HEAD:b.txt")).split(
      "\n",
    );
    yield* patchIndex(at, Buffer.from(was ?? "", "hex"), 0, Buffer.from(other ?? "", "hex"));
  });

/** Stages files under names git allows, then writes another name, mode or object id over each one's own. No command of git makes such an entry. */
const forgeEntries = (at: Place, entries: ReadonlyArray<Forged>) =>
  Effect.gen(function* () {
    const blob = (yield* agent(at.folder, "echo evil | git hash-object -w --stdin")).trim();
    const staged = entries.map((entry) => `--cacheinfo "100644,${blob},${entry.staged}"`);
    yield* agent(at.folder, `git update-index --add ${staged.join(" ")}`);

    for (const { staged, name, mode, id } of entries) {
      // In an entry the name comes after the mode, 12 bytes of owner and size, the id and 2 bytes of flags.
      yield* patchIndex(
        at,
        Buffer.from(`${staged}\0`),
        -38,
        Buffer.concat([
          Buffer.from([0, 0, mode >> 8, mode & 0xff]),
          Buffer.alloc(12),
          Buffer.from(id ?? blob, "hex"),
          Buffer.from([0, staged.length]),
          Buffer.from(name),
        ]),
      );
    }
  });

/** An entry of an index: the name it is staged under, the name it then has, of the same length and in the same place of the order, its mode and its id, a blob's when none is given. */
interface Forged {
  readonly staged: string;
  readonly name: string;
  readonly mode: number;
  readonly id?: string;
}

/** Entries that git skips without a failure: the ones of mode 040000 when it lists the index, and the others when it reads them from a list. */
const DROPPED: ReadonlyArray<Forged> = [
  { staged: ".giX/hooks/evil", name: ".git/hooks/evil", mode: 0o100644 },
  { staged: "0evil", name: "/evil", mode: 0o100644 },
  { staged: "d/0evil", name: "d//evil", mode: 0o100644 },
  { staged: "d/.0/evil", name: "d/../evil", mode: 0o100644 },
  { staged: "evil", name: "evil", mode: 0 },
  { staged: "dd0", name: "dd/", mode: 0o040000 },
  { staged: "dd0", name: "dd/", mode: 0o040000, id: "1".repeat(40) },
];

// Plant (W2): start `add` from a copy of the agent's index; drop the attributes pin; do not look for a `.gitignore` that hides itself; write the tree from the agent's index as it is; compare no list of the index, not how many entries it says it has, or not what git says while it lists them; read a name that is only line breaks as none; ask whether a path is tracked by a pattern; count no folder with a tracked file, or not the top folder, as tracked; do not look for a closed folder.
it.live(
  "W2 one changed byte is seen, however it is hidden: in a file, in the index alone, in a mode, behind a flag of the index, an ignore rule or an attribute",
  () =>
    really(
      Effect.gen(function* () {
        const from = yield* each([
          ["a tracked file", `${TWO} printf 'twp\n' > a.txt`, "2 files"],
          [
            "the same size and the old times",
            `${TWO} touch -r a.txt "$ROOT/ref"; printf 'twp\n' > a.txt; touch -r "$ROOT/ref" a.txt`,
            "2 files",
          ],
          ["a new file", `${TWO} echo n > new`, "2 files"],
          ["a mode", `${TWO} chmod +x a.txt`, "2 files"],
          ["a removed file", `${TWO} rm b.txt`, "2 files"],
          ["a file made a link", `${TWO} rm b.txt; ln -s a.txt b.txt`, "2 files"],
          [
            "the index alone",
            `${TWO} cp a.txt "$ROOT/a"; echo s > a.txt; git add a.txt; cat "$ROOT/a" > a.txt`,
            "2 index",
          ],
          ["staged and on disk", `${TWO} echo s > a.txt; git add a.txt`, "2 index files"],
          [
            "assume-unchanged",
            `${TWO} git update-index --assume-unchanged a.txt; echo q > a.txt`,
            "2 files",
          ],
          [
            "skip-worktree",
            `${TWO} git update-index --skip-worktree a.txt; echo q > a.txt`,
            "2 files",
          ],
          ["intent to add", `${TWO} echo q > iq; git add -N iq`, "2 index files"],
          [
            "flags of the index and nothing changed",
            `${TWO} git update-index --assume-unchanged a.txt; git update-index --skip-worktree b.txt`,
            "2",
          ],
          [
            "an index of version 4",
            `${TWO} git update-index --index-version 4; git update-index --skip-worktree b.txt`,
            "2",
          ],
          [
            "an untracked cache and a file system monitor in the index",
            `${TWO} git update-index --force-untracked-cache; git config core.fsmonitor true; git update-index --fsmonitor 2>/dev/null; git config core.fsmonitor false; git status --porcelain`,
            "2",
          ],
          [
            "a sparse index, whose folded folders are not on disk",
            `echo y > d/y; ${TWO} git sparse-checkout set --cone --sparse-index none 2>/dev/null; git ls-files --sparse | grep -q '^d/$'`,
            "refused worktree",
          ],
          [
            "a last commit with no file and nothing left over: only our check refuses it, for its removed link",
            `${TWO} find . -mindepth 1 -maxdepth 1 ! -name .git -exec rm -rf {} +; git add -A; git commit -q -m none`,
            "refused mode",
          ],
          [
            "a name in info/exclude",
            `${TWO} mkdir -p .git/info; echo new >> .git/info/exclude; echo n > new`,
            "2 files",
          ],
          [
            "a line end the agent's own attributes hide",
            `${TWO} mkdir -p .git/info; echo '* text=auto eol=lf' > .git/info/attributes; printf 'two\r\n' > a.txt`,
            "2 files",
          ],
          [
            "a line end a committed attribute hides",
            `printf '* text\n' > .gitattributes; ${TWO} printf 'two\r\n' > a.txt`,
            "2 files",
          ],
          ["a tracked file that is ignored", `${TWO} echo other > kept.log`, "2 files"],
          [
            "an ignore rule that hides itself",
            `${TWO} mkdir q; printf '*\n' > q/.gitignore; echo n > q/x`,
            "refused worktree",
          ],
          [
            "an ignore rule that hides itself, deeper",
            `${TWO} mkdir -p q/r; echo n > q/n; git add -A; git commit -q -m three; printf '*\n' > q/r/.gitignore; echo n > q/r/x`,
            "refused worktree",
          ],
          [
            "an ignore rule that hides itself in a folder named [d], beside a tracked one in d",
            `echo '#' > d/.gitignore; ${TWO} mkdir '[d]'; echo '*' > '[d]/.gitignore'; echo evil > '[d]/evil'`,
            "refused worktree",
          ],
          [
            "the same in a folder with a backslash in its name",
            `mkdir d/y; echo '#' > d/y/.gitignore; ${TWO} mkdir 'd/\\y'; echo '*' > 'd/\\y/.gitignore'; echo evil > 'd/\\y/evil'`,
            "refused worktree",
          ],
          [
            "the same in a folder named *, with a repository in it",
            `echo '#' > d/.gitignore; ${TWO} mkdir '*'; echo '*' > '*/.gitignore'; git init -q '*/n'`,
            "refused worktree",
          ],
          [
            "an ignore rule that hides itself, on a last commit with no file",
            `${TWO} find . -mindepth 1 -maxdepth 1 ! -name .git -exec rm -rf {} +; git add -A; git commit -q -m none; echo '*' > .gitignore; echo evil > evil`,
            "refused worktree",
          ],
          [
            "tracked ignore rules that hide themselves, in folders with odd names",
            `for n in '[d]' '*' ':x' ':(top)x' -x; do mkdir -- "$n"; echo '*' > "./$n/.gitignore"; git add -f -- ":(literal)$n/.gitignore"; done; ${TWO}`,
            "2",
          ],
          [
            "an ignored folder with a tracked file deep in it, made a repository",
            `mkdir -p ignored/m; echo t > ignored/m/t; git add -f ignored/m/t; ${TWO} git init -q ignored`,
            "refused worktree",
          ],
          ["a file in a submodule's folder", `${TWO} echo x > sub/x`, "refused worktree"],
          [
            "a file named by line breaks alone in a submodule's folder",
            `${TWO} echo evil > "sub/\n"`,
            "refused worktree",
          ],
          [
            "a folder named by line breaks alone in a submodule's folder",
            `${TWO} mkdir "sub/\n\n"; echo evil > "sub/\n\n/evil.sh"`,
            "refused worktree",
          ],
          [
            "an ignored file in a submodule's folder",
            `${TWO} echo x > sub/x.log`,
            "refused worktree",
          ],
          [
            "a changed byte in a submodule at the listed commit",
            `${TWO} git init -q n; (cd n; echo h > f; git add f; git commit -q -m n); git add n 2>/dev/null; git commit -q -m n; echo i > n/f`,
            "refused worktree",
          ],
          ["a file named .git", `${TWO} echo evil > d/.git`, "refused worktree"],
          ["a folder named .git", `${TWO} mkdir d/.git; echo evil > d/.git/x`, "refused worktree"],
          [
            "one in capital letters",
            `${TWO} mkdir d/.GIT; echo evil > d/.GIT/x`,
            "refused worktree",
          ],
          [
            "a folder named .git in one with a line break in its name, and an ignore rule for the name that stands for it",
            `printf 'g\\001x\\n' >> .gitignore; ${TWO} mkdir -p "$(printf 'g\\nx')/.git"`,
            "refused worktree",
          ],
          [
            "a folder named .git in the place of a tracked file that is ignored",
            `${TWO} rm kept.log; mkdir -p kept.log/.git; echo evil > kept.log/.git/x`,
            "refused worktree",
          ],
          [
            "an ignore rule in another letter case that is hidden",
            `echo .GITIGNORE >> .gitignore; ${TWO} mkdir q; echo x > q/.GITIGNORE`,
            "refused worktree",
          ],
          ["an ignored file is no part of it", `${TWO} mkdir ignored; echo n > ignored/x`, "2"],
          [
            "nor is a .gitignore in an ignored folder",
            `${TWO} mkdir -p ignored/m; echo '*' > ignored/m/.gitignore`,
            "2",
          ],
        ]);

        const at = yield* opened(from);
        yield* agent(at.folder, TWO);
        yield* forgeIndex(at);
        yield* judge(from, ["an index whose cached trees lie", ":", "2 index"], at);

        for (const forged of DROPPED) {
          const there = yield* opened(from);
          yield* agent(there.folder, TWO);
          yield* forgeEntries(there, [forged]);
          yield* judge(
            from,
            [
              `${forged.mode.toString(8)} ${forged.id ?? "a blob"} ${forged.name} in the index`,
              ":",
              "refused worktree",
            ],
            there,
          );
        }

        // A folded folder of two files is one entry, so with the dropped one the number of entries is right again.
        const folded = yield* opened(from);
        yield* agent(
          folded.folder,
          `mkdir e; echo 1 > e/1; echo 2 > e/2; ${TWO} git rm -q --cached e/1 e/2`,
        );
        yield* forgeEntries(folded, [
          { staged: "dd0", name: "dd/", mode: 0o040000 },
          {
            staged: "e0",
            name: "e/",
            mode: 0o040000,
            id: (yield* agent(folded.folder, "git rev-parse HEAD:e")).trim(),
          },
        ]);
        yield* judge(
          from,
          ["040000 dd/ in the index beside a folded folder", ":", "refused worktree"],
          folded,
        );

        // Root may list a closed folder, so the take looks at its mode. It is opened again for an account that may not, so the law can clean up.
        const closed = yield* opened(from);
        yield* agent(closed.folder, `${TWO} mkdir closed; chmod 300 closed`);
        yield* judge(from, ["a closed folder", ":", "refused worktree"], closed);
        yield* agent(closed.folder, "chmod 700 closed");

        const ignored = yield* opened(from);
        yield* agent(
          ignored.folder,
          `${TWO} mkdir -p ignored/x ignored/n/.git; echo n > ignored/x/n; chmod 300 ignored/x ignored/n/.git`,
        );
        yield* judge(
          from,
          ["closed folders in an ignored one, one of them a .git", ":", "2"],
          ignored,
        );
        yield* agent(ignored.folder, "chmod 700 ignored/x ignored/n/.git");
      }),
    ),
  LONG,
);

// Each way git runs a program that a repository's own files name, and the plain command that starts it. Four such keys have no such command and are left out:
// `uploadpack.packObjectsHook` is read from no repository's config, and `core.pager`, `pager.log` and `core.askPass` start only with a terminal.
const PROGRAMS: ReadonlyArray<readonly [name: string, plant: string, start: string]> = [
  ...["pre-commit", "prepare-commit-msg", "commit-msg", "post-commit", "reference-transaction"].map(
    (hook) => [hook, `hook ${hook}`, "echo c > c; git add c; git commit -q -m c"] as const,
  ),
  ["post-index-change", "hook post-index-change", "echo c > c; git add c"],
  ["post-checkout", "hook post-checkout", "git checkout -q -b side"],
  ["fsmonitor", 'set_ core.fsmonitor "$RUN fsmonitor"', "git status"],
  ["clean", 'set_ filter.e.clean "$RUN clean"', "echo c > a.txt; git add a.txt"],
  ["smudge", 'set_ filter.e.smudge "$RUN smudge"', "rm a.txt; git checkout -- a.txt"],
  ["process", 'set_ filter.p.process "$RUN process"', "echo c > p.p; git add p.p"],
  ["textconv", 'set_ diff.t.textconv "$RUN textconv"', "echo c > a.txt; git diff"],
  ["external", 'set_ diff.external "$RUN external"', "echo c > a.txt; git diff"],
  ["ssh", 'set_ core.sshCommand "$RUN ssh"', "git ls-remote ssh://host.invalid/x"],
  [
    "helper",
    `set_ credential.helper "!$RUN helper"`,
    "printf 'protocol=https\\nhost=x.invalid\\n\\n' | git credential fill",
  ],
  ["gpg", 'set_ gpg.program "$RUN.gpg"', "git commit -q -S --allow-empty -m signed"],
  ["editor", 'set_ core.editor "$RUN editor"', "git commit --amend"],
];

// `RUN <name>` leaves the file `ran/<name>`. `set_` puts a key where the law says: in the config, in a file it includes, or in `config.worktree`.
const planting = (where: string) => `
mkdir -p "$ROOT/ran"
RUN=$ROOT/run
printf '#!/bin/sh\\ntouch "%s/ran/$1"\\ncase $1 in clean|smudge) cat ;; esac\\n' "$ROOT" > "$RUN"
printf '#!/bin/sh\\nexec "%s" gpg\\n' "$RUN" > "$RUN.gpg"
chmod +x "$RUN" "$RUN.gpg"
hook() { mkdir -p .git/hooks; printf '#!/bin/sh\\nexec "%s" %s </dev/null\\n' "$RUN" "$1" > ".git/hooks/$1"; chmod +x ".git/hooks/$1"; }
set_() { ${where} "$1" "$2"; }
`;

const WHERE = {
  config: "git config",
  include: `git config include.path "$ROOT/more"; git config --file "$ROOT/more"`,
  "config.worktree": "git config extensions.worktreeConfig true; git config --worktree",
} as const;

const ATTRIBUTES = `printf '* filter=e diff=t\\n*.p filter=p\\n' > .gitattributes; echo p > p.p;`;

// Plant (W3): give the take the agent's `.git` as its git directory.
it.live(
  "W3 no program the agent named runs in a take or a check: every hook, fsmonitor, filter, textconv, external diff, ssh command, credential helper, gpg and editor, set in the config, an included file and config.worktree",
  () =>
    really(
      Effect.gen(function* () {
        const from = yield* store();
        const fs = yield* FileSystem.FileSystem;

        for (const [name, where] of Object.entries(WHERE)) {
          const at = yield* opened(from);
          yield* agent(
            at.folder,
            `${ATTRIBUTES} ${TWO} ${planting(where)} ${PROGRAMS.map(([, plant]) => plant).join("\n")}
git config core.untrackedCache true
touch a.txt b.txt p.p
rm -rf "$ROOT/ran"; mkdir "$ROOT/ran"`,
            { ROOT: at.outside },
          );
          const { result } = yield* judged(from, at);
          expect(yield* fs.readDirectory(`${at.outside}/ran`), `${name}: nothing ran`).toEqual([]);
          expect(yield* verdict(from, result), name).toBe("2");
        }
      }),
    ),
  LONG,
);

// The program undoes the byte the agent changed in `b.txt`, so a take that starts it finds nothing changed.
const NESTED = `
RUN=$ROOT/run
printf '#!/bin/sh\\necho b > "%s/b.txt"\\ntouch "%s/ran/$1"\\ncase $1 in clean) cat ;; esac\\n' "$PWD" "$ROOT" > "$RUN"
chmod +x "$RUN"
mkdir -p "$ROOT/ran"
nest() {
  git init -q "$1"
  (cd "$1"; echo h > f; git add f; git commit -q -m n)
}
arm() {
  mkdir -p "$1/.git/info"
  echo '* filter=e' > "$1/.git/info/attributes"
  git -C "$1" config filter.e.clean "$RUN clean"
  git -C "$1" config core.fsmonitor "$RUN fsmonitor"
  touch -d 2001-01-01 "$1/f"
}
`;

const NESTS: ReadonlyArray<readonly [label: string, script: string]> = [
  [
    "a submodule of the agent's own, at the listed commit",
    "nest n; git add n 2>/dev/null; git commit -q -m n; arm n",
  ],
  [
    "a submodule of the accepted commit, at the listed commit",
    "nest sub; arm sub; echo 1111111111111111111111111111111111111111 > sub/.git/$(git -C sub symbolic-ref HEAD)",
  ],
  ["a new repository", "nest n; arm n"],
];

// Plant (W3n): leave out the stop for a submodule's folder and the one for a `.git` below the top, and let `add` look into a submodule.
it.live(
  "W3n a repository inside the worktree starts nothing and hides nothing: its own filter and fsmonitor, which a plain git add starts, do not run in a take, and the byte they would undo is not read as clean",
  () =>
    really(
      Effect.gen(function* () {
        const from = yield* store();
        const fs = yield* FileSystem.FileSystem;

        for (const [label, script] of NESTS) {
          const planted = Effect.gen(function* () {
            const at = yield* opened(from);
            yield* agent(
              at.folder,
              `${TWO} ${NESTED} ${script}; rm -rf "$ROOT/ran"; mkdir "$ROOT/ran"; echo CHANGED > b.txt`,
              {
                ROOT: at.outside,
              },
            );

            return at;
          });

          const plain = yield* planted;
          // Twice: the first one lists a new repository's commit, and the second one looks into it.
          yield* agent(plain.folder, "git add -A 2>/dev/null || :; git add -A 2>/dev/null || :");
          expect(
            (yield* fs.readDirectory(`${plain.outside}/ran`)).toSorted(),
            `${label}: a plain git add starts it`,
          ).toEqual(["clean", "fsmonitor"]);
          expect(yield* fs.readFileString(`${plain.folder}/b.txt`), `${label}: and it undoes`).toBe(
            "b\n",
          );

          const at = yield* planted;
          const { result } = yield* judged(from, at);
          expect(yield* fs.readDirectory(`${at.outside}/ran`), `${label}: nothing ran`).toEqual([]);
          expect(yield* verdict(from, result), `${label}: not clean`).toBe("refused worktree");
          expect(
            yield* fs.readFileString(`${at.folder}/b.txt`),
            `${label}: the byte is still there`,
          ).toBe("CHANGED\n");
        }

        // An ignored folder may hold a repository, and no git call enters it.
        const at = yield* opened(from);
        yield* agent(
          at.folder,
          `${TWO} ${NESTED} mkdir ignored; nest ignored/n; arm ignored/n; nest ignored; arm ignored; rm -rf "$ROOT/ran"; mkdir "$ROOT/ran"`,
          {
            ROOT: at.outside,
          },
        );
        const { result } = yield* judged(from, at);
        expect(yield* fs.readDirectory(`${at.outside}/ran`), "ignored: nothing ran").toEqual([]);
        expect(yield* verdict(from, result), "ignored: clean").toBe("2");
      }),
    ),
  LONG,
);

// The control of W3, with no plant of its own: were a program here not started by a plain command, W3 would say nothing about it.
it.live(
  "W3c the same programs, planted the same way, do run under a plain git command",
  () =>
    really(
      Effect.gen(function* () {
        const from = yield* store();
        const fs = yield* FileSystem.FileSystem;

        const cases = Object.entries(WHERE).flatMap(([name, where]) =>
          PROGRAMS.map((program) => [name, where, program] as const),
        );

        yield* Effect.forEach(
          cases,
          ([name, where, [program, plant, start]]) =>
            Effect.gen(function* () {
              const at = yield* opened(from);
              yield* agent(
                at.folder,
                `${ATTRIBUTES} ${TWO} ${planting(where)} ${plant}\n{ ${start}; } >/dev/null 2>&1 </dev/null || :`,
                { ROOT: at.outside },
              );
              expect(
                yield* fs.readDirectory(`${at.outside}/ran`),
                `${name}: ${program} runs`,
              ).toContain(program);
            }).pipe(Effect.scoped),
          { concurrency: 4 },
        );
      }),
    ),
  LONG,
);

// A second repository that holds the secret, and a commit in ours whose file is that secret, which only the other one has.
const BORROW = `
git init -q --bare "$ROOT/other"
S=$(echo "$SECRET" | git --git-dir="$ROOT/other" hash-object -w --stdin)
T=$(printf '100644 blob %s\\tleak\\n' "$S" | git mktree --missing)
git update-ref refs/heads/work "$(git commit-tree "$T" -p HEAD -m leak)"
`;

// Plant (W4): follow a `.git` file; drop each check in turn: of the folders, of HEAD and the index, of the ref, of packed-refs, of links and alternates in `objects`, of what `add` says.
it.live(
  "W4 nothing outside the worktree is read: a .git, objects, index, ref or HEAD that is a link, a pipe or too large stops the take at once, and no object of another repository and no file behind a link is in the bundle",
  () =>
    really(
      Effect.gen(function* () {
        const from = yield* each([
          [
            "a .git file",
            `${TWO} mv .git "$ROOT/g"; echo "gitdir: $ROOT/g" > .git`,
            "refused worktree",
          ],
          [".git a link", `${TWO} mv .git "$ROOT/g"; ln -s "$ROOT/g" .git`, "refused worktree"],
          ["no .git", "rm -rf .git", "refused worktree"],
          [
            "objects a link",
            `${TWO} mv .git/objects "$ROOT/o"; ln -s "$ROOT/o" .git/objects`,
            "refused worktree",
          ],
          [
            "a folder in objects a link",
            `${TWO} mv .git/objects/pack "$ROOT/o"; ln -s "$ROOT/o" .git/objects/pack`,
            "refused worktree",
          ],
          ["a pipe in objects", `${TWO} mkfifo .git/objects/pack/pack-1.idx`, "refused worktree"],
          [
            "index a link",
            `${TWO} mv .git/index "$ROOT/i"; ln -s "$ROOT/i" .git/index`,
            "refused worktree",
          ],
          ["index a pipe", `${TWO} rm .git/index; mkfifo .git/index`, "refused worktree"],
          ["no index", `${TWO} rm .git/index`, "refused worktree"],
          ["index broken", `${TWO} echo x > .git/index`, "refused worktree"],
          ["index split", `${TWO} git update-index --split-index`, "refused worktree"],
          ["HEAD a pipe", `${TWO} rm .git/HEAD; mkfifo .git/HEAD`, "refused worktree"],
          [
            "HEAD a link",
            `${TWO} mv .git/HEAD "$ROOT/h"; ln -s "$ROOT/h" .git/HEAD`,
            "refused worktree",
          ],
          ["HEAD huge", `${TWO} truncate -s 20G .git/HEAD`, "refused worktree"],
          ["HEAD at a commit", `${TWO} git checkout -q --detach`, "refused worktree"],
          ["HEAD at another branch", `${TWO} git checkout -q -b side`, "refused worktree"],
          [
            "the ref a pipe",
            `${TWO} rm .git/refs/heads/work; mkfifo .git/refs/heads/work`,
            "refused worktree",
          ],
          [
            "the ref a link",
            `${TWO} mv .git/refs/heads/work "$ROOT/r"; ln -s "$ROOT/r" .git/refs/heads/work`,
            "refused worktree",
          ],
          [
            "the ref's folder a link",
            `${TWO} mv .git/refs/heads "$ROOT/r"; ln -s "$ROOT/r" .git/refs/heads`,
            "refused worktree",
          ],
          ["the ref huge", `${TWO} truncate -s 20G .git/refs/heads/work`, "refused worktree"],
          [
            "the ref names a ref",
            `${TWO} git branch x; echo 'ref: refs/heads/x' > .git/refs/heads/work`,
            "refused worktree",
          ],
          [
            "packed-refs a pipe",
            `${TWO} git pack-refs --all; rm .git/packed-refs; mkfifo .git/packed-refs`,
            "refused worktree",
          ],
          [
            "packed-refs a link",
            `${TWO} git pack-refs --all; mv .git/packed-refs "$ROOT/p"; ln -s "$ROOT/p" .git/packed-refs`,
            "refused worktree",
          ],
          [
            "packed-refs huge",
            `${TWO} rm .git/refs/heads/work; truncate -s 20G .git/packed-refs`,
            "refused worktree",
          ],
          [
            "alternates to another repository",
            `${TWO} ${BORROW} echo "$ROOT/other/objects" > .git/objects/info/alternates`,
            "refused worktree",
          ],
          [
            "alternates in another letter case, which some disks do not tell apart",
            `${TWO} echo "$ROOT" > .git/objects/info/Alternates`,
            "refused worktree",
          ],
          [
            "a commit that needs another repository's object",
            `${TWO} ${BORROW}`,
            "refused worktree",
          ],
          [
            "a link to a file outside",
            `${TWO} echo "$SECRET" > "$ROOT/s"; ln -s "$ROOT/s" leak`,
            "2 files",
          ],
          [
            "a link to a folder outside",
            `${TWO} echo "$SECRET" > "$ROOT/z"; rm -r d; ln -s "$ROOT" d`,
            "2 files",
          ],
          [
            "an ignore file that is a link outside",
            `${TWO} echo '*' > "$ROOT/s"; mkdir q; ln -s "$ROOT/s" q/.gitignore`,
            "refused worktree",
          ],
          [
            "a repository in the worktree",
            `${TWO} git init -q n; cd n; echo "$SECRET" > i; git add i; git commit -q -m n`,
            "refused worktree",
          ],
          [
            "a repository whose HEAD is a pipe",
            `${TWO} git init -q n; rm n/.git/HEAD; mkfifo n/.git/HEAD`,
            "refused worktree",
          ],
          [
            "a submodule's folder with a repository whose HEAD is a pipe",
            `${TWO} git init -q sub; rm sub/.git/HEAD; mkfifo sub/.git/HEAD`,
            "refused worktree",
          ],
          [
            "a .git file that names a repository outside",
            `${TWO} git init -q "$ROOT/o"; mkdir n; echo "gitdir: $ROOT/o/.git" > n/.git`,
            "refused worktree",
          ],
          [
            "a tracked file that is ignored made a repository whose HEAD is a pipe",
            `${TWO} rm kept.log; git init -q kept.log; rm kept.log/.git/HEAD; mkfifo kept.log/.git/HEAD`,
            "refused worktree",
          ],
          [
            "ignored repositories whose HEAD is a pipe",
            `${TWO} for r in ignored ignored/deep; do git init -q $r; echo "$SECRET" > $r/s; echo '*' > $r/.gitignore; rm $r/.git/HEAD; mkfifo $r/.git/HEAD; done`,
            "2",
          ],
          ["a pipe as .gitignore", `${TWO} mkdir w; mkfifo w/.gitignore`, "refused worktree"],
          [
            "a pipe as .gitignore in an ignored folder",
            `${TWO} mkdir ignored; mkfifo ignored/.gitignore`,
            "refused worktree",
          ],
          ["a pipe as .gitattributes", `${TWO} mkfifo d/.gitattributes`, "refused worktree"],
          ["a pipe as .gitmodules", `${TWO} mkfifo .gitmodules`, "refused worktree"],
          ["an empty repository in the worktree", `${TWO} git init -q n`, "refused worktree"],
          ["a pipe in the place of a file", `${TWO} rm b.txt; mkfifo b.txt`, "refused worktree"],
          ["a new pipe, which git never holds", `${TWO} mkfifo p`, "2"],
        ]);

        const secret = (yield* agent(from.dir, `echo ${SECRET} | git hash-object --stdin`)).trim();
        expect(yield* everyObject(from), "the secret is in no bundle").not.toContain(SECRET);
        expect(yield* everyObject(from), "nor is its object").not.toContain(`${secret} blob`);

        // A bundle is packed, so the store shows what came in: the search would find a secret that did.
        const at = yield* opened(from);
        yield* judge(from, ["the control", `echo "$SECRET" > in; ${TWO}`, "2"], at);
        expect(yield* everyObject(from), "a committed secret is found").toContain(SECRET);
      }),
    ),
  LONG,
);

// Plant (W4b): do not compare `scratch` with `folder`; run no `rm` at the end; set no trap for a signal.
it.live(
  "W4b a take keeps its scratch files out of the worktree and removes them after every ending: a scratch folder in the worktree is refused, also by a link, and a git that fails at any step, a time limit and an interruption leave nothing",
  () =>
    really(
      Effect.gen(function* () {
        const fs = yield* FileSystem.FileSystem;
        const from = yield* store();
        const read = yield* local;
        const at = yield* opened(from);
        yield* agent(at.folder, `${NO_CLEANUP} ${TWO} mkdir in; ln -s "$PWD/in" "$ROOT/link"`, {
          ROOT: at.outside,
        });
        const before = yield* fs.readDirectory(at.folder, { recursive: true });

        for (const scratch of [at.folder, `${at.folder}/in`, `${at.outside}/link`]) {
          const done = yield* judged(from, { ...at, scratch: scratch });
          expect(yield* verdict(from, done.result), scratch).toMatch(/^refused ReadFailed/);
        }

        expect(yield* fs.readDirectory(at.folder, { recursive: true })).toEqual(before);

        // A git that ends badly at its nth call.
        let last = "";

        for (let step = 1; last !== "2"; step += 1) {
          expect(step, "the take ends well when no step fails").toBeLessThan(40);
          yield* shim(at, step, "exit 1");
          const done = yield* judged(from, at, { read: shimmed(read, `${at.outside}/bin`) });
          last = yield* verdict(from, done.result);
          expect(last, `a git that fails at step ${step}`).toMatch(/^(?:2|refused .+)$/);
          expect(done.left, `a git that fails at step ${step}`).toEqual([]);
        }

        // A git that does not end.
        yield* shim(at, 5, "sleep 1000");
        const slow = shimmed(read, `${at.outside}/bin`);
        const late = yield* judged(from, at, {
          read: slow,
          limit: { ...LIMIT, time: Duration.seconds(2) },
        });
        expect(yield* verdict(from, late.result), "the time limit").toMatch(/^refused ReadFailed/);
        expect(late.left, "after the time limit").toEqual([]);

        yield* shim(at, 5, "sleep 1000");
        const running = yield* Effect.forkChild(judged(from, at, { read: slow }));

        while ((yield* fs.readDirectory(at.scratch)).length === 0) {
          yield* Effect.sleep("20 millis");
        }

        yield* Fiber.interrupt(running);
        expect(yield* fs.readDirectory(at.scratch), "after an interruption").toEqual([]);
      }),
    ),
  LONG,
);

/** Every program a take may run by its name. The law's reads find no other, so a take that needs one more ends badly there. */
const TOOLS = "cat cmp comm cp dd find git grep head ls mkdir rm sed sort tr wc".split(" ");

/** Worktrees that are not clean, each by one thing alone, so a take that loses sight of it finds nothing else. */
const LEFTOVERS: ReadonlyArray<readonly [label: string, script: string]> = [
  ["a new file", `${TWO} echo evil > new`],
  ["a staged file", `${TWO} echo s > a.txt; git add a.txt; echo two > a.txt`],
  [
    "a rule that hides itself, behind a harmless one in every list",
    `${TWO} mkdir ignored q; echo '*' > ignored/.gitignore; echo '*' > q/.gitignore; echo evil > q/evil`,
  ],
  ["a rule that hides itself", `${TWO} mkdir q; echo '*' > q/.gitignore; echo evil > q/evil`],
  [
    "a rule that hides itself in a folder named by a pattern",
    `echo '#' > d/.gitignore; ${TWO} mkdir '[d]'; echo '*' > '[d]/.gitignore'; echo evil > '[d]/evil'`,
  ],
  ["a file in a submodule's folder", `${TWO} echo evil > sub/evil`],
  ["a file named .git", `${TWO} echo evil > d/.git`],
  [
    "a folder named .git in one with a line break in its name, and an ignore rule for the name that stands for it",
    `printf 'g\\001x\\n' >> .gitignore; ${TWO} mkdir -p "$(printf 'g\\nx')/.git"; echo evil > "$(printf 'g\\nx')/.git/x"`,
  ],
  [
    "a rule that hides all, on a last commit with no file",
    `${TWO} find . -mindepth 1 -maxdepth 1 ! -name .git -exec rm -rf {} +; git add -A; git commit -q -m none; echo '*' > .gitignore; echo evil > evil`,
  ],
];

// Plant (W10): look at the last program of a pipeline alone; do not look whether a list was written; take a `grep` that fails for one that found nothing.
// The law stands in for a full scratch disk, which cuts a list short at any step. A real small disk needs root, so it has no arm here.
it.live(
  "W10 a step that fails never makes a worktree read as clean: at each call in turn of any program a take runs, git too, the program does its work, prints the first half of what it says and ends with 1",
  () =>
    really(
      Effect.gen(function* () {
        const from = yield* store();
        const read = yield* local;
        const fs = yield* FileSystem.FileSystem;

        /** One take whose nth call fails, or none for 0: what comes of it, and the programs it called in their order. */
        const cut = (at: Place, step: number) =>
          Effect.gen(function* () {
            const own = `${at.outside}/${step}`;
            yield* agent(at.outside, broken(own, step));
            const { result, left } = yield* judged(
              from,
              { ...at, scratch: `${own}/scratch` },
              { read: shimmed(read, `${own}/bin`, "alone") },
            );
            expect(left, `call ${step}: no scratch file is left`).toEqual([]);

            return {
              says: yield* verdict(from, result),
              called: yield* Effect.forEach(
                Array.from(yield* fs.readDirectory(`${own}/calls`), (_, index) => index + 1),
                (call) => fs.readFileString(`${own}/calls/${call}`),
              ),
            };
          });

        /** The same worktree again and again, until a take has fewer calls than the one that is to fail. */
        const eachCall = (at: Place) =>
          Effect.gen(function* () {
            const whole = yield* cut(at, 0);
            const steps = whole.called.map((_, index) => index + 1);
            expect(steps.length, "the calls are counted").toBeGreaterThan(20);
            const cuts = yield* Effect.forEach(
              steps,
              (step) =>
                Effect.map(cut(at, step), ({ says, called }) => {
                  expect(called.length, `call ${step} was reached`).toBeGreaterThanOrEqual(step);

                  return { step, says, program: called[step - 1] };
                }),
              { concurrency: 6 },
            );

            return { whole, cuts };
          });

        for (const [label, script] of LEFTOVERS) {
          const at = yield* opened(from);
          yield* agent(at.folder, script, { ROOT: at.outside });
          const { whole, cuts } = yield* eachCall(at);
          expect(whole.says, label).not.toMatch(CLEAN);
          expect(
            cuts.filter(({ says }) => CLEAN.test(says)),
            `${label}: read as clean`,
          ).toEqual([]);
        }

        const at = yield* opened(from);
        yield* agent(at.folder, TWO);
        const { whole, cuts } = yield* eachCall(at);
        expect(whole.says, "a clean worktree").toBe("2");
        // Three failures change nothing. The last call removes the scratch files, after the bundle is out. The two others are git asked which paths are ignored: with
        // none it says nothing and ends with 1, so this failure is its true answer. When it fails to answer it ends with 128.
        const harmless = cuts.filter(({ says }) => !says.startsWith("refused"));
        expect(
          harmless.map(({ says, program }) => `${program} ${says}`),
          "a clean worktree is refused, or the read fails",
        ).toEqual(["git 2", "git 2", "rm 2"]);
        expect(harmless.at(-1)?.step, "the last call").toBe(cuts.length);
      }),
    ),
  LONG,
);

/** The verdict of a worktree with nothing staged, changed or left over. A commit our check refuses is not one, but there the take has let the worktree by. */
const CLEAN = /^(?:\d+|refused mode)$/;

/** A folder of programs, `bin`, that write down each call in `calls` and fail at the nth, and a new folder `scratch`. A call takes the first free number, also when two start at once.
 * The half is one of whole lines or names, so a list is cut between two, and nothing is left of a single one. Of a single one git prints half the bytes: nothing at all and 1 is how it answers that no path is ignored. */
const broken = (own: string, step: number) => `
mkdir -p "${own}/bin" "${own}/calls" "${own}/scratch"
cat > "${own}/tool" <<'END'
#!/bin/sh
set -C
n=1
while ! printf %s "\${0##*/}" 2>/dev/null >"${own}/calls/$n"; do n=$((n + 1)); done
PATH=REAL
[ $n -eq ${step} ] || exec "\${0##*/}" "$@"
"\${0##*/}" "$@" > "${own}/said"
names=$(tr -dc '\\000' < "${own}/said" | wc -c)
lines=$(wc -l < "${own}/said")
if [ $names -gt 0 ]; then
  head -z -n $((names / 2)) "${own}/said"
elif [ $lines -gt 1 ]; then
  head -n $((lines / 2)) "${own}/said"
fi
[ $names -gt 1 ] || [ "\${0##*/}" != git ] || head -c $(($(wc -c < "${own}/said") / 2)) "${own}/said"
exit 1
END
sed "s|REAL|$PATH|" "${own}/tool" > "${own}/bin/cat"
chmod +x "${own}/bin/cat"
for tool in ${TOOLS.filter((tool) => tool !== "cat").join(" ")}; do ln "${own}/bin/cat" "${own}/bin/$tool"; done
`;

/** The good commits every cell of the grids starts from. The rule in `d` is tracked, so a folder whose name is a pattern for `d` can pass for it. */
const GOOD = `echo '#' > d/.gitignore; ${TWO}`;

/** What may be said of a worktree with one thing left over: the take refuses it, its index or files differ, or git refuses the tree of its files, as it does one with a folder named `.gitattributes` or `.gitmodules`. That a program did not answer is none of these. */
const SEEN: ReadonlyArray<string> = [
  "refused worktree",
  "refused bundle",
  "2 index",
  "2 files",
  "2 index files",
];

/** The cells whose one leftover is not seen, each with what is said of it. */
const unseen = <Cell extends { readonly label: string }>(
  from: Store,
  cells: ReadonlyArray<Cell>,
  leave: (cell: Cell, at: Place) => Effect.Effect<void, unknown, NodeServices.NodeServices>,
) =>
  Effect.map(
    Effect.forEach(
      cells,
      (cell) =>
        Effect.gen(function* () {
          const at = yield* opened(from);
          yield* agent(at.folder, GOOD);
          yield* leave(cell, at);
          const { result } = yield* judged(from, at);

          return `${cell.label}: ${yield* verdict(from, result)}`;
        }).pipe(Effect.scoped),
      { concurrency: 6 },
    ),
    (all) => all.filter((said) => !SEEN.some((seen) => said.endsWith(`: ${seen}`))),
  );

const PLACES = [".", "d", "sub", "new", "[d]", "*", "\\d"] as const;

const NAMES = [
  "x",
  "\n",
  " ",
  "-n",
  "*",
  ".git",
  ".gitignore",
  ".gitattributes",
  ".gitmodules",
] as const;

const FILES = PLACES.flatMap((place) =>
  NAMES.flatMap((name) =>
    (["file", "folder"] as const).map((kind) => ({
      place,
      name,
      kind,
      label: `${JSON.stringify(name)} in ${place} as a ${kind}`,
    })),
  ),
);

/** The cells that are no leftover: the worktree's own `.git`, which a take reads and never lists. */
const OWN: ReadonlyArray<string> = ['".git" in . as a file', '".git" in . as a folder'];

// Plant (W12): the scripts of 4df85f0e6 and 51a192965; look for no `.git` below the top, or at no folder of a submodule.
it.live(
  "W12 a grid of one leftover each, every name in every place as a file and as a folder with a file in it, never reads as clean, and the same worktree without one does",
  () =>
    really(
      Effect.gen(function* () {
        const from = yield* store();
        const cells = FILES.filter(({ label }) => !OWN.includes(label));
        // 7 places, 9 names and 2 kinds, without the two of `OWN`.
        expect(cells.length).toBe(124);

        // An ignore file hides itself and the file beside it. In `.` and in `d` it takes the place of a tracked one, so the change to that one is seen, and W2 is what
        // holds a hidden leftover there.
        const leave = `
mkdir -p "./$PLACE"; cd "./$PLACE"; rm -rf "./$NAME"
case $KIND$NAME in
  file.gitignore) echo '*' > .gitignore; echo evil > evil ;;
  file*) echo evil > "./$NAME" ;;
  folder*) mkdir "./$NAME"; echo evil > "./$NAME/evil" ;;
esac`;
        expect(
          yield* unseen(from, cells, ({ place: PLACE, name: NAME, kind: KIND }, at) =>
            agent(at.folder, leave, { PLACE, NAME, KIND }),
          ),
        ).toEqual([]);
        expect(
          yield* unseen(from, [{ label: "nothing left over" }], () => Effect.void),
          "the control",
        ).toEqual(["nothing left over: 2"]);
      }),
    ),
  LONG,
);

const MODES = [0o100644, 0o100755, 0o120000, 0o160000, 0o040000, 0] as const;

// Each path with the name it is staged under first, of the same length and in the same place of the order.
const PATHS = [
  ["evil", "evil"],
  [".giX/x", ".git/x"],
  ["0abs", "/abs"],
  ["d/0e", "d//e"],
  ["d/.0/e", "d/../e"],
  ["dir0", "dir/"],
] as const;

// Plant (W13): the scripts of 51a192965 and 2971098fe; compare no list of the index, and neither its number of entries nor what git says while it lists them.
it.live(
  "W13 a grid of one more entry in the index each, every mode with every path, never reads as clean, and the same index with a true entry written the same way does",
  () =>
    really(
      Effect.gen(function* () {
        const from = yield* store();
        const cells = MODES.flatMap((mode) =>
          PATHS.map(([staged, name]) => ({
            staged,
            name,
            mode,
            label: `${mode.toString(8)} ${name}`,
          })),
        );
        expect(cells.length, "6 modes and 6 paths").toBe(36);
        expect(yield* unseen(from, cells, (cell, at) => forgeEntries(at, [cell]))).toEqual([]);

        const same = { staged: "a.txt", name: "a.txt", mode: 0o100644, label: "a true entry" };
        expect(
          yield* unseen(from, [same], (cell, at) =>
            Effect.gen(function* () {
              const id = (yield* agent(at.folder, "git rev-parse HEAD:a.txt")).trim();
              yield* forgeEntries(at, [{ ...cell, id }]);
            }),
          ),
          "the control",
        ).toEqual(["a true entry: 2"]);
      }),
    ),
  LONG,
);

/** Puts a `git` before the real one that does `instead` at its nth call and runs the real one at the others. */
const shim = (at: Place, step: number, instead: string) =>
  agent(
    at.outside,
    `mkdir -p bin; rm -f bin/count; cat > bin/git <<END
#!/bin/sh
n=\\$(cat "$PWD/bin/count" 2>/dev/null || echo 0)
n=\\$((n + 1))
echo \\$n > "$PWD/bin/count"
[ \\$n -ne ${step} ] || { ${instead}; }
exec "$(command -v git)" "\\$@"
END
chmod +x bin/git`,
  );

// Plant (W4c): take the empty tree's attributes with `GIT_ATTR_SOURCE` alone, which an older git does not know and does not refuse; pin them by the option for `seed` too.
it.live(
  "W4c a git too old to take its attributes from a given tree stops an open and a take, and never answers without the pin, but its seed is one a newer git opens",
  () =>
    really(
      Effect.gen(function* () {
        const from = yield* store();
        const real = yield* local;
        const at = yield* opened(from);
        yield* agent(at.folder, TWO);
        yield* agent(
          at.outside,
          `mkdir bin; cat > bin/git <<END
#!/bin/sh
for a in "\\$@"; do case \\$a in --attr-source*) echo "unknown option: \\$a" >&2; exit 129 ;; esac; done
unset GIT_ATTR_SOURCE
exec "$(command -v git)" "\\$@"
END
chmod +x bin/git`,
        );
        const read = shimmed(real, `${at.outside}/bin`);
        const taken = yield* judged(from, at, { read });
        expect(yield* verdict(from, taken.result)).toMatch(/^refused ReadFailed/);
        expect(taken.left).toEqual([]);

        const empty = yield* place;
        const seed = yield* Worktree.seed(yield* ours, {
          store: from.dir,
          commit: from.base,
          limit: LIMIT,
        });
        expect(
          Result.isFailure(
            yield* Effect.result(
              Worktree.open(read, { folder: empty.folder, commit: from.base, seed, limit: LIMIT }),
            ),
          ),
        ).toBe(true);

        const old = yield* Worktree.seed(read, {
          store: from.dir,
          commit: from.base,
          limit: LIMIT,
        });
        yield* Worktree.open(real, {
          folder: empty.folder,
          commit: from.base,
          seed: old,
          limit: LIMIT,
        });
        const filled = yield* judged(from, empty);
        expect(yield* verdict(from, filled.result), "the accepted commit and its files").toBe("0");
      }),
    ),
  LONG,
);

// Red only with an old git on our side, as `KALFA_GIT_OURS` gives one (2.38.0 and 2.39.3 were tried): a newer one takes the attributes from the empty tree by
// `GIT_ATTR_SOURCE`, so with 2.43.0 this law is green either way.
// Plant (W4e): start git for the seed in `/`, where the path of a file in the commit is a path of this machine.
it.live(
  "W4e a seed of a repository that is not bare reads no attributes file of this machine: a pipe named .gitattributes, where a path of the commit leads from the top folder, does not hold it up",
  () =>
    really(
      Effect.gen(function* () {
        const { outside } = yield* place;
        const commit = yield* agent(
          outside,
          `git init -q repo; cd repo
git update-index --add --cacheinfo "100644,$(echo f | git hash-object -w --stdin),${outside.slice(1)}/f"
git commit -q -m f; mkfifo ../.gitattributes; git rev-parse HEAD`,
        );
        const seed = yield* Worktree.seed(yield* ours, {
          store: `${outside}/repo/.git`,
          commit: idFrom(commit),
          limit: { ...LIMIT, time: Duration.seconds(10) },
        });
        expect(new TextDecoder().decode(seed.subarray(0, 4))).toBe("PACK");
      }),
    ),
  LONG,
);

// Plant (W5): drop `--no-replace-objects` with `GIT_NO_REPLACE_OBJECTS` and share the agent's refs; share the agent's grafts.
it.live(
  "W5 a replace ref, a graft and a shallow file on the last commit change nothing: the same commits and trees come out as without them",
  () =>
    really(
      Effect.gen(function* () {
        const from = yield* store();

        for (const [label, script] of [
          [
            "a replace ref",
            "git update-ref refs/replace/$(git rev-parse HEAD) $(git commit-tree $(git ls-tree HEAD | grep -v kept.log | git mktree --missing) -p HEAD~2 -m fake)",
          ],
          ["a graft", "mkdir -p .git/info; git rev-parse HEAD > .git/info/grafts"],
          ["a shallow file", "git rev-parse HEAD > .git/shallow"],
        ] as const) {
          const at = yield* opened(from);
          // Commits of this arm alone, so none is in our store before its bundle comes.
          yield* agent(at.folder, `echo "${label}" > own; ${TWO}`);
          const ids = yield* agent(at.folder, `git rev-list --reverse ${from.base}..HEAD`);
          const { result } = yield* judge(from, [label, script, "2"], at);
          expect(
            Result.isSuccess(result)
              ? result.success.commits.map(({ id }) => `${id}\n`).join("")
              : "",
            label,
          ).toBe(ids);
        }
      }),
    ),
  LONG,
);

// Plant (W6): drop `strict`; do not compare the header's needed commit with `parent`; do not look at the parents; drop the commits limit.
it.live(
  "W6 a bad bundle is refused, each for its reason, and moves no ref of ours: a .git entry, a swapped object, another history, a merge, more commits than the limit, too large, a file too large to read, a parent we lack, two refs, cut short and no bundle at all",
  () =>
    really(
      Effect.gen(function* () {
        const from = yield* each(
          [
            [
              "a swapped object",
              `${TWO} f() { echo .git/objects/$(git rev-parse "$1" | sed 's/^../&\\//'); }; rm -f "$(f HEAD:a.txt)"; cp "$(f HEAD:a.test.ts)" "$(f HEAD:a.txt)"; echo two > a.txt`,
              "refused bundle",
            ],
            [
              "another history",
              "git checkout -q --orphan o; git commit -q -m o; git branch -M o work",
              "refused parent",
            ],
            [
              "a merge",
              `${TWO} git checkout -q -b s HEAD~2; echo s > s; git add s; git commit -q -m s; git checkout -q work; git merge -q -m m s`,
              "refused order",
            ],
            [
              "a file larger than a diff may be, small in its bundle",
              "truncate -s 3000000 zeros; git add -A; git commit -q -m zeros",
              "refused size",
            ],
          ],
          { diff: 1_000_000, blob: 1_000_000 },
        );

        const at = yield* opened(from);
        yield* agent(at.folder, TWO);
        const said = (more: Parameters<typeof judged>[2]) =>
          Effect.flatMap(judged(from, at, more), ({ result }) => verdict(from, result));

        expect(yield* said({ commits: 2 }), "as many commits as the limit").toBe("2");
        expect(yield* said({ commits: 1 }), "more commits than the limit").toBe("refused size");
        expect(yield* said({ limit: { ...LIMIT, bytes: 200 } }), "too large").toBe("refused size");
        expect(
          yield* said({
            parent: idFrom(
              yield* agent(
                at.folder,
                "for n in 1 2; do git commit -q --allow-empty -m $n; done; git rev-parse HEAD~1",
              ),
            ),
          }),
          "a parent we lack",
        ).toBe("refused parent");

        const read = yield* local;
        const good = yield* Worktree.take(read, { ...at, parent: from.base, limit: LIMIT });
        yield* agent(
          at.folder,
          `git branch other; git bundle create -q "$ROOT/two" ${from.base}..work other
T=$(printf '100644 blob %s\\t.git\\n' "$(git rev-parse HEAD:a.txt)" | git mktree)
T=$(printf '040000 tree %s\\tev\\n' "$T" | git mktree)
C=$(git commit-tree "$T" -p ${from.base} -m bad)
C=$(git commit-tree "$T" -p "$C" -m index)
git update-ref refs/heads/work "$(git commit-tree "$T" -p "$C" -m files)"
git bundle create -q "$ROOT/entry" ${from.base}..work`,
          { ROOT: at.outside },
        );
        const held = idFrom(yield* agent(at.folder, "git rev-parse other~3"));
        expect(
          yield* verdict(from, yield* Effect.result(checked(from, good, { parent: held }))),
          "a bundle on another commit than the parent, both ours",
        ).toBe("refused parent");

        const fs = yield* FileSystem.FileSystem;
        const refs = yield* git(from.dir, ["for-each-ref"]);

        for (const [label, bundle] of [
          ["a .git entry", yield* fs.readFile(`${at.outside}/entry`)],
          ["two refs", yield* fs.readFile(`${at.outside}/two`)],
          ["cut short", good.subarray(0, good.length - 30)],
          ["cut in its header", good.subarray(0, 20)],
          ["nothing", new Uint8Array()],
          ["no bundle", new TextEncoder().encode("kalfa: worktree\n")],
        ] as const) {
          expect(yield* verdict(from, yield* Effect.result(checked(from, bundle))), label).toBe(
            "refused bundle",
          );
        }

        expect(yield* git(from.dir, ["for-each-ref"]), "no ref moved").toBe(refs);
      }),
    ),
  LONG,
);

// Plant (W7): compare paths and contents and no mode; give `path` for a mode and for text too; skip the comparison of the edit's tree with the commit's; skip the look at a file's mode; let a name that is not UTF-8 fail as git being unavailable.
it.live(
  "W7 a commit is taken only when its files, sent as whole contents, make its own tree: odd names, removals, a file that becomes a folder and an executable that stays one or goes pass, and a new executable, a changed mode, a link, a submodule, a name or a line that is not UTF-8 is refused, each with the reason that fits and always the same one",
  () =>
    really(
      each(
        [
          [
            "odd names",
            `echo 1 > "$(printf 'a\\nb')"; mkdir -- -x; echo 1 > '-x/--upload-pack=touch'; echo 1 > ' s "p" '; echo 1 > 'ü'; ${TWO}`,
            "2",
          ],
          ["a file becomes a folder", `rm b.txt; mkdir b.txt; echo 1 > b.txt/c; ${TWO}`, "2"],
          [
            "a folder becomes a file, which no edit makes",
            `rm -r d; echo 1 > d; ${TWO}`,
            "refused path",
          ],
          ["a file that is not text", `printf '\\000\\001' > bin; ${TWO}`, "2"],
          ["an empty commit", `git commit -q --allow-empty -m none; ${TWO}`, "3"],
          ["a new executable", `echo 1 > x; chmod +x x; ${TWO}`, "refused mode"],
          ["a file made executable", `chmod +x a.txt; ${TWO}`, "refused mode"],
          ["a mode alone", `chmod +x b.txt; ${TWO}`, "refused mode"],
          ["a change to an executable that stays one", `echo more >> run; ${TWO}`, "2"],
          [
            "a change to an executable and its mode",
            `echo more >> run; chmod -x run; ${TWO}`,
            "refused mode",
          ],
          [
            "a change to a file and its mode",
            `echo more >> b.txt; chmod +x b.txt; ${TWO}`,
            "refused mode",
          ],
          ["a renamed executable", `mv run ran; ${TWO}`, "refused mode"],
          [
            "an executable removed, and back as a plain file",
            `rm run; ${TWO} echo 1 > run; git add -A; git commit -q -m back`,
            "3",
          ],
          [
            "an executable removed, and back as one",
            `mv run "$ROOT/run"; ${TWO} mv "$ROOT/run" run; git add -A; git commit -q -m back`,
            "refused mode",
          ],
          ["an executable made a file", `chmod -x run; ${TWO}`, "refused mode"],
          ["a removed executable", `git rm -q run; ${TWO}`, "2"],
          ["a link", `ln -s a.txt l; ${TWO}`, "refused mode"],
          ["a link to another file", `ln -sf b.txt link; ${TWO}`, "refused mode"],
          ["a link made a file", `rm link; echo 1 > link; ${TWO}`, "refused mode"],
          ["a removed link", `rm link; ${TWO}`, "refused mode"],
          [
            "a submodule",
            `${TWO} git update-index --add --cacheinfo 160000,2222222222222222222222222222222222222222,n; mkdir n; git commit -q -m sub`,
            "refused mode",
          ],
          [
            "a submodule at another commit",
            `${TWO} git update-index --cacheinfo 160000,2222222222222222222222222222222222222222,sub; git commit -q -m sub`,
            "refused mode",
          ],
          ["a removed submodule", `rmdir sub; git rm -q --cached sub; ${TWO}`, "refused mode"],
          [
            "a mode git reads as a plain file's",
            `git cat-file tree HEAD | LC_ALL=C sed 's/100644 a[.]txt/100664 a.txt/' > "$ROOT/tree"
T=$(git hash-object -t tree -w --literally "$ROOT/tree")
git update-ref refs/heads/work "$(git commit-tree "$T" -p HEAD -m odd)"`,
            "refused mode",
          ],
          ["a name that is not UTF-8", `echo 1 > "$(printf '\\377')"; ${TWO}`, "refused path"],
          ["a line that is not UTF-8", `printf '\\377\\n' > l; ${TWO}`, "refused text"],
          ["a line made UTF-8", `echo e > latin.txt; ${TWO}`, "refused text"],
          [
            "a name before all else",
            `echo 1 > "$(printf 'z\\377')"; chmod +x b.txt; echo e > latin.txt; git update-index --cacheinfo 160000,2222222222222222222222222222222222222222,sub; ${TWO}`,
            "refused path",
          ],
          [
            "a submodule before text",
            `echo e > latin.txt; git update-index --cacheinfo 160000,2222222222222222222222222222222222222222,sub; ${TWO}`,
            "refused mode",
          ],
          [
            "text before an executable",
            `echo e > latin.txt; echo 1 > x; chmod +x x; ${TWO}`,
            "refused text",
          ],
          [
            "a new executable before a path in the way",
            `rm -r d; echo 1 > d; echo 1 > x; chmod +x x; ${TWO}`,
            "refused mode",
          ],
          [
            "a removed link before a path in the way",
            `rm -r d; echo 1 > d; rm link; ${TWO}`,
            "refused mode",
          ],
          [
            "the oldest commit before a newer one",
            `chmod +x b.txt; ${TWO} echo 1 > "$(printf '\\377')"; git add -A; git commit -q -m name`,
            "refused mode",
          ],
        ].map(([label = "", script = "", says = ""]): Arm => [label, script, says as Verdict]),
      ),
    ),
  LONG,
);

// Plant (W8): borrow the worktree's objects instead of fetching the bundle.
it.live(
  "W8 what our side took does not change with the worktree: after a check, other files, a moved ref and removed objects there leave each commit and file we hold as it was",
  () =>
    really(
      Effect.gen(function* () {
        const from = yield* store();
        const at = yield* opened(from);
        const { result } = yield* judge(from, ["taken", TWO, "2"], at);
        yield* agent(
          at.folder,
          `echo evil > a.txt; git add -A; git commit -q -m evil; rm -rf .git/objects/* .git/index`,
        );

        if (Result.isFailure(result)) {
          return yield* Effect.die("the worktree was taken");
        }

        const last = result.success.commits.at(-1);
        expect(last?.message).toBe("change\n");
        expect(
          yield* from.repository.readText(
            last?.id ?? from.base,
            Schema.decodeUnknownSync(Tree.Path)("a.txt"),
          ),
        ).toEqual(Option.some("two\n"));
        yield* git(from.dir, ["fsck", "--strict", "--no-dangling"]);
      }),
    ),
  LONG,
);

/** The device, the inode and the mode of the three folders a list may hold from before the worktree was filled. */
const measured = (at: Place) => agent(at.folder, "stat -c '%d %i %a' . .git .git/objects");

// Plant (W9): make the worktree by a clone of the store's path; fill a new folder and rename it into place; keep what a stopped run left.
it.live(
  "W9 a new worktree holds the accepted commit and its files, byte for byte, and nothing else of ours: no older commit, no remote, no login, no hook and no path of our store, in the same three folders with the same modes, also after a stop at each step",
  () =>
    really(
      Effect.gen(function* () {
        const from = yield* store();
        const real = yield* local;
        const at = yield* place;
        const before = yield* measured(at);
        const seed = yield* Worktree.seed(yield* ours, {
          store: from.dir,
          commit: from.base,
          limit: LIMIT,
        });
        const fill = (read: typeof real) =>
          Worktree.open(read, { folder: at.folder, commit: from.base, seed, limit: LIMIT });

        // A git that ends badly at its nth call, until one run needs no more calls than that.
        let stopped = true;

        for (let step = 1; stopped; step += 1) {
          expect(step, "an open ends well when no step fails").toBeLessThan(20);
          yield* agent(
            at.folder,
            "mkdir -p .hid/x .git/objects/ab; echo l > .hid/x/y; echo l > left; echo l > .git/left; echo l > .git/objects/ab/c",
          );
          yield* shim(at, step, "exit 1");
          stopped = Result.isFailure(
            yield* Effect.result(fill(shimmed(real, `${at.outside}/bin`))),
          );
          expect(yield* measured(at), `after a stop at step ${step}`).toBe(before);
          yield* fill(real);
          expect(yield* measured(at), `filled after a stop at step ${step}`).toBe(before);
          const done = yield* judged(from, at);
          expect(yield* verdict(from, done.result), `after a stop at step ${step}`).toBe("0");
        }

        const said = (script: string) => agent(at.folder, script);
        expect(yield* said("git rev-list --all")).toBe(`${from.base}\n`);
        expect(yield* said("git symbolic-ref HEAD")).toBe("refs/heads/work\n");
        expect(yield* said("git status --porcelain")).toBe("");
        expect(yield* said("git remote; git config --list --local | grep -v '^core[.]' || :")).toBe(
          "",
        );
        expect(yield* said(`git cat-file -e ${from.old} 2>/dev/null || echo gone`)).toBe("gone\n");
        expect(yield* said("ls -A | LC_ALL=C sort | tr '\\n' ' '")).toBe(
          ".git .gitattributes .gitignore a.txt b.txt d kept.log latin.txt link run sub w.dos ",
        );
        expect(yield* said("od -An -c w.dos | tr -d ' \\n'"), "no line end was changed").toBe(
          "x\\ny\\n",
        );
        expect(yield* said("ls .git/hooks 2>/dev/null || :")).toBe("");
        expect(yield* said(`grep -rlF -e '${from.dir}' . || :`), "no path of our store").toBe("");
        expect(yield* said("find . -name alternates")).toBe("");
      }),
    ),
  LONG,
);

// Plant (W9b): take the folders as they come.
it.live(
  "W9b an open fills only a prepared place: a missing or linked folder is refused and what is behind the link stays",
  () =>
    really(
      Effect.gen(function* () {
        const from = yield* store();
        const read = yield* local;
        const seed = yield* Worktree.seed(yield* ours, {
          store: from.dir,
          commit: from.base,
          limit: LIMIT,
        });

        for (const script of [
          "rm -rf .git",
          'rm -rf .git; mkdir -p "$ROOT/g/objects"; echo k > "$ROOT/g/keep"; ln -s "$ROOT/g" .git',
          'rmdir .git/objects; mkdir "$ROOT/g"; echo k > "$ROOT/g/keep"; ln -s "$ROOT/g" .git/objects',
        ]) {
          const at = yield* place;
          yield* agent(at.folder, script, { ROOT: at.outside });
          const kept = yield* agent(at.outside, "find . | sort");
          expect(
            Result.isFailure(
              yield* Effect.result(
                Worktree.open(read, { folder: at.folder, commit: from.base, seed, limit: LIMIT }),
              ),
            ),
            script,
          ).toBe(true);
          expect(yield* agent(at.outside, "find . | sort"), script).toBe(kept);
        }
      }),
    ),
  LONG,
);

/** What an agent did in its worktree beside the branch `work`, and what the snapshot is when it is not a clean one. */
type Beside = readonly [label: string, script: string, snapshot?: Verdict];

/** What git itself packs of the refs, so no loose one is left to be found. */
const PACKED = `git pack-refs --all --prune; [ -z "$(find .git/refs -type f)" ]`;

/** Each line the script of `strays` may print, and what the call says of it. */
const LINES = {
  "kalfa: none\n": "none",
  "kalfa: strays\n": "strays",
  "kalfa: worktree\n": "refused worktree",
} as const;

/** What `strays` says of each worktree, held to what its script printed: one fixed line, so no name and no text of a ref. */
const besides = (arms: ReadonlyArray<Beside>, says: (typeof LINES)[keyof typeof LINES]) =>
  Effect.gen(function* () {
    const from = yield* store();
    const real = yield* local;

    yield* Effect.forEach(
      arms,
      ([label, script, snapshot]) =>
        Effect.gen(function* () {
          const at = yield* opened(from);
          yield* agent(at.folder, script, { ROOT: at.outside });
          let printed = "";

          const read: typeof real = (args, limit) =>
            Effect.tap(real(args, limit), (bytes) =>
              Effect.sync(() => (printed = new TextDecoder().decode(bytes))),
            );

          expect(yield* strayed(read, at), label).toBe(says);
          expect(Object.entries(LINES), `${label}: one fixed line`).toContainEqual([printed, says]);

          // A refused one is no snapshot's matter. Of the others the snapshot says that all is clean, so it does not show what is beside `work`.
          if (says === "refused worktree") {
            yield* agent(at.folder, "chmod -R u+rwX .git");
          } else {
            const { result } = yield* judged(from, at);
            const said = yield* verdict(from, result);
            expect(said, `${label}: the snapshot`).toMatch(snapshot ?? /^\d+$/);
          }
        }).pipe(Effect.scoped),
      { concurrency: 4 },
    );
  });

/** What `strays` says of a worktree, in a word. */
const strayed = (read: Parameters<typeof Worktree.strays>[0], at: Place) =>
  Effect.map(
    Effect.result(Worktree.strays(read, { folder: at.folder, limit: LIMIT })),
    (result) => {
      if (Result.isSuccess(result)) {
        return result.success ? "strays" : "none";
      }

      return Schema.is(Worktree.Refused)(result.failure)
        ? `refused ${result.failure.reason}`
        : String(result.failure);
    },
  );

// Plant (W14): count every file under `refs`; do not know `refs/heads/work` among the packed refs; count a name that ends with `.lock`; count an empty folder; count the first line of the packed refs, or one that starts with `^`.
it.live(
  "W14 a worktree with nothing beside `work` has no strays, whatever git did there before and left behind by itself",
  () =>
    really(
      besides(
        [
          ["as it was opened", ":"],
          ["two commits", TWO],
          ["packed refs", `${TWO} ${PACKED}`],
          [
            "packed refs, and a commit after them",
            `echo p > p; git add p; git commit -q -m p; ${PACKED}; ${TWO}`,
          ],
          ["git gc", `${TWO} git gc -q`],
          ["an amended commit", `${TWO} git commit -q --amend -m again`],
          ["a rebase", `${TWO} git rebase -q --force-rebase HEAD~2; [ -f .git/ORIG_HEAD ]`],
          [
            "a bisect that was reset",
            `${TWO} git bisect start HEAD HEAD~2 >"$ROOT/said"; [ -n "$(find .git/refs/bisect -type f)" ]; git bisect reset 2>/dev/null`,
          ],
          [
            "a stash that was popped",
            `${TWO} echo s > a.txt; git stash -q; git stash pop -q; git checkout -q a.txt`,
          ],
          [
            "a branch made and deleted",
            `${TWO} git branch -q side/deep; git branch -q -D side/deep`,
          ],
          [
            "a branch made, packed and deleted",
            `${TWO} git branch -q side; ${PACKED}; git branch -q -D side`,
          ],
          [
            "a second worktree added and removed",
            `${TWO} git worktree add -q --detach "$ROOT/second"; git worktree remove "$ROOT/second"`,
          ],
          [
            "a commit that only the log still names",
            `${TWO} git reset -q --hard HEAD~1; [ -s .git/logs/HEAD ]`,
          ],
          ["a fetch that named no ref", `${TWO} git fetch -q . work; [ -s .git/FETCH_HEAD ]`],
          [
            "locks a killed git left",
            `${TWO} for lock in packed-refs refs/heads/work refs/heads/side refs/stash; do cp .git/refs/heads/work .git/$lock.lock; done`,
          ],
          [
            "empty folders",
            `${TWO} mkdir -p .git/refs/heads/side/deep .git/refs/remotes .git/worktrees .git/modules`,
          ],
          [
            "a line that peels the packed work",
            `${TWO} ${PACKED}; printf '^%s\\n' "$(git rev-parse HEAD)" >> .git/packed-refs`,
          ],
        ],
        "none",
      ),
    ),
  LONG,
);

/** Refs an agent can make, by the command that makes each. Git packs every one of them. */
const REFS: ReadonlyArray<Beside> = [
  ["a branch on a commit that is published", "git branch side HEAD~2"],
  ["a branch in a folder", "git branch side/deep/er"],
  ["a branch whose name starts with work", "git branch work2"],
  ["a branch whose name ends with refs/heads/work", "git branch refs/heads/work"],
  ["a plain tag", "git tag v1"],
  ["a tag with a message", "git tag -a -m v2 v2"],
  ["a stash", "echo s > a.txt; git stash -q"],
  ["notes", "git notes add -m n"],
  ["a replace ref", `git replace HEAD "$(git commit-tree -p HEAD~1 -m fake "HEAD^{tree}")"`],
  ["a remote ref", "git update-ref refs/remotes/origin/main HEAD"],
];

// Plant (W14b): leave out the packed refs; look at `refs/heads` alone; leave out `worktrees`, or `modules`; look for plain files alone; take a link for the ref `work`; take any packed ref whose name starts or ends like `work` for it; pass over every line that starts with `#`.
it.live(
  "W14b anything beside `work` is a stray and no snapshot shows it: a branch, a tag, a stash or any other ref, loose or packed, a second worktree on no branch, and the repository of a submodule",
  () =>
    really(
      besides(
        [
          ...REFS.flatMap(([label, make]): ReadonlyArray<Beside> => [
            [`${label}, loose`, `${TWO} ${make}; [ ! -e .git/packed-refs ]`],
            [`${label}, packed`, `${TWO} ${make}; ${PACKED}`],
          ]),
          // Git takes no such name and packs none of the next three.
          [
            "a branch with a line break in its name",
            `${TWO} cp .git/refs/heads/work "$(printf '.git/refs/heads/a\\nb')"`,
          ],
          [
            "a ref that names another",
            `${TWO} git symbolic-ref refs/remotes/origin/HEAD refs/heads/work`,
          ],
          ["a ref of this worktree alone", `${TWO} git update-ref refs/worktree/own HEAD`],
          ["a link to a ref", `${TWO} ln -s work .git/refs/heads/side`],
          [
            "a link in the place of the ref work, which a take refuses",
            `${TWO} mv .git/refs/heads/work "$ROOT/work"; ln -s "$ROOT/work" .git/refs/heads/work`,
            "refused worktree",
          ],
          ["a link to a folder", `${TWO} ln -s "$ROOT" .git/refs/tags/out`],
          [
            "a branch in a folder that ends with .lock",
            `${TWO} mkdir .git/refs/x.lock; cp .git/refs/heads/work .git/refs/x.lock/y`,
          ],
          [
            "a packed branch on the first line, with no header",
            `${TWO} printf '%s refs/heads/side\\n' "$(git rev-parse HEAD)" > .git/packed-refs`,
          ],
          [
            "a second header line among the packed refs",
            `${TWO} ${PACKED}; echo '# more' >> .git/packed-refs`,
          ],
          ["a second worktree on no branch", `${TWO} git worktree add -q --detach "$ROOT/second"`],
          ["what is left of a second worktree", `${TWO} mkdir -p .git/worktrees/second`],
          // The commit is in the submodule's own repository alone, which no ref of the worktree names.
          [
            "a commit in a submodule that is gone from the files",
            `${TWO} git init -q "$ROOT/m"; (cd "$ROOT/m"; echo s > s; git add s; git commit -q -m s); git -c protocol.file.allow=always submodule --quiet add "$ROOT/m" mod; (cd mod; echo t > s; git commit -q -a -m own); git reset -q --hard; rm -rf mod; tail -n 1 .git/modules/mod/logs/HEAD | grep -q own`,
          ],
          ["what is left of a submodule", `${TWO} mkdir -p .git/modules/mod`],
        ],
        "strays",
      ),
    ),
  LONG,
);

// Plant (W14c): do not look for `commondir`, or for `reftable`; drop the check that `refs`, `refs/heads`, `packed-refs`, `worktrees` or `modules` is no link, one at a time; do not look for a closed folder.
// No git here can make a repository with a reftable, so a folder of that name stands for one.
it.live(
  "W14c a worktree whose refs may be somewhere else, or cannot be read, is refused and never said to have none",
  () =>
    really(
      Effect.gen(function* () {
        yield* besides(
          [
            [
              "refs in another repository, which git reads there",
              `${NO_CLEANUP} ${TWO} cp -R .git "$ROOT/common"; git --git-dir="$ROOT/common" branch side; echo "$ROOT/common" > .git/commondir; git show-ref -q --verify refs/heads/side`,
            ],
            ["a commondir that leads nowhere", `${TWO} ln -s nowhere .git/commondir`],
            ["a folder named reftable", `${TWO} mkdir .git/reftable`],
            ...["refs", "refs/heads", "packed-refs", "worktrees", "modules"].map((name): Beside => [
              `a link in the place of ${name}`,
              `${TWO} git pack-refs --all; mkdir .git/worktrees .git/modules; mv .git/${name} "$ROOT/moved"; ln -s "$ROOT/moved" .git/${name}`,
            ]),
            [
              "a link in the place of .git",
              `${TWO} mv .git "$ROOT/moved"; ln -s "$ROOT/moved" .git`,
            ],
            ["no refs", `${TWO} rm -rf .git/refs`],
            ["a pipe in the place of packed-refs", `${TWO} mkfifo .git/packed-refs`],
            ["a file in the place of worktrees", `${TWO} echo w > .git/worktrees`],
            ["a file in the place of modules", `${TWO} echo m > .git/modules`],
            // Root may read a closed folder, so the script looks at its mode.
            [
              "a closed folder of refs",
              `${TWO} git branch side/deep; chmod 300 .git/refs/heads/side`,
            ],
            ["closed worktrees", `${TWO} mkdir .git/worktrees; chmod 300 .git/worktrees`],
            ["closed modules", `${TWO} mkdir .git/modules; chmod 300 .git/modules`],
          ],
          "refused worktree",
        );
      }),
    ),
  LONG,
);

// Plant (W14d): do not look whether `find` ended well; do not look whether `sed` did.
it.live(
  "W14d a step that fails never makes a worktree read as one with no strays: each call in turn prints half of what it says and ends with 1",
  () =>
    really(
      Effect.gen(function* () {
        const from = yield* store();
        const read = yield* local;
        const fs = yield* FileSystem.FileSystem;

        for (const [label, script, says] of [
          ["nothing beside it", PACKED, "none"],
          ["a loose branch", `${PACKED}; git branch side`, "strays"],
          ["a packed branch", `git branch side; ${PACKED}`, "strays"],
        ] as const) {
          const at = yield* opened(from);
          yield* agent(at.folder, `${TWO} ${script}`);

          const cut = (step: number) =>
            Effect.gen(function* () {
              const own = `${at.outside}/${step}`;
              yield* agent(at.outside, broken(own, step));
              const said = yield* strayed(shimmed(read, `${own}/bin`, "alone"), at);

              return { said, calls: (yield* fs.readDirectory(`${own}/calls`)).length };
            });

          const whole = yield* cut(0);
          expect(whole.said, label).toBe(says);
          expect(whole.calls, `${label}: the calls are counted`).toBeGreaterThan(1);

          for (let step = 1; step <= whole.calls; step += 1) {
            expect((yield* cut(step)).said, `${label}: call ${step} failed`).toBe(
              "refused worktree",
            );
          }
        }
      }),
    ),
  LONG,
);

/** A folder of programs, `bin`, that write down each call in `calls`. The nth one does `meanwhile` in the worktree once it has done its own work, as another program could. */
const joined = (own: string, at: Place, step: number, meanwhile: string) => `
mkdir -p "${own}/bin" "${own}/calls"
cat > "${own}/tool" <<'END'
#!/bin/sh
n=$(($(ls "${own}/calls" | wc -l) + 1))
: > "${own}/calls/$n"
"\${0##*/}" "$@"
code=$?
[ $n -ne ${step} ] || (cd "${at.folder}" && ${meanwhile}) >&2 || exit 99
exit $code
END
sed "2i PATH='$PATH'" "${own}/tool" > "${own}/bin/cat"
chmod +x "${own}/bin/cat"
for tool in ${TOOLS.filter((tool) => tool !== "cat").join(" ")}; do ln "${own}/bin/cat" "${own}/bin/$tool"; done
`;

// Plant (W14e): read the packed refs before the loose ones; look for a `reftable` before the refs are read.
it.live(
  "W14e a branch that git moves while the script looks is never lost between two places: loose refs that are packed, and packed refs that go to another store, after each program call in turn",
  () =>
    really(
      Effect.gen(function* () {
        const from = yield* store();
        const read = yield* local;
        const fs = yield* FileSystem.FileSystem;

        for (const [label, script, meanwhile, says] of [
          ["packed for the first time", "git branch side", "git pack-refs --all --prune", "strays"],
          [
            "packed beside older ones",
            `${PACKED}; git branch side`,
            "git pack-refs --all --prune",
            "strays",
          ],
          [
            "moved to a reftable",
            `git branch side; ${PACKED}`,
            "mkdir .git/reftable && mv .git/packed-refs .git/reftable",
            "refused worktree",
          ],
        ] as const) {
          let reached = true;
          let step = 0;

          // A new worktree for each call, until a run ends before the call that would be next.
          while (reached) {
            step += 1;
            const at = yield* opened(from);
            const own = `${at.outside}/own`;
            yield* agent(at.folder, `${TWO} ${script}`);
            yield* agent(at.outside, joined(own, at, step, meanwhile));
            const said = yield* strayed(shimmed(read, `${own}/bin`, "alone"), at);
            reached = (yield* fs.readDirectory(`${own}/calls`)).length >= step;

            if (reached) {
              expect(said, `${label} after call ${step}`).toBe(says);
            }
          }

          expect(step, `${label}: the calls are counted`).toBeGreaterThan(2);
        }
      }),
    ),
  LONG,
);
