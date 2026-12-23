// The laws of `edit` and `verify` with real git on real folders: what a builder does in its own shell, and what our side says of it. Every end
// here is the end of a program, never a time.
import { expect, it } from "@effect/vitest";
import type { Edit } from "@kalfa/fabrika/work/edit";
import { CommitId } from "@kalfa/git/CommitId";
import * as Ref from "@kalfa/git/Ref";
import * as Tree from "@kalfa/git/Tree";
import { Process } from "@kalfa/program";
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

// Plant: find the commit by the job's name and the agent alone.
it.live(
  "E12 each home holds the commit its own session was asked for with, also when a job of the same name has the same agent in another room, after a new summon or in another role, and a session nobody asked for is not filled",
  () =>
    really(
      Effect.gen(function* () {
        const on = yield* world;
        const origin = on.originOf("same");
        const { work } = origin;
        const start = Process.Id.make("00000000-0000-4000-8000-0000000000cc");
        const sessions = [
          [origin, on.base],
          [{ ...origin, work: { ...work, room: "other" } }, on.elsewhere],
          [{ ...origin, start }, on.elsewhere],
          [{ ...origin, start, work: { ...work, role: "reviewer" } }, on.base],
        ] as const;
        for (const [session, commit] of sessions) yield* on.saveSession(session, commit);
        for (const [session] of sessions) yield* on.fill(session);
        for (const [session, commit] of sessions) {
          const holds = yield* on.inside(
            session,
            "git rev-parse HEAD; ls else.txt 2>/dev/null || :",
          );
          expect(holds, JSON.stringify(session)).toBe(
            commit + "\n" + (commit === on.elsewhere ? "else.txt\n" : ""),
          );
          expect(yield* on.inside(session, "git status --porcelain")).toBe("");
        }
        const nobody = { ...origin, work: { ...work, role: "planner" } };
        expect(yield* Effect.flip(on.fill(nobody))).toMatchObject({ _tag: "NoSession" });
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

/** All that a turn starts from: the commit, each file with its mode, the settings, and that nothing is changed or older. */
const FILLED = `
git rev-parse HEAD
git symbolic-ref HEAD
git rev-list --count HEAD
git status --porcelain --ignored
git config --list --local | sort
find . -path ./.git -prune -o -printf '%P %m %l\\n' | sort
find . -type f -path './.git/*' ! -name index ! -name '*.pack' ! -name '*.idx' ! -name '*.rev' | sort
cat "$HOME/.gitconfig"
`;
// Plants: save `accepted` before the ref; let `git config` write the name.
it.live(
  "E7 stopped before or after any step that fills a session and started again, the builder starts from the same worktree and one turn is paid for",
  () =>
    really(
      Effect.gen(function* () {
        /** One write that is stopped at its `at`th call, and what the builder then found. */
        const seen = (at?: number, when: "before" | "after" = "after") =>
          Effect.gen(function* () {
            const on = yield* world;
            const { step, owner } = yield* on.job(20);
            on.turn.turn = `{ ${FILLED} } > ../filled; ${TWO}`;
            const life = Effect.gen(function* () {
              const ask = yield* on.open();
              return yield* yield* ask({ kind: "write", id: "w1", by: step, data: on.data });
            }).pipe(Effect.scoped);
            if (at === undefined) on.goOn();
            else {
              const hit = yield* on.stopAt(at + 1, when);
              yield* Effect.raceFirst(Effect.asVoid(life), hit);
              expect(on.paid).toEqual([]);
              on.goOn();
            }
            expect(yield* life).toMatchObject({ _tag: "edited" });
            expect(on.paid).toHaveLength(1);
            expect((yield* on.rows).map(({ _tag }) => _tag)).toEqual(["asked", "accepted"]);
            expect(on.answers).toHaveLength(1);
            return { calls: [...on.calls], filled: yield* on.inside(owner.id, "cat ../filled") };
          }).pipe(Effect.scoped);
        const whole = yield* seen();
        const fills = whole.calls.flatMap((call, at) => (call === "fill" ? [at] : []));
        expect(fills).toHaveLength(4);
        for (const at of fills)
          for (const when of ["before", "after"] as const)
            expect((yield* seen(at, when)).filled, `${when} ${at}`).toBe(whole.filled);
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
