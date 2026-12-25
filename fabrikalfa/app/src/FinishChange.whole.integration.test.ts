// F2 of ticket 3847: the same script with the real programs on the real hosts. The build host, the queue process and the project are three
// processes over one bare Git repository. Around the script stands a job that does what `land` will do. Only the reviewer's agent is a stand-in.
import { copyFileSync, existsSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { DatabaseSync } from "node:sqlite";

import { expect, it } from "@effect/vitest";
import {
  ChangeRequest,
  CodeHost,
  HostAccount,
  Read,
  Review,
  Settings,
  Write,
} from "@kalfa/codehost";
import * as Local from "@kalfa/codehost/local";
import { CommitId } from "@kalfa/git/CommitId";
import * as Git from "@kalfa/git/process";
import { Repository } from "@kalfa/git/Repository";
import { fromNodeSqlite } from "@kalfa/ledger/sqlite";
import { ChangeHosts } from "@kalfa/os";
import { Context, Effect, Layer, Option, Schema } from "effect";
import { ChildProcess } from "effect/process";

import { become } from "./ChangeReads.test-support.ts";
import { gitSettings } from "./Changes.test-support.ts";
import { FILE, jobs, law, repository, scene, until } from "./LocalHosts.test-support.ts";
import { Place } from "./LocalHosts.ts";
import { Life, turnId } from "./Reviews.process.test-support.ts";
import { reading } from "./SavedRows.test-support.ts";

const BRANCH = "fabrikalfa/tea";
const person = (id: number, name: string) =>
  new HostAccount.HostAccount({ id: HostAccount.AccountId.make(id), name, kind: "person" });
const [ada, bea] = [person(12, "ada"), person(13, "bea")];
/** Every change needs ada's own review. */
const PERSON = FILE.replace(
  "needs = []",
  'needs = [{ paths = ["**"], approvals = 1, from = [12], person = true }]',
);
const whole = Effect.fnUntraced(function* (file = FILE) {
  const s = yield* scene;
  const root = s.place.settings;
  const at = (name: string) => root + "/" + name;
  const sees = (name: string) =>
    existsSync(at(name)) ? readFileSync(at(name), "utf8") : undefined;
  const put = (name: string, text = "") => writeFileSync(at(name), text);
  // A build ends once the law lets it. It gives up by itself when the law is gone.
  const held = `i=0; until [ -e ${at("release")} ] || [ $i -gt 1200 ]; do i=$((i+1)); sleep 0.05; done`;
  s.write(
    file.replace(
      'tests = ["git", "cat-file", "-e", "HEAD:good"]',
      `tests = ["sh", "-c", "${held}; git cat-file -e HEAD:good"]`,
    ),
  );
  yield* s.child("builds");
  const queue = yield* s.child("queue");
  const { host } = Context.get(yield* s.ready, ChangeHosts);
  /** The local code host as this account sees it. */
  const hostAs = Effect.fnUntraced(function* (writer: HostAccount.HostAccount) {
    const git = yield* Layer.build(Git.layer({ path: s.place.git, settings: gitSettings }));
    const db = yield* Effect.acquireRelease(
      Effect.sync(() => new DatabaseSync(s.place.changes, { timeout: 5_000 })),
      (db) => Effect.sync(() => db.close()),
    );
    return yield* Layer.build(
      Local.layer({
        database: fromNodeSqlite(db),
        repositories: new Map([[repository, Context.get(git, Repository)]]),
        writer,
        settings: { most: Settings.Most.make(100), pollInterval: "1 second" },
      }),
    );
  });
  const select = <A>(path: string, sql: string, column: string) => {
    const db = reading(path);
    const rows = db.prepare(sql).all();
    db.close();
    return rows.map((row) => JSON.parse(String(row[column])) as A);
  };
  /** Every entry the queue ever had, oldest first. */
  const entries = () =>
    select<{ readonly _tag: string; readonly entry: { commit: string; request: string } }>(
      s.place.changes,
      "SELECT row FROM queue_entries ORDER BY position",
      "row",
    );
  /** The commit of every build that was asked for. */
  const builds = () =>
    select<{ readonly request: { readonly commit: string } }>(
      s.place.builds,
      "SELECT evidence FROM builds",
      "evidence",
    ).map(({ request }) => request.commit);
  const life = (how: Partial<typeof Life.Type>) =>
    ChildProcess.make(
      process.execPath,
      [
        import.meta.dirname + "/Reviews.process.test-support.ts",
        root,
        Schema.encodeSync(Schema.fromJsonString(Place))(s.place),
        s.base,
        Schema.encodeSync(Life)({
          first: true,
          stop: "never",
          by: "scout",
          may: true,
          second: "never",
          finishes: true,
          ...how,
        }),
      ],
      { stdin: "ignore", stdout: "inherit", stderr: "inherit" },
    );
  const comes = <A>(what: string, look: () => A | undefined) =>
    until(
      what,
      Effect.suspend(() => {
        const error = sees("error");
        return error === undefined ? Effect.sync(look) : Effect.die(error);
      }),
      (found) => found !== undefined,
      60,
    ).pipe(Effect.map((found) => found!));
  const lines = (name: string) => (sees(name) ?? "").split("\n").filter(Boolean);
  /** What the job told so far, its ending too. */
  const told = () =>
    JSON.parse(sees("events") ?? "[]") as { _tag: string; name: string; data: Schema.Json }[];
  /** The same without what this stand-in for `land` says of its own reservation and pushes. */
  const heard = () => told().filter(({ name }) => name !== "held" && name !== "pushed");
  /** The kinds of the rows that the reviews saved, in order. */
  const reviews = () =>
    (JSON.parse(sees("rows") ?? "[]") as readonly { readonly type: string }[]).map(
      ({ type }) => type,
    );
  /** The job as the job list shows it. */
  const listed = () =>
    JSON.parse(sees("list") ?? "null") as {
      readonly waits: readonly string[];
      readonly children: readonly { readonly name: string; readonly id: string }[];
    } | null;
  /** What the script asked its three programs, in order, with a commit by its name here. */
  const calls = (names: Readonly<Record<string, string>>) => {
    const steps = new Map(listed()?.children.map(({ id, name }) => [id, name]));
    const asked = JSON.parse(sees("asked") ?? "[]") as {
      readonly to: string;
      readonly input: string;
      readonly commit: string;
    }[];
    return asked.flatMap(({ to, input, commit }) => {
      const step = steps.get(to);
      return step === undefined || step === "checks"
        ? []
        : [step + "." + input + " " + (names[commit] ?? commit)];
    });
  };
  /** What the scripts of a project that died had asked about this commit. Nobody else may open its file, so this reads a copy. */
  const scripted = (commit: CommitId) => {
    for (const end of ["", "-wal"])
      if (existsSync(at("project.db" + end)))
        copyFileSync(at("project.db" + end), at("dead.db" + end));
    const db = new DatabaseSync(at("dead.db"));
    const rows = db
      .prepare("SELECT body FROM ledger_entries WHERE stream LIKE 'inbox/flow/%' ORDER BY position")
      .all();
    db.close();
    return rows.flatMap(({ body }) => {
      const { message } = JSON.parse(String(body)) as {
        readonly message?: { readonly _tag: string; readonly data?: { readonly commit?: string } };
      };
      // One that begins with `@` is a host's answer to a program.
      return message?.data?.commit === commit && !message._tag.startsWith("@")
        ? [message._tag]
        : [];
    });
  };
  /** The ending of the job, once it came, and time after it for one call too many and for the last list. */
  const ending = comes("the ending", () => told().find(({ _tag }) => _tag === "ending")).pipe(
    Effect.tap(() => Effect.sleep("2 seconds")),
    // What the agent's side would have refused, or could not have borne.
    Effect.tap(() => Effect.sync(() => expect(lines("faults")).toEqual([]))),
  );
  const pushed = (n: number) =>
    Effect.map(
      comes("push " + n, () => sees("pushed" + n)),
      (text) => CommitId.make(JSON.parse(text)),
    );
  /** Somebody pushes one more commit to a branch by hand, the job's own unless a law names another. */
  const outside = (branch = BRANCH, file = "more", text: string | null = "more\n") => {
    s.git("fetch", "--quiet", "origin", branch);
    s.git("switch", "--quiet", "--detach", "FETCH_HEAD");
    const at = s.root + "/work/" + file;
    if (text === null) rmSync(at);
    else writeFileSync(at, text);
    s.git("add", ".");
    s.git("-c", "user.name=t", "-c", "user.email=t@t.invalid", "commit", "--quiet", "-m", "More");
    s.git("push", "--quiet", "origin", "HEAD:" + branch);
    return CommitId.make(s.git("rev-parse", "HEAD"));
  };
  /** The reviewer's answer to its turn of this number: yes. */
  const approves = (turn: number) =>
    put(
      "says-" + turnId(turn),
      JSON.stringify({
        how: "ended",
        reason: "end_turn",
        text: "# Verdict: approved",
        whole: true,
      }),
    );
  const change = new ChangeRequest.ChangeRequestId({
    repository,
    number: ChangeRequest.ChangeNumber.make(1),
  });
  /** Somebody closes the change on the host's own page, without a merge. */
  const close = Effect.suspend(() => {
    const db = new DatabaseSync(s.place.changes, { timeout: 5_000 });
    return Effect.ensuring(
      become(fromNodeSqlite(db), change, { _tag: "Closed" }),
      Effect.sync(() => db.close()),
    );
  });
  const queued = () => entries().map(({ _tag, entry }) => [_tag, entry.commit]);
  /** Waits until the queue process put the results of the build on the commit. */
  const checked = (commit: CommitId) =>
    until(
      "the checks",
      host.get(Read.Read.checks(repository, commit)),
      ({ checks }) =>
        jobs.every((job) =>
          checks.some(({ name, state }) => String(name) === job && state === "Passed"),
        ),
      60,
    );
  return {
    ...s,
    change,
    host,
    queue,
    hostAs,
    entries,
    queued,
    builds,
    life,
    comes,
    lines,
    listed,
    told,
    heard,
    calls,
    reviews,
    scripted,
    ending,
    pushed,
    outside,
    approves,
    checked,
    close,
    put,
  };
});

// Plant: send `replaced` to `@merger.ready`.
it.live(
  "F2 a queued commit that somebody replaces comes out, the new one is built, reviewed and queued, and taking that one out stops the job",
  () =>
    law(
      Effect.gen(function* () {
        const s = yield* whole();
        s.put("release");
        yield* s.life({});
        const c1 = yield* s.pushed(1);
        yield* s.checked(c1);
        // Nobody merges while the queue process is stopped.
        yield* s.queue.kill();
        s.approves(1);
        yield* s.comes("c1 in the queue", () => s.entries()[0]);
        expect(s.queued()).toEqual([["Queued", c1]]);

        const c2 = s.outside();
        yield* s.comes("the turn for c2", () => s.lines("paid")[1]);
        expect(s.queued()).toEqual([["Withdrawn", c1]]);
        const queue = yield* s.child("queue");
        yield* s.checked(c2);
        yield* queue.kill();
        s.approves(2);
        const { entry } = yield* s.comes("c2 in the queue", () => s.entries()[1]);
        expect(s.queued()).toEqual([
          ["Withdrawn", c1],
          ["Queued", c2],
        ]);

        yield* Context.get(yield* s.hostAs(bea), CodeHost.WithdrawWriter).write(
          Write.Write.withdraw({
            request: "out",
            change: s.change,
            commit: c2,
            entry: entry.request,
          }),
        );
        expect(yield* s.ending).toMatchObject({ name: "stopped", data: {} });
        expect(s.calls({ [c1]: "c1", [c2]: "c2" })).toEqual([
          "ci.check c1",
          "merger.observe c1",
          "reviewer.check c1",
          "merger.ready c1",
          "ci.observe c2",
          "ci.check c2",
          "merger.observe c2",
          "reviewer.check c2",
          "merger.ready c2",
        ]);
        expect([s.builds(), s.lines("paid")]).toEqual([
          [c1, c2],
          [c1, c2],
        ]);
        expect(s.queued()).toEqual([
          ["Withdrawn", c1],
          ["Withdrawn", c2],
        ]);
        expect(s.bare("rev-parse", "main")).toBe(s.base);
        s.put("stop");
      }),
    ),
  240_000,
);

// The first look at c1 is still open when its own request comes out of the queue. Plant: tell that look of a withdrawal.
it.live(
  "F2 a queued commit that conflicts with main is told as a failed merge, the job stays, and the job's next push lands",
  () =>
    law(
      Effect.gen(function* () {
        const s = yield* whole();
        s.put("release");
        yield* s.life({});
        const c1 = yield* s.pushed(1);
        yield* s.checked(c1);
        // Nobody merges while the queue process is stopped.
        yield* s.queue.kill();
        s.approves(1);
        yield* s.comes("c1 in the queue", () => s.entries()[0]);
        // Long enough for the first look to see that entry.
        yield* Effect.sleep("3 seconds");
        s.outside("main", "tea", "Coffee.\n");
        yield* s.comes("the failed merge", () =>
          s.told().find(({ name }) => name === "merge_failed"),
        );
        expect(s.queued()).toEqual([["Withdrawn", c1]]);
        // Longer than the script takes to hear of its steps.
        yield* Effect.sleep("15 seconds");
        expect(s.told().filter(({ _tag }) => _tag === "ending")).toEqual([]);

        s.outside("main", "tea", null);
        s.approves(2);
        yield* s.child("queue");
        s.put("next");
        const c2 = yield* s.pushed(2);
        const { name, data } = yield* s.ending;
        const main = s.bare("rev-parse", "main");
        expect([name, data]).toEqual(["landed", { commit: main }]);
        expect(s.queued()).toEqual([
          ["Withdrawn", c1],
          ["Merged", c2],
        ]);
        expect(s.told().map((each) => each.name)).toContain("merge_failed");
        expect(s.lines("paid")).toEqual([c1, c2]);
        s.put("stop");
      }),
    ),
  240_000,
);

// Plant: count the agent's verdict as a review, in the rule that `deliver` and the queue judge by.
it.live(
  "F2 an agent's yes queues nothing where a person has to agree, the job list says so, and the person's review lands the commit once, also when it comes while the project is dead",
  () =>
    law(
      Effect.gen(function* () {
        const s = yield* whole(PERSON);
        s.put("release");
        const project = yield* s.life({});
        s.approves(1);
        const c1 = yield* s.pushed(1);
        // The commit is followed before its review, so the list says this early. Here the agent's yes has reached `deliver`.
        const waits = yield* s.comes("the wait after the agent's yes", () => {
          const { waits = [] } = s.listed() ?? {};
          const isAsked = s.calls({ [c1]: "c1" }).includes("merger.ready c1");
          return isAsked && waits.join().includes("review") ? waits : undefined;
        });
        expect(waits).toEqual(["a review by a person the merge rule names"]);
        // The agent's verdict is on the commit, and the queue is still empty.
        const { checks } = yield* s.host.get(Read.Read.checks(repository, c1));
        expect(checks.find(({ name }) => name === "review")?.state).toBe("Passed");
        expect(s.queued()).toEqual([]);

        yield* project.kill({ killSignal: "SIGKILL" });
        yield* Context.get(yield* s.hostAs(ada), Local.Reviews).add(
          s.change,
          new Review.Approve({ reviewer: ada, commit: c1 }),
          "yes",
        );
        yield* s.life({ first: false });
        const { name, data } = yield* s.ending;
        const main = s.bare("rev-parse", "main");
        expect([name, data]).toEqual(["landed", { commit: main }]);
        expect(s.bare("rev-list", "--parents", "-1", "main")).toBe([main, s.base, c1].join(" "));
        expect(s.queued()).toEqual([["Merged", c1]]);
        expect(s.calls({ [c1]: "c1" })).toEqual([
          "ci.check c1",
          "merger.observe c1",
          "reviewer.check c1",
          "merger.ready c1",
        ]);
        expect([s.builds(), s.lines("paid")]).toEqual([[c1], [c1]]);
        s.put("stop");
      }),
    ),
  240_000,
);

// Plants: leave `@merger.observe` out; let the review's host say `newer` to a job that follows the commit, or look at that commit again and
// again.
// Plant of the last row: tell `replaced` for each commit that is followed.
for (const who of [
  "the job itself",
  "somebody else",
  "the job itself, and then somebody else,",
] as const)
  it.live(
    `F2 a commit that ${who} pushes while the first one is in CI is the one that is reviewed and lands`,
    () =>
      law(
        Effect.gen(function* () {
          const isOwn = who !== "somebody else";
          const isBoth = isOwn && who !== "the job itself";
          const s = yield* whole();
          yield* s.life({});
          const c1 = yield* s.pushed(1);
          yield* s.comes("the build of c1", () => s.builds()[0]);
          if (isOwn) s.put("next");
          const own = isOwn ? yield* s.pushed(2) : undefined;
          if (isOwn) yield* s.comes("the build of the own push", () => s.builds()[1]);
          // The one that lands.
          const last = isOwn && !isBoth ? own! : s.outside();
          const calls = () => s.calls({ [c1]: "c1", [last]: "last", ...(own && { [own]: "own" }) });
          s.put("release");
          // The answer waits, so that the review of c1 is asked for before the last one can land.
          yield* s.comes("the review of c1", () =>
            calls().find((call) => call === "reviewer.check c1"),
          );
          s.approves(1);
          const named = isBoth || !isOwn ? "last" : "own";
          yield* s.comes("the review of the last one", () =>
            calls().find((call) => call === "reviewer.check " + named),
          );
          const { name, data } = yield* s.ending;
          const main = s.bare("rev-parse", "main");
          expect([name, data]).toEqual(["landed", { commit: main }]);
          expect(s.bare("rev-list", "--parents", "-1", "main")).toBe(
            [main, s.base, last].join(" "),
          );
          const expected = [
            "ci.check c1",
            "merger.observe c1",
            "reviewer.check c1",
            ...(isBoth ? ["ci.check own", "merger.observe own", "reviewer.check own"] : []),
            // Once, however many commits it took the place of.
            ...(named === "last" ? ["ci.observe last"] : []),
            "ci.check " + named,
            "merger.observe " + named,
            "reviewer.check " + named,
            "merger.ready " + named,
          ];
          // Of the job's own push both builds run at once, so their reviews can be asked for in either order.
          if (isOwn) expect(calls().toSorted()).toEqual(expected.toSorted());
          else expect(calls()).toEqual(expected);
          expect([s.builds(), s.lines("paid"), s.queued()]).toEqual([
            [c1, ...(isBoth ? [own] : []), last],
            [last],
            [["Merged", last]],
          ]);
          s.put("stop");
        }),
      ),
    240_000,
  );

// Somebody covers c1 while it is in CI. Its review is left to `deliver`, which has saved its end, and the script did not hear of that yet.
// The gap is about 10 seconds, the time a script takes to hear of its steps.
// Plant: let the review's host say `newer` to a job that heard of the newer commit.
const covered = Effect.gen(function* () {
  const s = yield* whole();
  const project = yield* s.life({});
  const c1 = yield* s.pushed(1);
  yield* s.comes("the build of c1", () => s.builds()[0]);
  return {
    s,
    project,
    c1,
    /** Lets the builds end, and waits for the moment that the review goes quiet. */
    quiet: Effect.gen(function* () {
      s.put("release");
      yield* s.comes(
        "the review left to `deliver`",
        () => s.reviews().includes("left") || undefined,
      );
      expect(s.heard()).toEqual([]);
    }),
  };
});
it.live(
  "F2 a project that dies after the review of a covered commit went quiet, and before the script hears of the newer one, still lands the newer one",
  () =>
    law(
      Effect.gen(function* () {
        const { s, project, c1, quiet } = yield* covered;
        const c2 = s.outside();
        yield* quiet;
        yield* project.kill({ killSignal: "SIGKILL" });
        // Nothing but the saved rows can move the job on from here.
        expect([s.scripted(c1), s.scripted(c2)]).toEqual([
          ["check", "check", "observe", "check"],
          [],
        ]);
        s.approves(1);
        yield* s.life({ first: false });
        yield* s.comes("the turn for c2", () => s.lines("paid")[0]);
        const { name, data } = yield* s.ending;
        const main = s.bare("rev-parse", "main");
        expect([name, data]).toEqual(["landed", { commit: main }]);
        expect([s.builds(), s.lines("paid"), s.queued()]).toEqual([
          [c1, c2],
          [c2],
          [["Merged", c2]],
        ]);
        s.put("stop");
      }),
    ),
  240_000,
);

for (const what of ["fails its checks", "is closed with its change"] as const)
  it.live(
    `F2 a newer commit that ${what} after the review of the covered one went quiet is told to the job, and nothing is paid or queued`,
    () =>
      law(
        Effect.gen(function* () {
          const { s, c1, quiet } = yield* covered;
          const isRed = what === "fails its checks";
          const c2 = isRed ? s.outside(BRANCH, "good", null) : s.outside();
          yield* quiet;
          if (isRed) {
            const red = yield* s.comes("the failed build", () => s.heard()[0]);
            // A person reads why, and the job stays for its builder.
            expect(red).toMatchObject({ _tag: "event", name: "red" });
            expect(red.data).toEqual({ why: expect.stringContaining("tests") });
            yield* Effect.sleep("15 seconds");
            expect(s.heard()).toEqual([red]);
          } else {
            yield* s.close;
            expect(yield* s.ending).toMatchObject({ name: "stopped", data: {} });
          }
          const calls = s.calls({ [c1]: "c1", [c2]: "c2" });
          expect(calls.slice(0, 5)).toEqual([
            "ci.check c1",
            "merger.observe c1",
            "reviewer.check c1",
            "ci.observe c2",
            "ci.check c2",
          ]);
          expect(calls.filter((call) => call.startsWith("merger.ready"))).toEqual([]);
          expect([s.lines("paid"), s.queued()]).toEqual([[], []]);
          s.put("stop");
        }),
      ),
    240_000,
  );

// Plant: `passed` to `@merger.ready` in place of `@merger.observe`.
it.live(
  "F2 a commit that a person queues by hand during its review lands, the job ends with that merge, and `deliver` queued nothing",
  () =>
    law(
      Effect.gen(function* () {
        const s = yield* whole();
        s.put("release");
        yield* s.life({});
        const c1 = yield* s.pushed(1);
        yield* s.comes("the turn for c1", () => s.lines("paid")[0]);
        yield* s.checked(c1);
        const byHand = yield* s.hostAs(ada);
        const rules = Context.get(byHand, Local.RefRules);
        const rule = Option.getOrThrow(yield* rules.read(repository, s.place.target));
        yield* Context.get(byHand, CodeHost.QueueWriter).write(
          Write.Write.queue({
            request: "by hand",
            change: s.change,
            expected: c1,
            terms: { rule, ci: [".github/**", ".kalfa/kalfa.toml"] },
          }),
        );
        const { name, data } = yield* s.ending;
        const main = s.bare("rev-parse", "main");
        expect([name, data]).toEqual(["landed", { commit: main }]);
        expect(s.entries().map(({ _tag, entry }) => [_tag, entry.request])).toEqual([
          ["Merged", "by hand"],
        ]);
        expect(s.calls({ [c1]: "c1" })).toEqual([
          "ci.check c1",
          "merger.observe c1",
          "reviewer.check c1",
        ]);
        expect(s.lines("paid")).toEqual([c1]);
        s.put("stop");
      }),
    ),
  240_000,
);
