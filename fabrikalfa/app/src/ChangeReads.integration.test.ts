// R7 and R8 of ticket 3838, whole: a job publishes and is stopped, a person or the queue changes what the host has, and the next job asks
// what its ticket has. The project is a real process that is killed while it waits, over real Git and the code host's own files.
import { existsSync, readFileSync, renameSync, writeFileSync } from "node:fs";

import { expect, it } from "@effect/vitest";
import { ChangeRequest, Check, Read, RepositoryPath } from "@kalfa/codehost";
import { RefRules } from "@kalfa/codehost/local";
import { CommitId } from "@kalfa/git/CommitId";
import * as Git from "@kalfa/git/process";
import * as Ref from "@kalfa/git/Ref";
import { Repository } from "@kalfa/git/Repository";
import { fromNodeSqlite } from "@kalfa/ledger/sqlite";
import { ChangeHosts } from "@kalfa/os";
import { Context, Effect, Layer, Option, Schema } from "effect";
import { ChildProcess } from "effect/process";

import { BRANCH, Listed, type Mode, Seen, type Work } from "./ChangeReads.process.test-support.ts";
import { become, queueAs } from "./ChangeReads.test-support.ts";
import { gitSettings } from "./Changes.test-support.ts";
import { database } from "./CI.test-support.ts";
import { deliveryHost } from "./Delivery.test-support.ts";
import { jobs, law, repository, scene, until } from "./LocalHosts.test-support.ts";
import { Place } from "./LocalHosts.ts";

/** What the first job does, what then happens to its change, and the one event the next job must tell. */
const cases: Record<
  string,
  {
    readonly work: typeof Work.Type;
    /** Commits a person puts on the branch with plain Git, before or after the job's own second push. */
    readonly hand?: readonly ["before" | "after", number];
    readonly later?: "queued" | "merged" | "closed";
    /** The project gets another repository name before the next job's answer. */
    readonly renamed?: true;
    /** The one event it tells, or `refused` for the end without one. */
    readonly tells: string;
  }
> = {
  "no change, after the host refused one": { work: "refused", tells: "absent" },
  "an open change": { work: "propose", tells: "open" },
  "a queued change": { work: "propose", later: "queued", tells: "queued" },
  "a merged change": { work: "propose", later: "merged", tells: "merged" },
  "a change closed without a merge": { work: "propose", later: "closed", tells: "closed" },
  "R7 an open change that a person moved before the job's next push": {
    work: "push",
    hand: ["before", 3],
    tells: "open",
  },
  "R7 an open change that a person moved after the job's next push": {
    work: "push",
    hand: ["after", 1],
    tells: "open",
  },
  "no answer it can give for a change under the repository's former name, so the script ends": {
    work: "propose",
    renamed: true,
    tells: "refused",
  },
};

/** One start of the project's own process, over the hosts of this scene. */
const starts = (
  s: Effect.Success<typeof scene>,
  mode: typeof Mode.Type,
  work: typeof Work.Type,
  at: Place["repository"] = repository,
) =>
  ChildProcess.make(
    process.execPath,
    [
      import.meta.dirname + "/ChangeReads.process.test-support.ts",
      mode,
      s.place.settings,
      Schema.encodeSync(Schema.fromJsonString(Place))(s.place),
      s.base,
      work,
      at,
    ],
    { stdin: "ignore", stdout: "inherit", stderr: "inherit" },
  );
/** What that process wrote in a file of this name, once it is there. It dies of what the process died of. */
const wroteIn = (root: string, name: string) =>
  until(
    name,
    Effect.suspend(() => {
      const error = sees(root + "/error");
      return error === undefined ? Effect.succeed(sees(root + "/" + name)) : Effect.die(error);
    }),
    (text) => text !== undefined,
    60,
  ).pipe(Effect.map(String));
const sees = (path: string) => (existsSync(path) ? readFileSync(path, "utf8") : undefined);
// It also holds W8 of the ticket: while the reader waits, the job list says why, and after the answer it does not.
// Plants: leave the wait words off the reader; count the publish rows of today's repository name alone; do not ask the saved question again after a restart; count only the present holder's requests; push without the parent check.
for (const [what, { work, hand, later, renamed, tells }] of Object.entries(cases))
  it.live(
    `R8 scenario: the next job finds ${what}, once, with the project killed while the code host was away`,
    () =>
      law(
        Effect.gen(function* () {
          const s = yield* scene;
          const root = s.place.settings;
          const file = (name: string) => root + "/" + name;
          yield* s.child("builds");
          const queue = yield* s.child("queue");
          const { host } = Context.get(yield* s.ready, ChangeHosts);
          // The queue is worked by hand here, so that an entry stays in it.
          yield* queue.kill();
          const git = Context.get(
            yield* Layer.build(Git.layer({ path: s.place.git, settings: gitSettings })),
            Repository,
          );
          const db = fromNodeSqlite(yield* database(s.place.changes));
          const name = renamed ? RepositoryPath.RepositoryPath.make("local/renamed") : repository;
          const local = yield* deliveryHost(git, db, undefined, [repository, name]);
          const project = (mode: typeof Mode.Type, at = repository) => starts(s, mode, work, at);
          const wrote = (name: string) => wroteIn(root, name);
          /** Puts commits on the branch as a person at another computer does. */
          const byHand = (count: number) => {
            s.git("fetch", "--quiet", "origin", BRANCH);
            s.git("switch", "--quiet", "--detach", "FETCH_HEAD");
            const as = ["-c", "user.name=t", "-c", "user.email=t@t.invalid"];
            for (let n = 0; n < count; n++)
              s.git(...as, "commit", "--quiet", "--allow-empty", "-m", "by hand " + n);
            s.git("push", "--quiet", "origin", "HEAD:refs/heads/" + BRANCH);
            return s.git("rev-parse", "HEAD");
          };
          const changes = Effect.map(
            host.get(
              Read.Read.changeRequests(
                repository,
                new ChangeRequest.Filter({
                  source: new ChangeRequest.SourceBranch({
                    repository: Option.some(repository),
                    name: Ref.BranchName.make(BRANCH),
                  }),
                }),
              ),
            ),
            (all) => all.map(({ id }) => id),
          );

          const asking = yield* project("ask");
          const proposed = JSON.parse(yield* wrote("proposed"));
          // It is the repository that says no, before any write, and not the check of who may name the edit.
          expect(proposed).toMatchObject(
            work === "refused" ? { _tag: "refused", why: "gone" } : { _tag: "pushed" },
          );
          let { commit } = proposed;
          if (hand?.[0] === "before") commit = byHand(hand[1]);
          writeFileSync(file("push"), "");
          if (work === "push") {
            const answer = JSON.parse(yield* wrote("pushed"));
            if (hand?.[0] === "before") {
              // The writer's push was refused, and what the person put there still stands.
              expect(answer).toMatchObject({ _tag: "moved", found: commit });
              expect(s.bare("rev-parse", BRANCH)).toBe(commit);
            } else {
              expect(answer).toMatchObject({ _tag: "pushed" });
              commit = byHand(hand![1]);
            }
          }
          yield* wrote("stopped");
          const [change, ...others] = yield* changes;
          expect(others).toEqual([]);
          expect(change === undefined).toBe(work === "refused");
          if (change && later) {
            const c1 = CommitId.make(commit);
            for (const name of [...jobs, "ci"])
              yield* Check.postCheck(repository, c1, {
                name: Check.CheckName.make(name),
                state: "Passed",
              }).pipe(Effect.provideContext(local.local));
            if (later === "closed") yield* become(db, change, { _tag: "Closed" });
            else yield* queueAs(local.local, "queue", change, c1);
            if (later === "merged") expect(yield* local.merge).not.toBeUndefined();
          }
          // While the repository is away the code host cannot tell, so the next job can only wait.
          renameSync(s.place.git, s.place.git + ".away");
          writeFileSync(file("go"), "");
          const waiting = Schema.decodeUnknownSync(Listed)(yield* wrote("waiting"));
          expect(waiting).toMatchObject({
            next: "wait",
            waits: ["the code host to answer in full"],
          });
          yield* asking.kill({ killSignal: "SIGKILL" });
          renameSync(s.place.git + ".away", s.place.git);

          // The queue process gives the new name its merge rule, and it is stopped here.
          if (renamed) {
            const rules = Context.get(local.local, RefRules);
            const main = Ref.BranchName.make("main");
            yield* rules.set(name, main, Option.getOrThrow(yield* rules.read(repository, main)));
          }
          yield* project("back", name);
          const { ends, listed } = Schema.decodeUnknownSync(Seen)(yield* wrote("seen"));
          expect(ends).toHaveLength(1);
          expect(ends).toMatchObject([
            tells === "refused"
              ? { _tag: "ended", reason: { _tag: "defect", class: "Refused" } }
              : {
                  _tag: "ending",
                  name: tells,
                  data:
                    tells === "absent"
                      ? { brief: { ticket: 1, title: "Tea" } }
                      : tells === "closed"
                        ? { why: "The change request was closed without a merge." }
                        : { commit },
                },
          ]);
          expect(listed).toMatchObject({ state: "ended", waits: [] });
          if (work !== "refused") expect(s.bare("rev-parse", BRANCH)).toBe(commit);
          expect(yield* changes).toEqual(change ? [change] : []);
        }),
      ),
    180_000,
  );

// In every case above the job that published is over, and with it its writer. A message to a process that is gone is over whatever it was, so
// no case above can see what a living writer was sent.
// Plant: count the start message of the writer as a request.
it.live(
  "R8 scenario: a job whose script started its writer, and whose push is over, finds its own open change while that writer lives",
  () =>
    law(
      Effect.gen(function* () {
        const s = yield* scene;
        yield* s.child("builds");
        yield* s.child("queue");
        yield* s.ready;
        yield* starts(s, "ask", "own");
        const { commit, ...proposed } = JSON.parse(yield* wroteIn(s.place.settings, "proposed"));
        expect(proposed).toMatchObject({ _tag: "pushed" });
        expect(JSON.parse(yield* wroteIn(s.place.settings, "told"))).toMatchObject([
          { _tag: "ending", name: "open", data: { commit } },
        ]);
      }),
    ),
  180_000,
);
