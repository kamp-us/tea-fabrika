// The laws of what fills an agent's session, with real git on real folders: each home gets its own commit, and a stop at any step costs nothing.
import { expect, it } from "@effect/vitest";
import { Ledger } from "@kalfa/ledger";
import { Process } from "@kalfa/program";
import { Duration, Effect, Exit } from "effect";
import * as Digest from "effect/crypto/Digest";

import { really, TWO, world } from "./EditsReal.test-support.ts";
import { nowhere } from "./SessionFiles.test-support.ts";
import { refilling } from "./SessionFill.ts";

const LONG = 300_000;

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

it.live(
  "E13 a session that only answers mentions gets an empty folder and nothing of our repository",
  () =>
    really(
      Effect.gen(function* () {
        const on = yield* world;
        const origin = on.originOf("mention");
        yield* on.files
          .mentioned("00000000-0000-4000-8000-000000000061", origin)
          .pipe(Effect.provideService(Ledger, on.ledger), Effect.provide(Digest.layerWebCrypto));
        // A start that was cut fills it again.
        for (let i = 0; i < 2; i++) yield* on.fill(origin);
        expect(yield* on.inside(origin, 'ls -A; ls -A "$HOME"')).toBe("scratch\ntree\n");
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
// Plants: make the folder with `mkdir` alone; refuse to write the file with the name over one that is there.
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
            expect((yield* on.rows).map(({ _tag }) => _tag)).toEqual([
              "asked",
              "taken",
              "accepted",
            ]);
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

const GIT = "git -c user.name=agent -c user.email=agent@example.invalid";
/** A program of the agent's own that leaves a mark wherever it runs. */
const OWN = `printf '#!/bin/sh\\necho ran >> "%s/ran"\\ncat\\n' "$HOME" > "$HOME/own"; chmod +x "$HOME/own"`;
/** What an agent can leave where its next turn starts. Each is a folder that has to be good again. */
const LEFT = {
  nothing: ":",
  "changed, new, ignored and missing files": `echo x > a.txt; echo new > new.txt; mkdir ignored; echo i > ignored/i; rm b.txt; rm -r d; mkdir b.txt`,
  "commits, branches, a tag, a stash and packed refs": `echo x > a.txt; ${GIT} commit -qam mine; git tag t; git branch b; git pack-refs --all; echo y > a.txt; ${GIT} stash -q; git checkout -q --detach`,
  "hooks, settings and filters of its own": `${OWN}
    mkdir -p .git/info .git/hooks
    for hook in pre-commit post-checkout post-index-change reference-transaction post-commit; do cp "$HOME/own" .git/hooks/$hook; done
    echo '* filter=own diff=own text eol=crlf' > .git/info/attributes
    for key in core.fsmonitor filter.own.clean filter.own.smudge diff.own.textconv; do git config $key "$HOME/own"; done
    git config core.autocrlf true; git config core.worktree /nonexistent; git config remote.origin.url /nonexistent`,
  "locks of a stopped git": `touch .git/index.lock .git/HEAD.lock .git/config.lock .git/refs/heads/work.lock .git/shallow.lock`,
  "a merge left open, and objects of others": `${GIT} commit -q --allow-empty -m one; echo /nonexistent > .git/objects/info/alternates; cp .git/HEAD .git/MERGE_HEAD; echo x > .git/objects/x`,
  "no repository": "rm -rf .git",
  "a repository with no objects": "rm -rf .git/objects",
  "files that only it may write": `chmod 400 a.txt; chmod 700 d; chmod 777 .git`,
  "settings of its own in its home": `git config --global core.hooksPath /nonexistent; git config --global user.name someone`,
  "its home's settings as a link": `echo kept > "$HOME/kept"; rm "$HOME/.gitconfig"; ln -s "$HOME/kept" "$HOME/.gitconfig"`,
  "its home's settings as a folder": `rm "$HOME/.gitconfig"; mkdir "$HOME/.gitconfig"; echo x > "$HOME/.gitconfig/x"`,
} as const;
/** What has another folder in the place of ours. It is never filled, and never called filled. */
const REFUSED = {
  "a link in place of the folder": `mkdir "$HOME/other"; mv "$PWD" "$HOME/tree.old"; ln -s "$HOME/other" "$HOME/tree"`,
  "a link in place of .git": `mv .git "$HOME/moved"; ln -s "$HOME/moved" .git`,
  "a link in place of the objects": `mv .git/objects "$HOME/objects"; ln -s "$HOME/objects" .git/objects`,
  "a file in place of .git": `rm -rf .git; echo x > .git`,
} as const;
const LIMIT = { bytes: 1_000_000, time: Duration.minutes(1) };

// Plants: skip the fill; fill a second folder beside it; leave the ignored files; follow a link in the home; open a folder with no repository.
it.live(
  "F4 between two turns the folder gets the commit of the next one, as if nobody had worked there, and what is no folder of ours is refused",
  () =>
    really(
      Effect.gen(function* () {
        const on = yield* world;
        const ours = {
          store: on.root + "/ours",
          read: (yield* on.real.home(on.originOf("any"))).read,
        };
        const refill = refilling(ours, LIMIT);
        /** A session that ran at the first commit and left something. */
        const ran = Effect.fnUntraced(function* (job: string, left: string) {
          const origin = on.originOf(job);
          yield* on.saveSession(origin, on.base);
          yield* on.fill(origin);
          yield* on.inside(origin, left);
          return { origin, home: yield* on.real.home(origin) };
        });
        const commits = [on.base, on.elsewhere] as const;
        const fresh = yield* Effect.forEach(commits, (commit, n) =>
          Effect.gen(function* () {
            const origin = on.originOf("fresh-" + n);
            yield* on.saveSession(origin, commit);
            yield* on.fill(origin);
            return yield* on.inside(origin, FILLED);
          }),
        );
        expect(fresh[0]).not.toBe(fresh[1]);
        for (const [what, left] of Object.entries(LEFT)) {
          const { origin, home } = yield* ran("left " + what, left);
          // An older one, a newer one, and the same one again.
          for (const n of [1, 1, 0]) {
            // Whoever stands in the folder still does: it is the same folder.
            const before = yield* on.inside(origin, 'rm -f "$HOME/ran"; ls -di "$PWD"');
            yield* refill(commits[n]!, home);
            const shown = JSON.stringify([what, n]);
            expect(yield* on.inside(origin, 'ls -di "$PWD"; [ ! -e "$HOME/ran" ]'), shown).toBe(
              before,
            );
            expect(yield* on.inside(origin, FILLED), shown).toBe(fresh[n]);
          }
          if (what === "its home's settings as a link")
            expect(yield* on.inside(origin, 'cat "$HOME/kept"')).toBe("kept\n");
        }
        for (const [what, left] of Object.entries(REFUSED)) {
          const { home } = yield* ran("refused " + what, left);
          const exit = yield* Effect.exit(refill(on.elsewhere, home));
          expect(Exit.hasFails(exit), what).toBe(true);
        }
        // A commit that we do not have is a fault of ours. The folder stays as it was.
        const { origin, home } = yield* ran("no such commit", "echo mine > a.txt");
        const exit = yield* Effect.exit(refill(nowhere, home));
        expect([Exit.hasDies(exit), Exit.hasFails(exit)]).toEqual([true, false]);
        expect(yield* on.inside(origin, "cat a.txt")).toBe("mine\n");
      }),
    ),
  LONG,
);
