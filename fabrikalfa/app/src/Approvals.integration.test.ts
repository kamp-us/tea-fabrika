// The whole runs of `approve` (ticket 4193): a real project over the real local hosts, with a real room and a person's own laptop joined to it.
// The build host and the queue process run beside it. Node starts the project itself only where a law kills it.
import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname } from "node:path";
import { DatabaseSync } from "node:sqlite";

import { expect, it } from "@effect/vitest";
import { Build, BuildHost } from "@kalfa/ci";
import { ChangeRequest, Read, Write } from "@kalfa/codehost";
import * as approve from "@kalfa/fabrika/approve";
import { CommitId } from "@kalfa/git/CommitId";
import * as Ref from "@kalfa/git/Ref";
import { ChangeHosts } from "@kalfa/os";
import { Program } from "@kalfa/program";
import { runsFor } from "@kalfa/quality/vitest";
import { Arbitrary, Context, Deferred, Effect, Schema } from "effect";
import { Digest } from "effect/crypto";
import { ChildProcess } from "effect/process";

import { member, openProject } from "./Approvals.process.test-support.ts";
import { FILE, jobs, law, main, repository, scene, until } from "./LocalHosts.test-support.ts";
import { openHosts, Place } from "./LocalHosts.ts";

/** A project's hosts with nothing in them yet, and a person's clone that opens changes and types nothing. */
const setup = Effect.fnUntraced(function* (as: "ada" | "bea" | null = "ada") {
  const s = yield* scene;
  const file = as ? FILE.replace("human:" + as, "human:" + member) : FILE;
  s.write(file + '[delivery]\nci = ["ops/**"]\n');
  yield* s.child("builds");
  yield* s.child("queue");
  const hosts = yield* s.ready;
  const { host, opener } = Context.get(hosts, ChangeHosts);
  /** One commit of these files on the branch, which starts at `main` as the clone has it. */
  const commit = (branch: string, files: Readonly<Record<string, string>>) => {
    const isNew = s.git("branch", "--list", branch) === "";
    s.git("switch", "--quiet", ...(isNew ? ["-c", branch, "main"] : [branch]));
    for (const [path, text] of Object.entries(files)) {
      mkdirSync(dirname(`${s.root}/work/${path}`), { recursive: true });
      writeFileSync(`${s.root}/work/${path}`, text);
    }
    s.git("add", ".");
    const by = ["-c", "user.name=t", "-c", "user.email=t@t.invalid"];
    s.git(...by, "commit", "--quiet", "-m", "PRIVATE-WORDS");
    s.git("push", "--quiet", "origin", branch);
    return CommitId.make(s.git("rev-parse", "HEAD"));
  };
  const open = Effect.fnUntraced(function* (branch: string) {
    const ask = new ChangeRequest.OpenAsk({
      source: { repository, name: Ref.BranchName.make(branch) },
      target: main,
      title: "PRIVATE-TITLE",
      description: "",
      draft: false,
    });
    return (yield* (yield* opener(repository)).write(Write.Write.open(repository, ask))).id;
  });
  /** Builds a commit and waits for its checks, which the queue process copies to the code host. */
  const built = Effect.fnUntraced(function* (at: CommitId) {
    const builds = Context.get(hosts, BuildHost.BuildHost);
    yield* builds.start(Build.buildFor(Build.RequestId.make(at)), at, jobs);
    yield* until(
      "the checks",
      host.get(Read.Read.checks(repository, at)),
      ({ checks }) => checks.length === 2 && checks.every(({ state }) => state === "Passed"),
    );
  });
  /** Every row of every table in the host's file, through a connection that can only read. */
  const rows = () => {
    // The queue process may be writing. Like every other reader of this file, this one waits for its lock.
    const file = new DatabaseSync(s.place.changes, { readOnly: true, timeout: 5_000 });
    const tables = file.prepare("SELECT name FROM sqlite_master WHERE type = 'table'").all();
    const all = tables.map(({ name }) => [
      String(name),
      file.prepare(`SELECT * FROM "${String(name)}"`).all(),
    ]);
    file.close();
    return Object.fromEntries(all) as Record<string, readonly unknown[]>;
  };
  const reviews = () => rows()["reviews"]!;
  return { ...s, commit, open, built, rows, reviews };
});
type App = Effect.Success<ReturnType<typeof openProject>>;
/** The rows that start with this, once the room shows them. */
const shows = (app: App, text: string, count = 1) =>
  until(
    text,
    Effect.map(app.rows, (rows) => rows.filter((row) => row.text.startsWith(text))),
    (rows) => rows.length >= count,
    30,
  );
const accepted = { _tag: "accepted" };
const unlisted = "failed to approve: this project lists no code host account for you";
const untyped = "failed to approve: a person must type this line in a room, from their own laptop";

// Plants: skip the parent check in `typedBy`, or take the person from `ownerOf`; give the program an input `yes`; show a title in a row.
it.live(
  "A1, A2, A5 whole: in a real room only the line from the joined laptop adds a review: no look, no script, no key of the project and no later line",
  () =>
    law(
      Effect.gen(function* () {
        const s = yield* setup();
        const commit = s.commit("work/tea", { "tea.md": "tea\n", "ops/deploy.sh": "true\n" });
        yield* s.open("work/tea");
        yield* s.built(commit);
        const gate = yield* Deferred.make<void>();
        const app = yield* openProject(s.root, s.place, {
          around: (asked) => Effect.andThen(Deferred.await(gate), asked),
        });
        const type = yield* app.laptop;
        const short = commit.slice(0, 7);

        // The job is alive here, so each line is refused for what it is and not because there is nobody to send it to.
        expect(yield* type("approve", `approve --commit ${short} as mine`)).toMatchObject(accepted);
        for (const line of [
          "@mine yes",
          "@mine wake",
          "@mine @wake",
          "@mine --yes",
          "@mine: looked -> @mine.yes",
          "@mine: looked -> @mine.wake",
          "@mine: looked -> @mine.@wake",
        ])
          expect(yield* type("approve", line), line).toMatchObject({ _tag: "refused" });
        yield* Deferred.succeed(gate, undefined);
        yield* shows(app, "then type: ");
        expect(s.reviews()).toEqual([]);

        const line = `approve --commit ${commit} --yes`;
        expect(yield* type("wrap", `wrap --commit ${commit}`)).toMatchObject(accepted);
        yield* shows(app, untyped);
        expect(yield* app.here("approve", line)).toMatchObject(accepted);
        yield* shows(app, untyped, 2);
        expect(s.reviews()).toEqual([]);

        // The line the look printed, as it stands.
        const [next] = yield* shows(app, "then type: ");
        expect(next!.text).toBe("then type: " + line);
        expect(yield* type("approve", next!.text.replace("then type: ", ""))).toMatchObject(
          accepted,
        );
        yield* shows(app, "approved ");
        const [review, ...more] = s.reviews();
        expect(more).toEqual([]);
        expect(JSON.stringify(review)).toContain(commit);
        const base = s.base;
        const said = (yield* app.rows)
          .map(({ text }) => text)
          .filter((text) => !/^(inner: )?(running|ended \(normal\))$/u.test(text));
        expect(said).toEqual([
          `not approved yet · ${short}, patch set 1 of change 1, into main · 2 files, 1 is CI · checks: 2 passed`,
          `read it: git diff ${base} ${commit}`,
          `then type: ${line}`,
          untyped,
          untyped,
          `approved ${short}, patch set 1 of change 1, as ada`,
        ]);
        expect(JSON.stringify(yield* app.rows)).not.toContain("PRIVATE");
      }).pipe(Effect.provide(Digest.layerWebCrypto)),
    ),
  120_000,
);

// Plant: ignore what `bind` refuses.
it.live(
  "A1 whole: a listed person whose room is closed to them before the host answers their typed yes adds no review",
  () =>
    law(
      Effect.gen(function* () {
        const s = yield* setup();
        const commit = s.commit("work/tea", { "tea.md": "tea\n" });
        yield* s.open("work/tea");
        const asking = yield* Deferred.make<void>();
        const closed = yield* Deferred.make<void>();
        const answered = yield* Deferred.make<unknown>();
        const app = yield* openProject(s.root, s.place, {
          around: (asked) =>
            Deferred.succeed(asking, undefined).pipe(
              Effect.andThen(Deferred.await(closed)),
              Effect.andThen(asked),
              Effect.tap((answer) => Deferred.succeed(answered, answer)),
            ),
        });
        const { team } = app.deliver;
        yield* team.add;
        const type = yield* app.laptop;
        const line = `approve --commit ${commit} --yes`;
        expect(yield* type("approve", line, "/public/team")).toMatchObject(accepted);
        yield* Deferred.await(asking);
        const before = s.rows();
        yield* team.close;
        yield* Deferred.succeed(closed, undefined);
        // Nobody reads this answer: a room shows no row from before it was closed, so the host's own file has to tell.
        expect(yield* Deferred.await(answered)).toEqual({ _tag: "refused", why: "denied" });
        expect(s.reviews()).toEqual([]);
        expect(s.rows()).toEqual(before);
      }).pipe(Effect.provide(Digest.layerWebCrypto)),
    ),
  120_000,
);

// Plants: answer `approved` when no open change ends at the commit; save a review request for a refused yes; let `--commit` be left out.
it.live(
  "A4, A6 whole: where no change was ever opened, a listed person's lines are refused in true words, save nothing and give nobody a right",
  () =>
    law(
      Effect.gen(function* () {
        const s = yield* setup();
        // The commit is there and pushed. Only the change is missing.
        const commit = s.commit("work/tea", { "tea.md": "tea\n" });
        const app = yield* openProject(s.root, s.place);
        const type = yield* app.laptop;
        const before = { host: s.rows(), rights: yield* app.rights };
        // A line without its commit starts nothing. The project's own prompt says why. A laptop is told only that the project refused it.
        for (const line of ["approve", "approve --yes"]) {
          expect(yield* type("approve", line), line).toMatchObject({ _tag: "refused" });
          expect(yield* app.here("approve", line), line).toMatchObject({
            _tag: "refused",
            fault: { explanation: "Supply the required arguments." },
          });
        }
        expect(yield* app.rows).toEqual([]);
        expect(before.host.changes).toEqual([]);
        const none = "failed to approve: no open change has this commit as its newest";
        for (const [i, line] of [
          `approve --commit ${commit} --yes`,
          `approve --commit ${commit}`,
        ].entries()) {
          expect(yield* type("approve", line), line).toMatchObject(accepted);
          yield* shows(app, none, i + 1);
        }
        expect({ host: s.rows(), rights: yield* app.rights }).toEqual(before);

        // The change comes later, and none of those lines counts for it.
        yield* s.open("work/tea");
        yield* type("approve", `approve --commit ${commit}`);
        yield* shows(app, "not approved yet");
        expect(s.reviews()).toEqual([]);
        expect(yield* app.rights).toEqual(before.rights);
      }).pipe(Effect.provide(Digest.layerWebCrypto)),
    ),
  120_000,
);

it.live(
  "A4 whole: a project whose local host nobody ever wrote to does not open, says what to start, and holds nothing that a later yes could rest on",
  () =>
    law(
      Effect.gen(function* () {
        const s = yield* scene;
        const refusal = yield* Effect.flip(Effect.scoped(openProject(s.root, s.place)));
        expect(refusal).toMatchObject({
          message:
            "There is no merge rule for main yet. Start the build host, then start the queue process.",
        });
        const file = new DatabaseSync(s.place.changes, { readOnly: true });
        const tables = file.prepare("SELECT name FROM sqlite_master WHERE type = 'table'").all();
        for (const { name } of tables)
          expect(file.prepare(`SELECT * FROM "${String(name)}"`).all(), String(name)).toEqual([]);
        file.close();
      }).pipe(Effect.provide(Digest.layerWebCrypto)),
    ),
);

const lines = (label: string) => Array.from({ length: 30 }, (_, i) => `${label} ${i}`);
const upTo = (least: number, most: number) =>
  Arbitrary.schema(Schema.Int.check(Schema.isBetween({ minimum: least, maximum: most })));
// Plants: print the target's newest commit as the base; print `git show` and the newest commit.
it.live.prop(
  "A5: the printed `git diff`, run as it stands in the person's own clone, shows all the change's own lines and nobody else's",
  {
    commits: upTo(3, 5),
    // Others merge before the change starts, while it is written, and after.
    others: Arbitrary.array(upTo(0, 5), { minLength: 1, maxLength: 4 }),
    // The writer takes in what others merged, at this commit, or never.
    joins: upTo(0, 6),
  },
  ({ commits, others, joins }) =>
    law(
      Effect.gen(function* () {
        const s = yield* setup();
        const shared = lines("line");
        s.commit("main", { shared: shared.join("\n") + "\n" });
        let foreign = 0;
        const merges = (times: number) => {
          for (let i = 0; i < times; i++) {
            s.git("switch", "--quiet", "main");
            // A file of their own, and lines at the end of a file that the change also edits.
            const text = readFileSync(s.root + "/work/shared", "utf8").split("\n");
            text[28 - (foreign % 4)] = `their line ${foreign}`;
            s.commit("main", { ["theirs/" + foreign++]: "their file\n", shared: text.join("\n") });
          }
        };
        const added: string[] = [];
        const removed: string[] = [];
        merges(others.filter((at) => at === 0).length);
        let newest = s.base;
        for (let n = 1; n <= commits; n++) {
          if (n > 1) s.git("switch", "--quiet", "work/tea");
          else s.git("switch", "--quiet", "-c", "work/tea", "main");
          const text = readFileSync(s.root + "/work/shared", "utf8").split("\n");
          removed.push(text[n]!);
          text[n] = `own line ${n}`;
          added.push(`own line ${n}`, `own file ${n}`);
          newest = s.commit("work/tea", {
            shared: text.join("\n"),
            ["own/" + n]: `own file ${n}\n`,
          });
          merges(others.filter((at) => at === n).length);
          if (n === joins) {
            s.git("switch", "--quiet", "work/tea");
            const by = ["-c", "user.name=t", "-c", "user.email=t@t.invalid"];
            s.git(...by, "merge", "--quiet", "--no-edit", "main");
            s.git("push", "--quiet", "origin", "work/tea");
            newest = CommitId.make(s.git("rev-parse", "HEAD"));
          }
        }
        // The target has always moved on since the change last knew it.
        merges(1);
        yield* s.open("work/tea");
        const { reviews } = yield* openHosts(s.place);
        const look = yield* reviews.look(newest.slice(0, 7));
        if (look._tag !== "looked" || !look.patch) return yield* Effect.die(look);
        const words = Program.wordsFrom(approve.declaration, {
          name: "patch",
          data: { base: look.patch.base, commit: look.commit },
        });
        if (typeof words !== "object") return yield* Effect.die(words);
        // The clone of somebody who has this branch and never fetched the target again.
        const clone = s.root + "/reader";
        const only = ["--quiet", "--single-branch", "--branch", "work/tea"];
        execFileSync("git", ["clone", ...only, s.place.git, clone]);
        const shown = execFileSync("sh", ["-c", words.text.replace("read it: ", "")], {
          cwd: clone,
          encoding: "utf8",
        }).split("\n");
        const of = (sign: string) =>
          shown
            .filter((text) => text.startsWith(sign) && !text.startsWith(sign.repeat(3)))
            .map((text) => text.slice(1))
            .toSorted();
        expect(of("+")).toEqual(added.toSorted());
        expect(of("-")).toEqual(removed.toSorted());
        // The count is of the same files.
        expect(look.patch.changed).toBe(shown.filter((text) => text.startsWith("diff ")).length);
      }),
    ),
  { arbitrary: { seed: 4193, runs: runsFor({ fast: 4, full: 12 }) }, timeout: 180_000 },
);

/** Whose account in the project's file is the member's, whether a push follows a first line, and whether `deliver` waits already by the last. */
const deliveries = [
  ["a listed person", "ada", true, true],
  ["a person the file does not list", null, false, false],
  ["a person the rule does not ask", "bea", false, true],
  ["nobody, for a change that needs none", "ada", false, false],
  ["a listed person", "ada", false, false],
  ["a listed person", "ada", true, false],
  ["a listed person", "ada", false, true],
  ["a person the file does not list", null, true, true],
  ["a person the rule does not ask", "bea", true, false],
] as const;
// Plants: save a yes as account 12, whoever typed it; answer `approved` and save nothing; let a member that the file does not list be the first one.
for (const [who, as, pushes, first] of deliveries.slice(
  0,
  runsFor({ fast: 4, full: deliveries.length }),
))
  it.live(
    `A7: \`deliver\` goes on after a yes that counts and only then: ${who}${pushes ? ", with a push after a first yes" : ""}${first ? ", asked for before it" : ""}`,
    () =>
      law(
        Effect.gen(function* () {
          const s = yield* setup(as);
          const isCI = !who.startsWith("nobody");
          const isListed = as !== null;
          const path = isCI ? "ops/deploy.sh" : "docs/tea.md";
          let commit = s.commit("work/tea", { [path]: "one\n" });
          yield* s.open("work/tea");
          yield* s.built(commit);
          const app = yield* openProject(s.root, s.place);
          const { to, target } = yield* app.deliver.start("deliver as merger");
          const deliver = Effect.suspend(() =>
            app.deliver.submit(to, "ready", { _tag: "ready", data: { commit } }),
          );
          const landed = () => s.bare("rev-parse", "main") !== s.base;
          const lands = until("the merge", Effect.sync(landed), Boolean, 30);
          if (!isCI) {
            yield* deliver;
            yield* lands;
            return expect(s.reviews()).toEqual([]);
          }
          const type = yield* app.laptop;
          const yes = Effect.fnUntraced(function* (count: number) {
            yield* type("approve", `approve --commit ${commit} --yes`);
            yield* shows(app, isListed ? "approved " : unlisted, count);
          });
          if (pushes) {
            yield* yes(1);
            commit = s.commit("work/tea", { [path]: "two\n" });
            yield* s.built(commit);
          }
          /** It has looked again and again by then, and still says that a person's review is missing. */
          const waits = Effect.gen(function* () {
            yield* until(
              "the wait",
              Effect.map(app.deliver.outputs(target), (outputs) => JSON.stringify(outputs)),
              (text) => text.includes('"review"'),
            );
            yield* Effect.sleep("1 second");
            expect(landed()).toBe(false);
          });
          if (first) {
            yield* deliver;
            yield* waits;
          }
          yield* yes(pushes ? 2 : 1);
          if (!first) yield* deliver;
          if (who === "a listed person") {
            yield* lands;
            expect(s.bare("rev-parse", "main^2")).toBe(commit);
          } else yield* waits;
          expect(s.reviews()).toHaveLength(isListed ? (pushes ? 2 : 1) : 0);
        }).pipe(Effect.provide(Digest.layerWebCrypto)),
      ),
    120_000,
  );

// Plants: name the request by anything new at each try; ask for the newest commit before a saved request.
for (const [dies, meanwhile] of [
  ["after", "a push"],
  ["before", "nothing"],
  ["before", "a push"],
  ["after", "nothing"],
] as const)
  it.live(
    `A3: a project killed just ${dies} its host saved the yes, with ${meanwhile} before it is back, leaves one review for one line and one answer`,
    () =>
      law(
        Effect.gen(function* () {
          const s = yield* setup();
          const commit = s.commit("work/tea", { "tea.md": "one\n" });
          yield* s.open("work/tea");
          const child = yield* ChildProcess.make(
            process.execPath,
            [
              import.meta.dirname + "/Approvals.process.test-support.ts",
              s.root,
              Schema.encodeSync(Schema.fromJsonString(Place))(s.place),
              dies,
              commit,
            ],
            { stdin: "ignore", stdout: "inherit", stderr: "inherit" },
          );
          yield* Effect.exit(child.exitCode).pipe(Effect.timeout("60 seconds"));
          const error = s.root + "/error";
          expect(existsSync(error) ? readFileSync(error, "utf8") : "").toBe("");
          const wasSaved = dies === "after";
          expect(s.reviews()).toHaveLength(wasSaved ? 1 : 0);
          if (meanwhile === "a push") s.commit("work/tea", { "tea.md": "two\n" });

          const app = yield* openProject(s.root, s.place, { first: false });
          const stands = wasSaved || meanwhile === "nothing";
          yield* shows(app, "ended (normal)");
          const said = (yield* app.rows)
            .map(({ text }) => text)
            .filter((text) => text.includes("approve"));
          expect(said).toEqual([
            stands
              ? `approved ${commit.slice(0, 7)}, patch set 1 of change 1, as ada`
              : "failed to approve: no open change has this commit as its newest",
          ]);
          const kept = s.reviews();
          expect(kept).toHaveLength(stands ? 1 : 0);
          if (stands) expect(JSON.stringify(kept)).toContain(commit);
        }).pipe(Effect.provide(Digest.layerWebCrypto)),
      ),
    120_000,
  );
