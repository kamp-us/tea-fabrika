// The laws of `edit` and `verify` with real git on real folders: what a builder does in its own shell, and what our side says of it. Every end
// here is the end of a program, never a time.
import { expect, it } from "@effect/vitest";
import type { Edit } from "@kalfa/fabrika/work/edit";
import { CommitId } from "@kalfa/git/CommitId";
import * as Ref from "@kalfa/git/Ref";
import * as Tree from "@kalfa/git/Tree";
import { Effect, Option, Schema } from "effect";

import { MARK, overheard } from "./Edits.test-support.ts";
import { AFRESH, really, TWO, type World, world } from "./EditsReal.test-support.ts";

const LONG = 300_000;
const id = Schema.decodeUnknownSync(CommitId);
const path = Schema.decodeUnknownSync(Tree.Path);
const failed = (why: string) => ({ _tag: "failed", why });
/** The author and the committer of each commit in a shell's repository. */
const NAMES = `git log --format='%an <%ae>, %cn <%ce>' | sort -u`;
const OURS = "kalfa <kalfa@localhost>, kalfa <kalfa@localhost>\n";

/** One job on this world, with the two things it may ask. */
const starting = Effect.fnUntraced(function* (on: World) {
  const made = yield* on.job(20);
  const ask = yield* on.open();
  const { step } = made;
  return {
    job: made.owner.id,
    write: Effect.fnUntraced(function* (request = "w1") {
      return (yield* yield* ask({ kind: "write", id: request, by: step, data: on.data })) as {
        readonly _tag: string;
        readonly edit: Edit;
      };
    }),
    fix: Effect.fnUntraced(function* (request: string) {
      const data = { notes: "Use less milk." };
      return (yield* yield* ask({ kind: "fix", id: request, by: step, data })) as {
        readonly _tag: string;
        readonly edit: Edit;
        readonly made: number;
      };
    }),
    check: Effect.fnUntraced(function* (request: string, edit: Edit) {
      return yield* yield* ask({ kind: "check", id: request, by: step, data: { edit } });
    }),
  };
});

// Plants: leave the file with the name out; write it with `git config --global`.
it.live(
  "E12 a builder that sets nothing commits under our name, in any repository and beside a lock a stopped try left, and one that takes a name of its own is taken too and is named nowhere",
  () =>
    really(
      Effect.gen(function* () {
        const on = yield* world;
        const { job, write } = yield* starting(on);
        on.turn.home = 'touch "$HOME/.gitconfig.lock"';
        on.turn.turn = `${TWO} git init -q ../second; cd ../second; echo 1 > a; git add a; git commit -q -m a`;
        expect(yield* write("w1")).toMatchObject({ _tag: "edited" });
        expect(yield* on.inside(job, `git log -2 --format='%an <%ae>, %cn <%ce>' | sort -u`)).toBe(
          OURS,
        );
        expect(yield* on.inside(job, `cd ../second; ${NAMES}`)).toBe(OURS);

        on.turn.turn = `${AFRESH} git config user.name ${MARK}; git config user.email ${MARK}@example.test; ${TWO}`;
        expect(yield* write("w2")).toMatchObject({ _tag: "edited" });
        expect(yield* on.inside(job, "git log -1 --format=%an")).toBe(MARK + "\n");
        expect(JSON.stringify([yield* on.rows, on.answers, yield* on.refs])).not.toContain(MARK);
      }),
    ),
  LONG,
);

// Plant: judge by paths and contents alone, and never by modes.
it.live(
  "E11 a file that is executable may be edited or removed and keeps its mode, and any other change of a mode, a link or a submodule is stuck with the one sentence for it",
  () =>
    really(
      Effect.gen(function* () {
        const on = yield* world;
        const { write } = yield* starting(on);
        const mode = { _tag: "stuck", why: "mode" };
        const sub =
          "git update-index --add --cacheinfo 160000,2222222222222222222222222222222222222222";
        for (const [n, [what, script, says]] of (
          [
            ["edited", `echo more >> run; ${TWO}`, "100755"],
            ["removed", `git rm -q run; ${TWO}`, ""],
            ["new executable", `echo 1 > x; chmod +x x; ${TWO}`, mode],
            [
              "new executable in the last commit",
              `${TWO} echo 1 > x; chmod +x x; git add x; git commit -q --amend -m x`,
              mode,
            ],
            ["made executable", `chmod +x b.txt; ${TWO}`, mode],
            ["made plain", `chmod -x run; ${TWO}`, mode],
            ["edited and made plain", `echo more >> run; chmod -x run; ${TWO}`, mode],
            ["renamed", `mv run ran; ${TWO}`, mode],
            ["new link", `ln -s a.txt l; ${TWO}`, mode],
            ["link to another file", `ln -sf b.txt link; ${TWO}`, mode],
            ["removed link", `rm link; ${TWO}`, mode],
            ["link made a file", `rm link; echo 1 > link; ${TWO}`, mode],
            ["new submodule", `${sub},n; mkdir n; ${TWO}`, mode],
            ["submodule at another commit", `${sub},sub; ${TWO}`, mode],
            ["removed submodule", `git rm -q --cached sub; rmdir sub; ${TWO}`, mode],
          ] as const
        ).entries()) {
          on.turn.turn = AFRESH + script;
          const answer = yield* write(`w${n}`);
          if (typeof says !== "string") {
            expect(answer, what).toEqual(says);
            continue;
          }
          expect(answer, what).toMatchObject({ _tag: "edited" });
          const listed = yield* on.ours(`git ls-tree ${answer.edit.tree} run`);
          expect(listed.slice(0, 6), what).toBe(says);
        }
      }),
    ),
  LONG,
);

/** What a builder's session may hold after its edit was accepted, and what a check says of it: nothing is wrong, it changed, or it cannot be read. */
const AFTER: readonly (readonly [
  what: string,
  script: string,
  why: "" | "changed" | "worktree",
])[] = [
  ["nothing", ":", ""],
  ["one byte", "printf 'twp\\n' > a.txt", "changed"],
  [
    "one byte, with the same size and the old times",
    `touch -r a.txt ../ref; printf 'twp\\n' > a.txt; touch -r ../ref a.txt`,
    "changed",
  ],
  ["a new file", "echo n > new", "changed"],
  ["a mode", "chmod +x a.txt", "changed"],
  ["a removed file", "rm b.txt", "changed"],
  ["a file made a link", "rm b.txt; ln -s a.txt b.txt", "changed"],
  ["the index alone", "cp a.txt ../a; echo s > a.txt; git add a.txt; cat ../a > a.txt", "changed"],
  ["staged and on disk", "echo s > a.txt; git add a.txt", "changed"],
  [
    "a byte behind assume-unchanged",
    "git update-index --assume-unchanged a.txt; echo q > a.txt",
    "changed",
  ],
  [
    "a byte behind skip-worktree",
    "git update-index --skip-worktree a.txt; echo q > a.txt",
    "changed",
  ],
  ["intent to add", "echo q > iq; git add -N iq", "changed"],
  ["flags alone", "git update-index --assume-unchanged a.txt", ""],
  [
    "a name in info/exclude",
    "mkdir -p .git/info; echo new >> .git/info/exclude; echo n > new",
    "changed",
  ],
  [
    "a line end the builder's own attributes hide",
    "mkdir -p .git/info; echo '* text=auto eol=lf' > .git/info/attributes; printf 'two\\r\\n' > a.txt",
    "changed",
  ],
  ["a tracked file that is ignored", "echo other > kept.log", "changed"],
  ["an ignored file", "mkdir ignored; echo n > ignored/x", ""],
  [
    "an ignore rule that hides itself",
    "mkdir q; printf '*\\n' > q/.gitignore; echo n > q/x",
    "worktree",
  ],
  ["a file in a submodule's folder", "echo x > sub/x", "worktree"],
  ["a file named .git", "echo evil > d/.git", "worktree"],
  ["a folder named .git", "mkdir d/.git; echo evil > d/.git/x", "worktree"],
  ["no repository", "rm -rf .git", "worktree"],
  ["one more commit", "echo 3 > c; git add c; git commit -q -m more", "changed"],
  ["one more commit with nothing in it", "git commit -q --allow-empty -m more", "changed"],
  ["one commit fewer", "git reset -q --hard HEAD~1", "changed"],
  ["a ref moved to one commit fewer, with the files kept", "git reset -q --soft HEAD~1", "changed"],
  ["another message on the same files", "git commit -q --amend -m other", "changed"],
];
// Plants: answer from the saved row; save the row of a check that failed.
it.live(
  "E6 one byte, mode, name, index entry or commit after an edit was accepted fails its check and leaves no row, however it is hidden, and the edit as it was passes again",
  () =>
    really(
      Effect.gen(function* () {
        const on = yield* world;
        const { job, write, check } = yield* starting(on);
        const { edit } = yield* write();
        yield* on.inside(job, "cp -a . ../kept");
        const checked = on.rows.pipe(
          Effect.map((rows) => rows.filter(({ _tag }) => _tag === "verified").length),
        );
        for (const [n, [what, script, why]] of AFTER.entries()) {
          yield* on.inside(job, "cd ..; rm -rf tree; cp -a kept tree");
          yield* on.inside(job, script);
          const before = yield* checked;
          const answer = yield* check(`c${n}`, edit);
          expect(answer, what).toEqual(
            why === "" ? { _tag: "verified", edit, check: `c${n}` } : failed(why),
          );
          expect((yield* checked) - before, what).toBe(why === "" ? 1 : 0);
        }
        yield* on.inside(job, "cd ..; rm -rf tree; cp -a kept tree");
        expect(yield* check("last", edit)).toMatchObject({ _tag: "verified" });
        expect(on.paid).toHaveLength(1);
      }),
    ),
  LONG,
);

// Plant: save the row without the ref.
it.live(
  "E9 from the saved row and its ref alone, after a restart and git's own clean-up, each commit reads back as the builder made it, on the saved parent",
  () =>
    really(
      Effect.gen(function* () {
        const on = yield* world;
        const { job, write } = yield* starting(on);
        on.turn.turn = `echo t > a.test.ts; git add -A; git commit -q -m 'laws' -m 'two  lines '; echo two > a.txt; rm b.txt; git add -A; git commit -q -m change`;
        yield* write();
        yield* on.ours("git gc -q --prune=now");
        expect(yield* on.ours("git count-objects")).toMatch(/^0 objects/);
        yield* on.inside(job, "cd ..; rm -rf tree");

        const row = (yield* on.rows).find(({ _tag }) => _tag === "accepted") as unknown as {
          readonly edit: Edit;
        };
        const { parent, commits, tree } = row.edit;
        const git = yield* on.repository;
        const [ref, ...others] = yield* git.readRefs(Ref.RefName.make("refs/kalfa/edits"));
        expect(others).toEqual([]);
        expect(parent).toBe(on.base);
        const line = yield* git.walk({ include: [ref!.commit], exclude: [id(parent)] });
        expect(line.map((commit) => ({ commit: commit.id, tree: commit.tree }))).toEqual(commits);
        expect(line.map(({ message }) => message)).toEqual(["laws\n\ntwo  lines\n", "change\n"]);
        expect(line.map(({ parents }) => parents)).toEqual([[parent], [line[0]!.id]]);
        expect(line[1]!.tree).toBe(tree);
        const holds = Effect.fnUntraced(function* (at: number, name: string) {
          const bytes = yield* git.readFile(line[at]!.id, path(name));
          return Option.getOrUndefined(Option.map(bytes, (each) => new TextDecoder().decode(each)));
        });
        const files = ["a.test.ts", "a.txt", "b.txt", "run"];
        expect(yield* Effect.forEach(files, (name) => holds(0, name))).toEqual([
          "t\n",
          "one\n",
          "b\n",
          "run\n",
        ]);
        expect(yield* Effect.forEach(files, (name) => holds(1, name))).toEqual([
          "t\n",
          "two\n",
          undefined,
          "run\n",
        ]);
      }),
    ),
  LONG,
);

// Plants: put the message of a commit in `accepted`; log the whole error of a pending edit.
it.live(
  "E8 with a real commit, no row, answer, ref, span or log line holds the folder, a file, a message, a name, an email or a login",
  () =>
    really(
      Effect.gen(function* () {
        const on = yield* world;
        // A folder of this name is above all others here.
        expect(on.root).toContain(MARK);
        on.turn.turn = `
git config user.name ${MARK}
git config user.email ${MARK}@example.test
git config credential.helper '!echo password=${MARK}'
echo ${MARK} > ${MARK}.test.ts
git add -A
git commit -q -m ${MARK}
echo ${MARK} > a.txt
git add -A
git commit -q -m ${MARK}
`;
        const { job, answer, heard, spans } = yield* Effect.gen(function* () {
          const found = yield* overheard(
            Effect.gen(function* () {
              const { job, write, check } = yield* starting(on);
              const { edit } = yield* write();
              const good = yield* check("c1", edit);
              yield* on.inside(job, `echo ${MARK} > new`);
              const changed = yield* check("c2", edit);
              yield* on.inside(job, "rm -rf .git");
              return { job, answer: [good, changed, yield* check("c3", edit)] };
            }),
          );
          return { ...found, ...found.answer };
        });
        expect(job).toBeDefined();
        expect(answer).toMatchObject([{ _tag: "verified" }, failed("changed"), failed("worktree")]);
        expect(spans).toContain("git.checkWorktree");
        expect(heard.filter((each) => each.includes(MARK))).toEqual([]);
        expect(JSON.stringify([yield* on.rows, on.answers, yield* on.refs])).not.toContain(MARK);
      }),
    ),
  LONG,
);

// Plant: judge a commit without a look at its message.
it.live(
  "E1 a commit whose message is blank or not text is no edit, and one that git itself made text is",
  () =>
    really(
      Effect.gen(function* () {
        const on = yield* world;
        const { write } = yield* starting(on);
        on.turn.turn = `${TWO} git commit -q --amend --allow-empty-message -m ''`;
        expect(yield* write("w1")).toEqual({ _tag: "stuck", why: "message" });
        on.turn.turn = `${AFRESH} ${TWO} printf 'caf\\351\n' | git commit -q --amend -F -`;
        expect(yield* write("w2")).toMatchObject({ _tag: "edited" });
        on.turn.turn = `${AFRESH} ${TWO}
git cat-file commit HEAD | LC_ALL=C sed "s/^change$/$(printf 'caf\\351')/" > ../raw
git update-ref HEAD "$(git hash-object -t commit -w --literally ../raw)"`;
        expect(yield* write("w3")).toEqual({ _tag: "stuck", why: "worktree" });
      }),
    ),
  LONG,
);

/** One more commit on what is there, which adds a file. */
const one = (name: string) => `echo ${name} > ${name}; git add -A; git commit -q -m ${name}\n`;
const ended = { how: "ended", reason: "end_turn" } as const;
/** The folder of a session, as one word that any change of a file, a mode or a time changes. */
const SAME = `find . -printf '%p %y %m %s %T@ %l\n' | sort > ../list; find . -type f -exec sha256sum {} + | sort >> ../list; sha256sum < ../list`;

// Plants: a fresh session for each fix; save only the turn's commits; look at a fix's worktree from the edit's own parent; take an older edit
// as verified without a look at the line.
it.live(
  "F1 a write and its fixes work in one worktree, F3 each commit of the job's line reads back from the last ref alone, and F3b any change after a fix fails its check",
  () =>
    really(
      Effect.gen(function* () {
        const on = yield* world;
        const { job, write, fix, check } = yield* starting(on);
        const first = yield* write("w1");
        yield* on.inside(job, "mkdir -p ../beside; echo mine > ../beside/x");
        // The first fix leaves a file over. The second one finds that file and the commit before it, and both count.
        on.turn.turn = one("c") + "echo d > d.txt";
        expect(yield* fix("f1")).toEqual({ _tag: "stuck", why: "left" });
        on.turn.turn = "test -f d.txt; test -f ../beside/x; git add -A; git commit -q -m d";
        const second = yield* fix("f2");
        expect(second).toMatchObject({ _tag: "edited", made: 2, edit: { parent: on.base } });
        on.turn.turn = one("e");
        const third = yield* fix("f3");
        expect(third).toMatchObject({ _tag: "edited", made: 1, edit: { parent: on.base } });
        expect(third.edit.commits).toHaveLength(5);
        expect(third.edit.commits.slice(0, 4)).toEqual(second.edit.commits);
        expect(second.edit.commits.slice(0, 2)).toEqual(first.edit.commits);

        // Any change after the last fix, and the last fix as it was again.
        yield* on.inside(job, "cp -a . ../kept");
        for (const [n, [what, script, why]] of AFTER.entries()) {
          yield* on.inside(job, "cd ..; rm -rf tree; cp -a kept tree");
          yield* on.inside(job, script);
          expect(yield* check(`c${n}`, third.edit), what).toMatchObject(
            why === "" ? { _tag: "verified" } : failed(why),
          );
        }
        // An older edit fails once one of its own commits is another one, with the same files and the same later work on top.
        const REWORDED = `tip=$(git rev-parse HEAD); git reset -q --hard HEAD~3
git commit -q --amend -m other; git cherry-pick "$tip~3..$tip"; git diff --quiet "$tip"`;
        yield* on.inside(job, "cd ..; rm -rf tree; cp -a kept tree");
        yield* on.inside(job, REWORDED);
        expect(yield* check("reworded", first.edit)).toEqual(failed("changed"));
        // It holds while its commits start the line, whatever its job did on top.
        yield* on.inside(job, "cd ..; rm -rf tree; cp -a kept tree");
        expect(yield* check("old", first.edit)).toMatchObject({ _tag: "verified" });

        // The worktree is gone, the older edits' refs too, and git cleans up: the last ref keeps the whole line.
        const git = yield* on.repository;
        const last = third.edit.commits.at(-1)!.commit;
        for (const { name, commit } of yield* git.readRefs(Ref.RefName.make("refs/kalfa/edits")))
          if (commit !== last) yield* on.ours(`git update-ref -d ${name}`);
        yield* on.ours("git gc -q --prune=now");
        yield* on.inside(job, "cd ..; rm -rf tree kept");
        const [ref, ...others] = yield* git.readRefs(Ref.RefName.make("refs/kalfa/edits"));
        expect(others).toEqual([]);
        const line = yield* git.walk({ include: [ref!.commit], exclude: [id(third.edit.parent)] });
        expect(line.map((each) => ({ commit: each.id, tree: each.tree }))).toEqual(
          third.edit.commits,
        );
        expect(line.map(({ message }) => message.trim())).toEqual([
          "laws",
          "change",
          "c",
          "d",
          "e",
        ]);
        const bytes = yield* git.readFile(ref!.commit, path("d.txt"));
        expect(new TextDecoder().decode(Option.getOrThrow(bytes))).toBe("d\n");
      }),
    ),
  LONG,
);

// Plants: go on in the session of a turn that was cut off; leave out the look whether the home has the commit; look from the edit's own parent.
it.live(
  "F2 a fix after a cut turn starts in a new worktree on the last accepted commit and the old one stays as it was, F3b both edits are verified, and F1b no home is used that lacks the commit",
  () =>
    really(
      Effect.gen(function* () {
        const on = yield* world;
        const { job, write, fix, check } = yield* starting(on);
        const first = yield* write("w1");
        const accepted = first.edit.commits.at(-1)!.commit;
        on.script.outcome = { how: "stuck" };
        on.turn.turn = one("half") + "echo half > more";
        expect(yield* fix("f1")).toEqual({ _tag: "stuck", why: "cut" });
        const old = yield* on.inside(job, SAME);

        on.script.outcome = ended;
        on.turn.turn = `git rev-parse HEAD > ../began; git status --porcelain >> ../began; ${one("c")}`;
        const second = yield* fix("f2");
        expect(second).toMatchObject({ _tag: "edited", made: 1, edit: { parent: on.base } });
        expect(second.edit.commits.slice(0, 2)).toEqual(first.edit.commits);
        const fresh = `${job}/3/${accepted}`;
        expect(yield* on.inside(fresh, "cat ../began")).toBe(accepted + "\n");
        expect(yield* check("c1", second.edit)).toMatchObject({ _tag: "verified" });
        expect(yield* on.inside(job, SAME)).toBe(old);

        // A write stands on the starting commit, which the home of that fix never had, and the next fix on one this home never had.
        on.turn.turn = `git rev-parse HEAD > ../began; ${one("a.test.ts")}`;
        expect(yield* write("w2")).toEqual({ _tag: "stuck", why: "commits" });
        expect(yield* on.inside(`${job}/4/${on.base}`, "cat ../began")).toBe(on.base + "\n");
        on.turn.turn = one("e");
        const third = yield* fix("f3");
        expect(third).toMatchObject({ _tag: "edited", made: 1 });
        expect(third.edit.commits).toHaveLength(4);
        expect(third.edit.commits.slice(0, 3)).toEqual(second.edit.commits);
        // The older edit's own worktree is untouched, so it still stands.
        expect(yield* check("c2", second.edit)).toMatchObject({ _tag: "verified" });
        expect(yield* check("c3", third.edit)).toMatchObject({ _tag: "verified" });
      }),
    ),
  LONG,
);
