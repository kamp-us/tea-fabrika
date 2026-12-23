// What memory cannot show: a plan made over real files that are closed and opened again, and the files of a real Git commit.
import { execFileSync } from "node:child_process";
import { mkdirSync, symlinkSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { dirname, join } from "node:path";
import { DatabaseSync } from "node:sqlite";

import { NodeServices } from "@effect/platform-node";
import { beforeAll, expect, inject, it } from "@effect/vitest";
import { CommitId } from "@kalfa/git/CommitId";
import * as Git from "@kalfa/git/process";
import { Repository } from "@kalfa/git/Repository";
import { Ledger } from "@kalfa/ledger";
import * as Sqlite from "@kalfa/ledger/sqlite";
import { Context, Effect, FileSystem, Layer } from "effect";
import { Digest } from "effect/crypto";

import { gitSettings } from "./Changes.test-support.ts";
import {
  contents,
  ended,
  planText,
  play,
  question,
  questionText,
  scene,
  sourceOf,
} from "./Planning.test-support.ts";
import { texts, versionOf } from "./RoleBriefs.test-support.ts";
import { TicketAdmission, tracker } from "./Tracker.ts";

// Node loads the reviewed pack itself, so the host that runs it is loaded the same way.
const load = createRequire(import.meta.url);
const { loadPack }: typeof import("@kalfa/os/build") = load("@kalfa/os/build");
const { scene: hosted }: typeof import("./PlanningHost.test-support.ts") = load(
  "./PlanningHost.test-support.ts",
);
const folder = Effect.flatMap(FileSystem.FileSystem, (fs) => fs.makeTempDirectoryScoped());
const opened = (file: string) =>
  Effect.acquireRelease(
    Effect.sync(() => new DatabaseSync(file)),
    (db) => Effect.sync(() => db.close()),
  );
/** The project's file with its guard, and the agent's private book in a file of its own. */
const files = (at: string) =>
  Effect.gen(function* () {
    const host = tracker();
    const guarded = Sqlite.layer(
      Sqlite.fromNodeSqlite(yield* opened(join(at, "project.db"))),
      undefined,
      [TicketAdmission],
    ).pipe(Layer.provide(Layer.succeed(TicketAdmission, host.admission)));
    const ledger = yield* Ledger.pipe(Effect.provide(guarded));
    const own = Sqlite.layer(Sqlite.fromNodeSqlite(yield* opened(join(at, "agent.db"))));
    return { store: { ledger, host }, book: yield* Ledger.pipe(Effect.provide(own)) };
  });

// Plant: keep the rows of `plans/` in memory.
it.effect(
  "C7 files that are closed after part two was saved still give the same plan and one turn",
  () =>
    Effect.gen(function* () {
      const place = yield* scene({ open: files(yield* folder) });
      const { at, job, brief } = yield* place.begin("part again");
      at.planner.state.says = ended(planText());
      const letter = yield* at.prepare(job, brief);
      yield* at.until(at.isDown);
      expect(at.isDown()).toBe(true);
      const [planned] = yield* at.rows("planned");
      yield* at.crash;
      // Closed for good: the first life can read nothing more.
      expect(
        yield* Effect.isFailure(at.ledger.transaction((tx) => tx.head("tracker/sample"))),
      ).toBe(true);
      const next = yield* place.life();
      yield* next.prepare(job, brief, letter);
      expect(yield* next.finish(letter)).toMatchObject({ _tag: "ready" });
      expect(yield* next.counts).toEqual({ turns: 1, messages: 1, ran: 1, parts: 2, plans: 1 });
      expect(yield* next.rows("planned")).toEqual([planned]);
      const { plan } = yield* next.tickets.brief(1);
      expect(plan?.parts.map(({ text }) => text).join("")).toBe(planText());
    }).pipe(play, Effect.provide(NodeServices.layer)),
);

// Plants: hash the bytes without Git's header; read the files at the branch's newest commit.
it.effect("C8 the ids of a plan's files are the ones real Git gives them", () =>
  Effect.gen(function* () {
    const at = yield* folder;
    const git = (...args: string[]) =>
      execFileSync("git", ["-C", at, ...args], {
        encoding: "utf8",
        env: {
          ...process.env,
          GIT_CONFIG_GLOBAL: "/dev/null",
          GIT_CONFIG_SYSTEM: "/dev/null",
          GIT_AUTHOR_NAME: "seed",
          GIT_AUTHOR_EMAIL: "seed@local.invalid",
          GIT_COMMITTER_NAME: "seed",
          GIT_COMMITTER_EMAIL: "seed@local.invalid",
        },
      }).trim();
    git("init", "--quiet", "--initial-branch=work");
    const paths = [
      { path: "area/a.ts", holds: "file" },
      { path: "area/empty.ts", holds: "empty" },
      { path: "area/folder", holds: "folder" },
      { path: "area/link", holds: "link" },
    ] as const;
    const commit = (words: string) => {
      for (const [path, { mode, content }] of contents(paths, words)) {
        const file = join(at, path);
        mkdirSync(dirname(file), { recursive: true });
        if (mode === "100644") writeFileSync(file, content);
        else if (words === "one") symlinkSync("elsewhere", file);
      }
      git("add", "--all");
      git("commit", "--quiet", "--message", words);
      return CommitId.make(git("rev-parse", "HEAD"));
    };
    const commits = [commit("one"), commit("two")] as const;
    const context = yield* Layer.build(
      Git.layer({ path: join(at, ".git"), settings: gitSettings }),
    );
    const source = sourceOf(Context.get(context, Repository), commits);
    const place = yield* scene({ source, part: 1000 });
    const { at: life, job, brief } = yield* place.begin();
    const list = [...paths.map(({ path }) => "- " + path), "- new: area/new.ts"].join("\n");
    life.planner.state.says = ended(planText("Add the link.", list));
    place.law.after.set("pinned", place.move(commits[1]));
    const letter = yield* life.prepare(job, brief);
    // Git is a real process here, so a look may need more time than in memory.
    yield* life.until(() => life.outcome(letter) !== undefined, 1500);
    expect(life.outcome(letter)).toMatchObject({ _tag: "ready" });
    const id = (path: string) => git("ls-tree", "--format=%(objectname)", commits[0], path);
    expect(yield* life.rows("planned")).toMatchObject([
      {
        files: {
          _tag: "known",
          files: [
            { path: "area/a.ts", held: { _tag: "file", id: id("area/a.ts") } },
            { path: "area/empty.ts", held: { _tag: "file", id: id("area/empty.ts") } },
            { path: "area/folder", held: { _tag: "other", holds: "folder" } },
            { path: "area/link", held: { _tag: "other", holds: "link" } },
            { path: "area/new.ts", held: { _tag: "nothing" } },
          ],
        },
      },
    ]);
  }).pipe(play, Effect.provide(NodeServices.layer)),
);

let pack: Effect.Success<ReturnType<typeof loadPack>>;
beforeAll(async () => {
  pack = await Effect.runPromise(
    loadPack(inject("pack")).pipe(Effect.provide(Digest.layerWebCrypto)),
  );
});
// Plants: name the step's own process as the job; send the prompt as the agent's owner; read the message from the program's input.
it.effect(
  "C7 a typed plan pays one turn on a real project, asks its question, and shows the plan of the answer",
  () =>
    Effect.gen(function* () {
      const f = yield* hosted(join(yield* folder, "project.db"), pack, questionText);
      expect(yield* f.type("from /packs/fabrika use plan", "import")).toMatchObject({
        _tag: "local",
      });
      expect(yield* f.type("plan --ticket 1 --by @scribe as p1", "start")).toMatchObject({
        _tag: "accepted",
      });
      const [asks] = yield* f.published("asks");
      expect(asks).toMatchObject(question);
      const [session] = [...f.issued.values()].map(([origin, prompt]) => ({ origin, prompt }));
      expect(f.issued.size).toBe(1);
      const turns = yield* f.rows("os/turns");
      expect(session).toMatchObject({
        origin: { work: { starter: f.caller.actsFor, room: "public", role: "planner" } },
        prompt: { _tag: "prompt" },
      });
      // The turn is counted for the job that the person started, and the session is named after it too.
      const { job, about } = turns[0]!.body as { job: string; about: string };
      // A8 on a real project: the saved turn names the planner's brief of this build.
      expect(JSON.parse(about)).toMatchObject({ ticket: 1, roleBrief: versionOf(texts.planner) });
      expect(session!.origin.work.job).toBe(job + "/1");
      // The person first reads what the answer does. The planner was paid once already, so this pays nobody.
      const line = "@p1 answer --choice support";
      const shown = yield* f.asks(line);
      expect(shown.details.slice(3)).toEqual([
        "worker may publish the plan with this choice.",
        "After planner needs_plan: up to 0 more tries without asking.",
      ]);
      expect(yield* f.type(line, "pick", shown.id)).toMatchObject({ _tag: "accepted" });
      const [ready] = yield* f.published("ready", 3);
      expect(f.issued.size).toBe(1);
      const plans = yield* f.rows("plans/trial");
      const text = plans
        .filter(({ type }) => type === "part")
        .map(({ body }) => (body as { text: string }).text)
        .join("");
      expect(text).toContain("Build the support page.");
      expect(ready).toMatchObject({ plan: { ticket: 1 } });
      expect(
        (ready as { plan: { parts: { text: string }[] } }).plan.parts
          .map(({ text }) => text)
          .join(""),
      ).toBe(text);
      expect(plans.map(({ type }) => type).slice(0, 3)).toEqual(["asked", "answered", "chosen"]);
      const recorded = (yield* f.rows("tracker/trial")).filter(({ type }) => type === "recordPlan");
      expect(recorded).toMatchObject([
        { body: { senders: [{ _tag: "human", id: f.caller.actsFor }] } },
      ]);
    }).pipe(Effect.scoped, Effect.provide(Layer.merge(NodeServices.layer, Digest.layerWebCrypto))),
);
