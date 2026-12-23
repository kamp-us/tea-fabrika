// A reviewer's conversation over several commits, in a real container: the real session code, our real fill, real Git, and a scripted agent that
// keeps each conversation in a file. Without `KALFA_CONTAINER_TOOL` the container command is a stand-in over Docker, so a pass there says nothing
// about Apple's command. No model runs.
import { execFile } from "node:child_process";
import { mkdir, mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { promisify } from "node:util";

import { NodeServices } from "@effect/platform-node";
import { expect, it } from "@effect/vitest";
import type { SessionHome } from "@kalfa/agents/mac";
import { bash, side } from "@kalfa/agents/test/home";
import { make, Refused, Spec } from "@kalfa/container";
import { able, build, tool } from "@kalfa/container/test/image";
import { CommitId } from "@kalfa/git/CommitId";
import * as GitProcess from "@kalfa/git/process";
import { Repository } from "@kalfa/git/Repository";
import { Ledger } from "@kalfa/ledger";
import * as Sqlite from "@kalfa/ledger/sqlite";
import { Process, Program } from "@kalfa/program";
import { Context, Duration, Effect, Layer, Option, Schema, Stream } from "effect";
import { Digest } from "effect/crypto";
import { ChildProcess, ChildProcessSpawner } from "effect/process";

import { gitSettings } from "./Changes.test-support.ts";
import { database, project } from "./CI.test-support.ts";
import { filling, refilling } from "./SessionFill.ts";
import { TicketAdmission, tracker } from "./Tracker.ts";

const exec = promisify(execFile);
const image = await build("kalfa-app-review-test:1");
const LIMIT = { bytes: 64 * 1024 * 1024, time: Duration.seconds(60) };
const job = Process.Id.make("00000000-0000-4000-8000-000000000007");
const session = { role: "reviewer", job };

/** Our repository with three commits, and a way to run a program beside it. */
const repository = Effect.fnUntraced(function* (root: string) {
  const { stdout } = yield* Effect.promise(async () => {
    await mkdir(join(root, "made"));
    return exec(
      "bash",
      [
        "-ec",
        `git init -q -b main .
        for n in one two three; do echo $n >a.txt; echo $n >only-$n.txt; git add -A; git commit -qm $n; git rm -q only-$n.txt; done
        git clone -q --bare . ../store; git rev-parse HEAD~2 HEAD~1 HEAD`,
      ],
      {
        cwd: join(root, "made"),
        env: {
          PATH: process.env["PATH"],
          HOME: "/nonexistent",
          GIT_CONFIG_NOSYSTEM: "1",
          GIT_AUTHOR_NAME: "Ada",
          GIT_AUTHOR_EMAIL: "ada@example.test",
          GIT_COMMITTER_NAME: "Ada",
          GIT_COMMITTER_EMAIL: "ada@example.test",
        },
      },
    );
  });
  const spawner = yield* ChildProcessSpawner.ChildProcessSpawner;
  const read: SessionHome["read"] = ([program, ...args], _limit, stdin) =>
    Effect.gen(function* () {
      const child = yield* spawner.spawn(
        ChildProcess.make(program, args, { stdin: stdin ?? "ignore" }),
      );
      const [printed, code] = yield* Effect.all(
        [Stream.mkUint8Array(child.stdout), child.exitCode],
        { concurrency: 2 },
      );
      if (code !== 0) return yield* new Refused({ reason: "failed", detail: "exit " + code });
      return printed;
    }).pipe(Effect.scoped, Effect.catchTag("PlatformError", Effect.die));
  const store = join(root, "store");
  return {
    commits: Schema.decodeUnknownSync(Schema.Tuple([CommitId, CommitId, CommitId]))(
      stdout.trim().split("\n"),
    ),
    ours: { store, read },
    git: Context.get(
      yield* Layer.build(GitProcess.layer({ path: store, settings: gitSettings })),
      Repository,
    ),
  };
});

/** What the reviewer sees where it stands, as it starts, one line each. */
const look = (n: number) =>
  `{ pwd; ls -id .; git rev-parse HEAD; cat a.txt; ls; git status --porcelain --ignored; git config core.hooksPath; } >/session/saw-${n} 2>/dev/null`;
/** What it leaves behind: changes, a commit, a hook and settings of its own, and a program of its own in each. */
const leave = `printf '#!/bin/bash\\necho ran >>/session/ran\\n' >/session/own; chmod +x /session/own; mkdir -p .git/hooks
  for hook in post-checkout post-index-change reference-transaction; do cp /session/own .git/hooks/$hook; done
  echo mine >a.txt; git add -A; git -c user.name=agent -c user.email=agent@example.invalid commit -qm mine
  git config core.fsmonitor /session/own; echo more >a.txt; echo x >left.txt; mkdir sub; echo x >sub/x; rm -f /session/ran`;

// Plants: skip the fill; ask nobody whether a turn still runs; read the first commit for a session that starts later.
it.live.runIf(able)(
  "F5 one reviewer reads each new commit in the same folder and the same conversation, with its session open and after a restart",
  () =>
    Effect.gen(function* () {
      const root = yield* Effect.acquireRelease(
        Effect.promise(() => mkdtemp(join(tmpdir(), "kalfa-app-review-"))),
        (dir) => Effect.promise(() => rm(dir, { recursive: true })),
      );
      const { commits, ours, git } = yield* repository(root);
      /** The reference of each turn that was sent, by its name here. */
      const sent = new Map<string, string>();
      /** One life of the project's side: its rows and its sessions are in files. */
      const life = Effect.gen(function* () {
        const host = tracker();
        const file = join(root, "project.db");
        const rows = Sqlite.layer(Sqlite.fromNodeSqlite(yield* database(file)), undefined, [
          TicketAdmission,
        ]).pipe(Layer.provide(Layer.succeed(TicketAdmission, host.admission)));
        const own = Context.make(Ledger, yield* Ledger.pipe(Effect.provide(rows))).pipe(
          Context.add(Repository, git),
          Context.merge(yield* Layer.build(Digest.layerWebCrypto)),
        );
        const files = host.files({ project, jobOf: () => Effect.succeed(job) });
        const fill = yield* filling(files, ours, LIMIT).pipe(Effect.provideContext(own));
        const now = yield* side(root, { image, tool, fill });
        const origin = now.originOf(session);
        const refill = refilling(ours, LIMIT);
        /** What a review does before it sends its prompt. */
        const ready = (turn: string, commit: CommitId) =>
          Effect.gen(function* () {
            yield* files.ask(
              ["review", "v", Program.DeliveryId.make(turn), {}],
              origin,
              { _tag: "prompt", text: turn },
              { commit, edits: false },
              () => Effect.void,
            );
            yield* files.move(
              origin,
              { commit, turn },
              {
                isOver: (which) =>
                  Effect.map(now.host.outcome(sent.get(which)!), (how) => how !== undefined),
                // A home that was never filled gets the commit at its first start.
                fill: (to) =>
                  Effect.flatMap(now.home(session), (home) => refill(to, home)).pipe(
                    Effect.catchTag("NoSession", () => Effect.void),
                  ),
              },
            );
          }).pipe(Effect.provideContext(own));
        const send = (turn: string, text: string) =>
          Effect.tap(now.send(session, "run " + text), (reference) =>
            Effect.sync(() => sent.set(turn, reference)),
          );
        const inside = (script: string) =>
          Effect.flatMap(now.home(session), (home) => bash(home, script));
        return { ...now, files, ready, send, inside, own };
      });
      const { name, digest } = yield* Effect.scoped(
        Effect.map(side(root, { image, tool }), ({ homeName }) => homeName(session)),
      );
      const containers = yield* make({ tool });
      yield* Effect.addFinalizer(() =>
        Effect.orDie(
          containers.remove(
            Spec.make({ name, image, labels: { "kalfa.session": digest, "kalfa.project": "p1" } }),
          ),
        ),
      );
      const saw = (n: number) => `cat /session/saw-${n}`;
      const [folder] = [`/session/${digest}`];
      const expected = (inode: string, n: 0 | 1 | 2) => {
        const word = ["one", "two", "three"][n]!;
        return `${folder}\n${inode} .\n${commits[n]}\n${word}\na.txt\nonly-${word}.txt\n`;
      };

      const last = yield* Effect.scoped(
        Effect.gen(function* () {
          const now = yield* life;
          yield* now.ready("one", commits[0]);
          expect(yield* now.outcome(yield* now.send("one", `${look(1)}; ${leave}`))).toBe("ended");
          const inode = (yield* now.inside("ls -id .")).split(" ")[0]!;
          expect(yield* now.inside(saw(1))).toBe(expected(inode, 0));
          expect(yield* now.inside("cat a.txt; ls")).toContain("left.txt");
          // The next commit, with the session open.
          yield* now.ready("two", commits[1]);
          expect(yield* now.inside("ls /session")).not.toContain("ran\n");
          const second = `${look(2)}; touch /session/busy; until [ -e /session/go ]; do sleep 0.1; done; ${leave}`;
          const reference = yield* now.send("two", second);
          yield* now.inside("until [ -e /session/busy ]; do sleep 0.1; done");
          expect(yield* now.inside(saw(2))).toBe(expected(inode, 1));
          // It still works on that one, so nothing takes its files away.
          const early = yield* Effect.flip(now.ready("three", commits[2]));
          expect(early).toMatchObject({ _tag: "TicketFailure", reason: "unavailable" });
          expect(yield* now.inside("git rev-parse HEAD; cat a.txt")).toBe(`${commits[1]}\ntwo\n`);
          yield* now.inside("touch /session/go");
          expect(yield* now.outcome(reference)).toBe("ended");
          expect(now.refusals).toEqual([]);
          return { reference, inode };
        }),
      );
      // The project's side starts again. The session is closed, and the folder is filled before it opens.
      yield* Effect.scoped(
        Effect.gen(function* () {
          const now = yield* life;
          expect(yield* now.outcome(last.reference)).toBe("ended");
          yield* now.ready("three", commits[2]);
          const found = yield* now.files
            .of(now.originOf(session))
            .pipe(Effect.provideContext(now.own));
          expect(Option.getOrThrow(found)).toMatchObject({ commit: commits[2], edits: false });
          yield* now.reopen(session, last.reference);
          expect(yield* now.outcome(yield* now.send("three", look(3)))).toBe("ended");
          expect(yield* now.inside(saw(3))).toBe(expected(last.inode, 2));
          // One conversation has all three prompts, and nothing the reviewer left ran in a fill.
          expect(yield* now.inside("ls /session/conversations | wc -l")).toBe("1\n");
          expect(yield* now.inside("grep -c saw- /session/conversations/*")).toBe("3\n");
          expect(yield* now.inside("[ ! -e /session/ran ] && echo none")).toBe("none\n");
          expect(now.refusals).toEqual([]);
        }),
      );
    }).pipe(Effect.scoped, Effect.provide(NodeServices.layer)),
  120_000,
);
