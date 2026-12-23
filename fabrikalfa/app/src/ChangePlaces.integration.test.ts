// N1 and N2 of ticket 3833, on a real project file: a job's own change writer that is told nothing of where to publish. The runner, the script,
// the ticket record, the reservations, the publishes and the reader are the real ones, over a local code host on real Git. Only the accepted
// edits are a stand-in.
import { createRequire } from "node:module";

import { beforeAll, expect, inject, it } from "@effect/vitest";
import type { CommitId } from "@kalfa/git/CommitId";
import { InboxLedger } from "@kalfa/program/ledger";
import { Effect, Schema } from "effect";
import { Digest } from "effect/crypto";

import { first } from "./ChangeReads.process.test-support.ts";
import type * as CI from "./CI.test-support.ts";
import { repository } from "./LocalHosts.test-support.ts";
import type * as PrepareChange from "./PrepareChange.test-support.ts";
import type * as ScriptStage from "./ScriptStage.test-support.ts";

// Keep Node's versioned module and the host in a single ESM graph, outside Vitest's module cache.
const load = createRequire(import.meta.url);
const { loadPack }: typeof import("@kalfa/os/build") = load("@kalfa/os/build");
const { project, read: rowsOf }: typeof CI = load("./CI.test-support.ts");
const { world }: typeof PrepareChange = load("./PrepareChange.test-support.ts");
const { passes, run, until }: typeof ScriptStage = load("./ScriptStage.test-support.ts");

type Pack = Effect.Success<ReturnType<typeof loadPack>>;
/** The pack with a job that starts its writer with these words. */
const packed = (started: string) => {
  const compiled = inject("pack");
  const bytes = new TextEncoder().encode(first(started));
  return Effect.runPromise(
    loadPack({ ...compiled, files: [...compiled.files, { path: "first.fab", bytes }] }).pipe(
      Effect.provide(Digest.layerWebCrypto),
    ),
  );
};
let bare: Pack;
beforeAll(async () => {
  bare = await packed("");
});

const WRITER = "/packs/fabrika/changerequest";
type World = Effect.Success<ReturnType<typeof world>>;
type Life = Effect.Success<World["open"]>;
type Begun = Effect.Success<ReturnType<World["begins"]>>;
/** The name by hand: the ticket, and the first eight characters of the writer's id. */
const nameOf = ({ writer }: Begun) => "fabrikalfa/1-" + writer.id.slice(0, 8);
/** Who commits by hand. */
const PERSON = ["-c", "user.name=person", "-c", "user.email=person@example.com"];
const isPropose = Schema.is(
  Schema.Struct({ message: Schema.Struct({ _tag: Schema.Literal("propose") }) }),
);
const branchesOf = (f: World) =>
  f
    .bare("for-each-ref", "--format=%(refname:short)", "refs/heads")
    .split("\n")
    .filter((name) => name !== "main");
/** The n-th thing this job's writer said. */
const told = (life: Life, { writer }: Begun, n = 1) =>
  until(
    "word " + n + " of the writer",
    Effect.map(life.said(WRITER, writer), (all) => {
      const event = all.filter(({ _tag }) => _tag === "event")[n - 1];
      return event && "data" in event
        ? { name: event.name, data: event.data as Schema.JsonObject }
        : undefined;
    }),
  );
/** Asks for a change with one accepted edit, or with none. */
const proposes = Effect.fnUntraced(function* (
  f: World,
  life: Life,
  begun: Begun,
  { turn = "1", base = f.base, text = "1" } = {},
) {
  const { job } = begun;
  const data = { base, ...(yield* f.built(job.id, turn, base, text)) };
  yield* life.send(job, "ask-" + job.id + "-" + turn, { _tag: "propose", data });
});

// Plants (N1): leave out the writer's id; make the name anew over a claim; take the repository or the target from nowhere.
it.effect(
  "N1 scenario: two jobs of one ticket, one after the other, each publish on a branch with their own writer's name, also when the project stops in the middle of it, and a later push stays there",
  () =>
    run(
      Effect.gen(function* () {
        const f = yield* world(bare, undefined, "");
        const names: string[] = [];
        for (const called of ["first_job", "second_job"]) {
          const begun = yield* Effect.scoped(
            Effect.gen(function* () {
              const life = yield* f.open;
              if (called === "first_job") yield* f.file(life);
              const begun = yield* f.begins(life, called);
              yield* f.gates.push.close;
              yield* proposes(f, life, begun);
              yield* until(
                "the saved request",
                Effect.map(f.outcomes(life), (rows) =>
                  rows.find((row) => row["_tag"] === "asked" && row["id"] === begun.writer.id),
                ),
              );
              return begun;
            }),
          );
          const name = nameOf(begun);
          names.push(name);
          yield* f.gates.push.open;
          yield* Effect.scoped(
            Effect.gen(function* () {
              const life = yield* f.open;
              const pushed = yield* told(life, begun);
              const head = f.bare("rev-parse", name) as CommitId;
              expect(pushed).toMatchObject({ name: "pushed", data: { repository, commit: head } });
              const more = yield* f.built(begun.job.id, "2", head, "2");
              yield* life.send(begun.job, called + "-push", {
                _tag: "push",
                data: { ...more, parent: head },
              });
              const again = yield* told(life, begun, 2);
              expect(again).toMatchObject({
                name: "pushed",
                data: { repository, change: pushed.data["change"], patchSet: 2 },
              });
              expect(again.data["commit"]).toBe(f.bare("rev-parse", name));
              const rows = (yield* f.outcomes(life)).filter((row) => row["id"] === begun.writer.id);
              expect(new Set(rows.map((row) => row["branch"]))).toEqual(new Set([name]));
              const asked = rows.filter((row) => row["_tag"] === "asked");
              expect(asked.map((row) => row["target"])).toEqual(["main", "main"]);
              yield* f.stops(life, begun.job, called);
            }),
          );
          expect(branchesOf(f).toSorted()).toEqual(names.toSorted());
        }
        expect(new Set(names).size).toBe(2);
      }),
    ),
);

// Plants (N1): name the branch without a ticket; ask only whose word the job is.
it.effect(
  "N1 scenario: with no branch given, a job that holds no ticket is refused before any write, also when it names a branch's own commit to take it over, and it may ask again once it holds one",
  () =>
    run(
      Effect.gen(function* () {
        const f = yield* world(bare, undefined, "");
        const life = yield* f.open;
        yield* f.file(life);
        // A person's branch, which a writer that is told its name could take over.
        f.bare("branch", "fabrikalfa/help", f.base);
        const begun = yield* f.begins(life, "first_job", false);
        const refused = { name: "refused", data: { why: "ticket", head: null } };
        yield* proposes(f, life, begun);
        expect(yield* told(life, begun)).toMatchObject(refused);
        yield* proposes(f, life, begun, { turn: "2", text: "" });
        expect(yield* told(life, begun, 2)).toMatchObject(refused);
        yield* passes(25);
        expect(yield* f.outcomes(life)).toEqual([]);
        expect(branchesOf(f)).toEqual(["fabrikalfa/help"]);

        yield* begun.take;
        // It holds a ticket now, but nobody's branch has the name of this writer, so there is nothing to open a change on.
        yield* proposes(f, life, begun, { turn: "3", text: "" });
        expect(yield* told(life, begun, 3)).toMatchObject({
          name: "refused",
          data: { why: "empty" },
        });
        yield* proposes(f, life, begun, { turn: "4" });
        expect(yield* told(life, begun, 4)).toMatchObject({ name: "pushed" });
        expect(branchesOf(f).toSorted()).toEqual([nameOf(begun), "fabrikalfa/help"].toSorted());
      }),
    ),
);

// Plant (N1): ask only whether the writer was told both names.
it.effect(
  "N1 scenario: a writer that was told the project's own target as its branch, and no target, hears that a change cannot go from a branch to itself",
  () =>
    run(
      Effect.gen(function* () {
        const f = yield* world(
          yield* Effect.promise(() => packed("--branch main ")),
          undefined,
          "",
        );
        const life = yield* f.open;
        yield* f.file(life);
        const begun = yield* f.begins(life);
        yield* proposes(f, life, begun);
        expect(yield* told(life, begun)).toMatchObject({
          name: "refused",
          data: { why: "target", head: null },
        });
        yield* passes(25);
        expect(yield* f.outcomes(life)).toEqual([]);
        expect(f.bare("rev-parse", "main")).toBe(f.base);
      }),
    ),
);

// Two ids that begin alike are one in four billion for two writers, so here another writer is told that name by hand.
it.effect(
  "N1 scenario: a name that another writer has already is never shared: the second one is refused, and nothing of its own reaches the branch",
  () =>
    run(
      Effect.gen(function* () {
        const f = yield* world(bare, undefined, "");
        const life = yield* f.open;
        yield* f.file(life);
        const begun = yield* f.begins(life);
        const name = nameOf(begun);
        const other = yield* life.start(
          WRITER,
          `changerequest --branch ${name} as other_writer`,
          "other",
        );
        const theirs = yield* f.built("another job", "1", f.base, "theirs");
        yield* life.send(other, "theirs", { _tag: "propose", data: { base: f.base, ...theirs } });
        // It was told a branch and no more, so the app fills in the rest and asks for no ticket.
        expect(yield* told(life, { ...begun, writer: other })).toMatchObject({
          name: "pushed",
          data: { repository },
        });
        const head = f.bare("rev-parse", name);
        yield* proposes(f, life, begun);
        expect(yield* told(life, begun)).toMatchObject({
          name: "refused",
          data: { why: "denied", head: null },
        });
        yield* passes(25);
        expect(f.bare("rev-parse", name)).toBe(head);
        expect(branchesOf(f)).toEqual([name]);
      }),
    ),
);

// Plants (N1): take the target of the project's file over the saved one; ask the publish again when the request has its saved end.
it.effect.each(["asked", "answered"] as const)(
  "N1 scenario: a request that was %s before the project got another target ends as it was saved, and the next one goes to the new target",
  (saved) =>
    run(
      Effect.gen(function* () {
        const f = yield* world(bare, undefined, "");
        const gate = f.gates[saved === "asked" ? "push" : "look"];
        const { begun, request } = yield* Effect.scoped(
          Effect.gen(function* () {
            const life = yield* f.open;
            yield* f.file(life);
            const begun = yield* f.begins(life);
            yield* gate.close;
            yield* proposes(f, life, begun);
            const { name } = begun.writer;
            const request = yield* until(
              "the request",
              Effect.map(
                saved === "asked"
                  ? rowsOf(life.ledger, "os/branch-outcomes")
                  : rowsOf(life.ledger, InboxLedger.streamOf(name)),
                (rows) =>
                  saved === "asked"
                    ? rows.find(({ type }) => type === "asked")?.id
                    : rows.find(({ body }) => isPropose(body))?.id,
              ),
            );
            return { begun, request };
          }),
        );
        const { name, id } = begun.writer;
        // The end of a request that never got as far as `asked`. Its content names the target, so under another one it reads as another request.
        if (saved === "answered")
          yield* f.saves("answered", {
            _tag: "answered",
            project,
            repository,
            branch: nameOf(begun),
            name,
            id,
            request,
            content: "content",
            answer: { _tag: "refused", why: "denied", head: null },
            cause: null,
          });
        f.bare("branch", "next", f.base);
        f.aims("next");
        yield* gate.open;
        const life = yield* f.open;
        const ended = yield* told(life, begun);
        expect(ended).toMatchObject(
          saved === "asked" ? { name: "pushed" } : { name: "refused", data: { why: "denied" } },
        );
        const targets = Effect.map(f.outcomes(life), (rows) =>
          rows.filter((row) => row["_tag"] === "asked").map((row) => row["target"]),
        );
        expect(yield* targets).toEqual(saved === "asked" ? ["main"] : []);
        if (saved === "asked") return;
        yield* proposes(f, life, begun, { turn: "2" });
        expect(yield* told(life, begun, 2)).toMatchObject({ name: "pushed" });
        expect(yield* targets).toEqual(["next"]);
      }),
    ),
);

// Plants (N1): let the watch read the repository and the branch from what the writer was started with.
it.effect(
  "N1 scenario: a push that nobody here asked for is told by a writer that was told nothing, under the repository of the app, also after a restart",
  () =>
    run(
      Effect.gen(function* () {
        const f = yield* world(bare, undefined, "");
        const byHand = (begun: Begun, text: string) => {
          const name = nameOf(begun);
          const commit = f.bare(...PERSON, "commit-tree", name + "^{tree}", "-p", name, "-m", text);
          f.bare("update-ref", "refs/heads/" + name, commit);
          return { name: "pushed", data: { repository, asker: null, commit } };
        };
        const begun = yield* Effect.scoped(
          Effect.gen(function* () {
            const life = yield* f.open;
            yield* f.file(life);
            const begun = yield* f.begins(life);
            yield* proposes(f, life, begun);
            expect(yield* told(life, begun)).toMatchObject({ name: "pushed" });
            const first = byHand(begun, "first");
            expect(yield* told(life, begun, 2)).toMatchObject(first);
            return begun;
          }),
        );
        const second = byHand(begun, "second");
        const life = yield* f.open;
        expect(yield* told(life, begun, 3)).toMatchObject(second);
      }),
    ),
);

// N2. Plant: need both words in what a writer was started with.
it.effect.each(["pushed", "under way"] as const)(
  "N2 scenario: the next job of the ticket finds the change of a stopped job whose writer was told nothing: %s",
  (left) =>
    run(
      Effect.gen(function* () {
        const f = yield* world(bare, undefined, "");
        const life = yield* f.open;
        yield* f.file(life);
        if (left === "under way") yield* f.gates.opened.close;
        yield* f.works(life, "open", left === "pushed" ? undefined : "settled");
        const job = yield* f.start(life);
        if (left === "under way") {
          const why = yield* until(
            "the wait",
            Effect.map(f.waits(life, job), (all) => all[0]),
          );
          expect(why).toMatchObject([{ _tag: "publishing" }]);
          yield* f.gates.opened.open;
        }
        const ended = yield* life.ends(job);
        expect(ended).toMatchObject([
          { _tag: "ending", name: "open", data: { commit: yield* f.commit } },
        ]);
        expect(yield* f.turns(life)).toEqual([]);
        expect(branchesOf(f)).toHaveLength(1);
      }),
    ),
);
