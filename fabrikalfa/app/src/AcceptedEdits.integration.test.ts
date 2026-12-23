// N12 and the whole run of ticket 4446: which edit a sender may publish, read from the rows that the real `edit` and `verify` left, and one large
// edit all the way from its builder to the branch.
import { expect, it } from "@effect/vitest";
import { CommitId } from "@kalfa/git/CommitId";
import { type Entry, EntryId, Revision, type Transaction } from "@kalfa/ledger";
import { Script } from "@kalfa/os";
import { Process } from "@kalfa/program";
import { ProcessLedger } from "@kalfa/program/ledger";
import { Array, Effect, Option, Record, Result } from "effect";
import { Digest } from "effect/crypto";

import {
  type Accepted,
  DEPTHS,
  eventually,
  type Life,
  publishing,
} from "./AcceptedEdits.test-support.ts";
import { project } from "./CI.test-support.ts";
import { acceptedEdits } from "./Edits.ts";
import { really } from "./EditsReal.test-support.ts";
import { gitSettings } from "./LocalGit.ts";
import { isWithin } from "./Reservations.ts";

type Job = Effect.Success<ReturnType<Life["start"]>>;
type Asked = Parameters<typeof acceptedEdits.find>[1];
type Commits = Asked["commits"];
const NOWHERE = CommitId.make("1".repeat(40));
const other = "other" as typeof project;

const two = (words: string) => `
echo ${words} > a.test.ts
git add -A
git commit -q -m laws
echo ${words} > a.txt
git add -A
git commit -q -m change
`;
const more = (words: string) => `
echo ${words} > ${words}.txt
git add -A
git commit -q -m ${words}
`;

interface Known {
  readonly turn: string;
  readonly job: string;
  readonly verified: boolean;
  /** What the publish must hear of it. It is written from the builder's own worktree, and only `edit` is read from a row. */
  readonly is: NonNullable<ReturnType<typeof found>>;
}
const found = (answer: ReturnType<typeof acceptedEdits.find>) =>
  Option.getOrUndefined(Result.getOrThrow(answer));

/**
 * Two jobs that build, and a third that does not. The first one's turns: an edit, a fix on top of it, the same commits again under two more
 * turns, one that was no edit, and one that still runs.
 */
const built = Effect.gen(function* () {
  const on = yield* publishing;
  const life = yield* on.life;
  const { start, write, check } = life;
  const a = yield* start("ada");
  const b = yield* start("bea");
  const c = yield* start("cem");
  const known: Known[] = [];
  const turn = Effect.fnUntraced(function* (
    job: Job,
    commits: number,
    text: string,
    verified: boolean,
  ) {
    const { turn, edit } = yield* write(job, commits, text);
    const made = yield* on.madeBy(job.ids.job);
    if (!edit || !Array.isReadonlyArrayNonEmpty(made)) return yield* Effect.die("no edit");
    if (verified) yield* check(job, edit);
    known.push({
      turn,
      job: job.ids.job,
      verified,
      is: { edit: EntryId.make(edit.request), parent: on.base, commits: made },
    });
    return turn;
  });
  const first = yield* turn(a, 2, two("ada"), true);
  const fixed = yield* turn(a, 3, more("fix"), true);
  const unchecked = yield* turn(a, 3, ":", false);
  const again = yield* turn(a, 3, ":", true);
  const beas = yield* turn(b, 2, two("bea"), true);
  const beasUnchecked = yield* turn(b, 3, more("late"), false);
  const { turn: stuck, edit: none } = yield* write(a, 3, "echo left > left.txt");
  expect(none).toBeUndefined();
  on.script.ends = false;
  const { turn: running } = yield* write(a, 4, `rm left.txt${more("running")}`);
  // Its commit is there, though its turn has no end.
  const unended = yield* eventually(
    "the running turn's commit",
    Effect.map(on.madeBy(a.ids.job), (made) => made[3]?.commit),
  );
  return {
    ...on,
    life,
    jobs: { a, b, c },
    known,
    unended,
    turns: { first, fixed, unchecked, again, beas, beasUnchecked, stuck, running, nobody: "turn" },
  };
});
type Built = Effect.Success<typeof built>;

const idsOf = ({ ids, others }: Job) => [...Object.values(ids), ...others];
/** Every list of commits a request can name here, by what it is. */
const lists = ({ known, base, elsewhere, unended }: Built): Record<string, Commits> => {
  const [, fixed, , , , beas] = known;
  const [a1, a2, a3] = fixed!.is.commits.map(({ commit }) => commit) as [
    CommitId,
    CommitId,
    CommitId,
  ];
  const [b1, b2, b3] = beas!.is.commits.map(({ commit }) => commit) as [
    CommitId,
    CommitId,
    CommitId,
  ];
  return {
    whole: [a1, a2, a3],
    "the last two": [a2, a3],
    "the last": [a3],
    "the first two": [a1, a2],
    "the first": [a1],
    "the middle": [a2],
    "in another order": [a3, a2],
    twice: [a3, a3],
    "all of another": [b1, b2],
    "another with its fix": [b1, b2, b3],
    "the fix of another": [b3],
    "one of another after ours": [a3, b2],
    "one of another before ours": [b1, a3],
    "the starting commit": [base],
    "the starting commit before ours": [base, a1],
    "a commit of another branch": [elsewhere],
    "ours, then one that exists nowhere": [a2, a3, NOWHERE],
    nowhere: [NOWHERE],
    "a turn without an end": [unended],
    "ours, then a turn without an end": [a3, unended],
  };
};

/** Asks everything a sender can name, crossed, and holds each answer against the rule: its own job's turn, checked, that holds each commit. */
const crossed = Effect.fnUntraced(function* (on: Built) {
  const { jobs, known, life, turns } = on;
  const all = Object.values(jobs);
  const senders = [
    ...all.flatMap(idsOf),
    life.root,
    Process.Id.make("00000000-0000-4000-8000-00000000dead"),
  ];
  const named = [...all.map(({ ids }) => ids.job), jobs.a.ids.inner, jobs.a.to.name, "job", ""];
  const wrong: unknown[] = [];
  let yes = 0;
  let no = 0;
  yield* life.ledger.transaction((tx) => {
    for (const issuer of senders)
      for (const job of named)
        for (const [of, turn] of Object.entries(turns))
          for (const [what, commits] of Object.entries(lists(on)))
            for (const place of [project, other]) {
              const edit = known.find((each) => each.job === job && each.turn === turn);
              const sends = all.find((each) => idsOf(each).includes(issuer))?.ids.job;
              const may =
                edit?.verified &&
                sends === job &&
                // The other project's rows hold the second job's turns alone.
                (place === project || job === jobs.b.ids.job) &&
                commits.every((id) => edit.is.commits.some(({ commit }) => commit === id));
              const answer = found(
                acceptedEdits.find(tx, { project: place, issuer, job, turn, commits }),
              );
              if (may) yes++;
              else no++;
              try {
                expect(answer).toEqual(may ? edit.is : undefined);
              } catch {
                wrong.push({ issuer, job, of, what, place, answer });
              }
            }
    return {};
  });
  expect(wrong.slice(0, 3)).toEqual([]);
  // Three steps' worth of senders, each with its own edits.
  expect(yes).toBeGreaterThan(100);
  expect(no).toBeGreaterThan(10_000);
});

/** Copies rows into the stream of another project. */
const copy = (tx: Transaction, name: string, rows: readonly Pick<Entry, "type" | "body">[]) => {
  for (const [n, { type, body }] of rows.entries())
    Result.getOrThrow(tx.append(name, EntryId.make("copy-" + n), { type, body }));
  return {};
};
const LONG = 600_000;

// Plants: compare with the message's `job` alone; leave out the look for a `verified` row; find by the commits alone; find by the job alone; take an edit
// that holds one of the commits; read one project's rows whichever is named; give nothing for a row that does not read; give nothing for a named edit
// that does not read; take a sender that the job runs inside.
it.live(
  "N12 the edit a sender may name is the checked one of its own job's named turn, with each named commit in it, also once its process has ended, and a row that does not read is a failure and never a no",
  () =>
    really(
      Effect.gen(function* () {
        const on = yield* built;
        const { jobs, known, life, turns } = on;
        const { ledger } = life;
        const all = yield* life.entries;
        const bs = new Set(
          known.filter(({ job }) => job === jobs.b.ids.job).map(({ is }) => is.edit),
        );
        yield* ledger.transaction((tx) =>
          copy(
            tx,
            "edits/" + other,
            all.filter(({ body }) => {
              const { request, edit } = body as { request: EntryId; edit?: unknown };
              return bs.has(request) || (typeof edit === "string" && bs.has(EntryId.make(edit)));
            }),
          ),
        );
        yield* crossed(on);
        yield* life.kill(jobs.a);
        yield* life.kill(jobs.b);
        yield* crossed(on);

        const { is } = known[1]!;
        const accepted = all.find(
          ({ type, body }) =>
            type === "accepted" && (body as { request: string }).request === is.edit,
        )!;
        const { edit, ...row } = accepted.body as unknown as { edit: Accepted };
        const mine = {
          job: jobs.a.ids.job,
          turn: turns.fixed,
          commits: Array.map(is.commits, ({ commit }) => commit),
        };
        const others = all.filter((each) => each !== accepted);
        const answers: Record<string, unknown> = {};
        // The row's own check stops all of these but the last, whose tree only the read of the named edit checks.
        for (const [n, [what, rows]] of Object.entries({
          "a row of no kind": [...all, { type: "accepted", body: { _tag: "later" } }],
          "a row with a field nobody knows": [
            ...all,
            { type: "verified", body: { _tag: "verified", request: "r", edit: "e", more: 1 } },
          ],
          "a row with a field left out": [...all, { type: "verified", body: { _tag: "verified" } }],
          "no commits": [
            ...others,
            { type: "accepted", body: { ...row, edit: { ...edit, commits: [] } } },
          ],
          "a parent that is no commit": [
            ...others,
            { type: "accepted", body: { ...row, edit: { ...edit, parent: "main" } } },
          ],
          "a commit that is none": [
            ...others,
            {
              type: "accepted",
              body: {
                ...row,
                edit: { ...edit, commits: [...edit.commits, { commit: "main", tree: edit.tree }] },
              },
            },
          ],
          "a tree that is none": [
            ...others,
            {
              type: "accepted",
              body: {
                ...row,
                edit: { ...edit, commits: edit.commits.map((each) => ({ ...each, tree: "main" })) },
              },
            },
          ],
        } as Record<string, readonly Pick<Entry, "type" | "body">[]>).entries()) {
          const broken = `broken-${n}` as typeof project;
          const answer = yield* ledger.transaction((tx) => {
            copy(tx, "edits/" + broken, rows);
            return {
              found: acceptedEdits.find(tx, { ...mine, project: broken, issuer: jobs.a.ids.deep }),
            };
          });
          answers[what] = Result.match(answer.found, {
            onFailure: ({ _tag }) => _tag,
            onSuccess: ({ _tag }) => _tag,
          });
        }
        expect(answers).toEqual(Record.map(answers, () => "HostUnreadable"));
        // A process that the job itself runs inside is not in the job. No real job of a builder has one, so its row is made here.
        const around = Process.Id.make("00000000-0000-4000-8000-0000000000bb");
        const outer = yield* ledger.transaction((tx) => {
          const step = "steps/made";
          const starting = { id: jobs.a.ids.job, parent: { id: around } };
          copy(tx, step, [{ type: "starting", body: starting }]);
          const own = ProcessLedger.streamOf(Script.childName(around, 0));
          const at = (stream: string) => (stream === own ? step : stream);
          const made: Transaction = {
            ...tx,
            head: (stream) => tx.head(at(stream)),
            read: (stream, ...rest) => {
              const page = tx.read(at(stream), ...rest);
              return { ...page, entries: page.entries.map((each) => ({ ...each, stream })) };
            },
          };
          return {
            runsInside: isWithin(made, around, jobs.a.ids.job),
            found: [around, jobs.a.ids.job].map((issuer) =>
              found(acceptedEdits.find(made, { ...mine, project, issuer })),
            ),
          };
        });
        expect(outer.runsInside).toEqual(Result.succeed(true));
        expect(outer.found).toEqual([undefined, is]);
        // A step of the job that does not read is a failure too.
        const answer = yield* ledger.transaction((tx) => {
          const name = ProcessLedger.streamOf(Script.childName(jobs.a.ids.job, 1));
          const gap: Transaction = {
            ...tx,
            // Its head says there is one row more than a read gives.
            head: (stream) => {
              const head = tx.head(stream);
              return stream === name
                ? { ...head, revision: Revision.make(head.revision + 1) }
                : head;
            },
          };
          return { found: acceptedEdits.find(gap, { ...mine, project, issuer: jobs.a.ids.job }) };
        });
        expect(answer.found).toMatchObject({
          _tag: "Failure",
          failure: { _tag: "HostUnreadable" },
        });
      }).pipe(Effect.provide(Digest.layerWebCrypto)),
    ),
  LONG,
);

// Plants: compare with the message's `job` alone; leave out the look for a `verified` row; give nothing for a row that does not read.
it.live(
  "N12 a real `propose` or `push` from the job, a step inside it, a step of that step, or another job that names this one gets its branch only for the checked edit of its own job, one refusal for all else, and no answer while a row does not read",
  () =>
    really(
      Effect.gen(function* () {
        const on = yield* built;
        const { life, jobs, turns, known, base, ours } = on;
        const { a, b } = jobs;
        const { ask, submit } = life;
        const named = lists(on);
        const tip = Effect.fnUntraced(function* (branch: string) {
          const text = yield* ours(`git log --reverse --format=%T ${base}..refs/heads/${branch}`);
          return text.trim().split("\n");
        });
        const trees = (n: number) => known[n]!.is.commits.map(({ tree }) => tree);
        const wrong: (readonly [job: string, turn: string])[] = [
          [a.ids.job, turns.unchecked],
          [a.ids.job, turns.stuck],
          [a.ids.job, turns.running],
          [a.ids.job, turns.nobody],
          [a.ids.job, turns.beas],
          [b.ids.job, turns.fixed],
          [b.ids.job, turns.beasUnchecked],
          ["job", turns.fixed],
        ];
        const mixed = [
          "all of another",
          "one of another after ours",
          "nowhere",
          "the starting commit",
          "the starting commit before ours",
        ];
        /**
         * One request of each kind that this job's steps may not make. Only the law above crosses each wrong job and turn with each list of
         * commits, and has a sender that has ended, an unknown sender, the turn in another project, a commit named twice, one of another
         * branch and one of a turn without an end. Over real scripts that is more than 3 minutes of requests.
         */
        const refusals = (from: Job) => [
          ...wrong.map(([job, turn]) => ({ job, turn, commits: named["the last"]! })),
          ...mixed.map((list) => ({ job: a.ids.job, turn: turns.fixed, commits: named[list]! })),
          // The other job's checked edits, whole and in part.
          ...(from === a
            ? [{ job: b.ids.job, turn: turns.beas, commits: named["all of another"]! }]
            : [turns.first, turns.fixed, turns.again].map((turn) => ({
                job: a.ids.job,
                turn,
                commits: named["the first two"]!,
              }))),
        ];
        yield* Effect.forEach(
          [a, b],
          Effect.fnUntraced(function* (job) {
            for (const from of DEPTHS) {
              // So that no request waits behind what the scripts still have to pass on.
              yield* life.passed(job);
              const who = `${job.alias} ${from}`;
              const branch = job.branches[from];
              for (const each of refusals(job))
                expect(
                  yield* ask(job, from, { _tag: "propose", data: { ...each, base } }),
                  `${who} proposes ${JSON.stringify(each)}`,
                ).toMatchObject({ name: "refused", data: { why: "edit", turn: each.turn } });
              expect(yield* ours(`git for-each-ref refs/heads/${branch}`), who).toBe("");
              const own =
                job === a
                  ? { job: a.ids.job, turn: turns.first, commits: named["the first two"]! }
                  : { job: b.ids.job, turn: turns.beas, commits: named["all of another"]! };
              const opened = yield* ask(job, from, { _tag: "propose", data: { ...own, base } });
              expect(opened, who).toMatchObject({
                name: "pushed",
                data: { asker: { turn: own.turn } },
              });
              const parent = (opened as { data: { commit: string } }).data.commit;
              for (const each of refusals(job))
                expect(
                  yield* ask(job, from, { _tag: "push", data: { ...each, parent } }),
                  `${who} pushes ${JSON.stringify(each)}`,
                ).toMatchObject({ name: "refused", data: { why: "edit", turn: each.turn } });
              expect(yield* tip(branch), who).toEqual(job === a ? trees(0) : trees(4));
              if (job !== a) continue;
              // The later edit holds the first one's commits, and only what is new is named.
              const fix = {
                job: a.ids.job,
                turn: turns.again,
                commits: named["the last"]!,
                parent,
              };
              expect(yield* ask(job, from, { _tag: "push", data: fix }), who).toMatchObject({
                name: "pushed",
                data: { asker: { turn: turns.again } },
              });
              expect(yield* tip(branch), who).toEqual(trees(1));
            }
          }),
          { concurrency: "unbounded" },
        );
        // Each publish points back at the request that made its edit.
        const asked = (yield* life.outcomes).filter(({ type }) => type === "asked");
        expect(
          asked.map(({ body }) => {
            const { turn, edit } = body as { turn: string; edit: string };
            return known.find((each) => each.turn === turn)?.is.edit === edit;
          }),
        ).toEqual(Array.replicate(true, 9));

        // From here on a row does not read. Nobody can say whose an edit is, so nobody is told no.
        yield* life.ledger.append("edits/" + project, EntryId.make("later"), {
          type: "later",
          body: { _tag: "later" },
        });
        // The third job has sent nothing yet, so its scripts have nothing to pass on and each request comes to its writer at once.
        const before = (yield* life.outcomes).length;
        const late = { job: b.ids.job, turn: turns.beas, commits: named["all of another"]!, base };
        for (const from of DEPTHS)
          yield* submit(jobs.c, {
            _tag: from === "job" ? "propose" : "propose_" + from,
            data: late,
          });
        yield* eventually(
          "the three requests",
          Effect.map(
            Effect.forEach(DEPTHS, (from) => life.arrived(jobs.c, from)),
            (counts) => (counts.every((count) => count === 1) ? true : undefined),
          ),
        );
        // The host looks every 20 milliseconds.
        yield* Effect.sleep("2 seconds");
        expect((yield* life.outcomes).length).toBe(before);
      }).pipe(Effect.provide(Digest.layerWebCrypto)),
    ),
  LONG,
);

// Plants: keep only the turn's own commits in the edit of a fix; let the edit of a fix start at the commit it stands on; find by the job alone.
it.live(
  "N12 a checked fix goes on top of the edit that was published before it: its new commits alone, those of two fixes at once, or its whole line on a new branch, and never before its check",
  () =>
    really(
      Effect.gen(function* () {
        const on = yield* publishing;
        const { ours, base } = on;
        const life = yield* on.life;
        const { ask, fix, check } = life;
        const job = yield* life.start("ada");
        const accepted = Effect.fnUntraced(function* (turn: ReturnType<typeof fix>) {
          const { edit } = yield* turn;
          return edit ?? (yield* Effect.die("no edit"));
        });
        const named = ({ turn, commits }: Accepted, count: number) => ({
          job: job.ids.job,
          turn,
          commits: commits.slice(-count).map(({ commit }) => commit),
        });
        const branch = Effect.fnUntraced(function* (name: string) {
          const text = yield* ours(`git log --reverse --format=%T ${base}..refs/heads/${name}`);
          return text.trim().split("\n");
        });
        const trees = ({ commits }: Accepted) => commits.map(({ tree }) => tree);
        const commitOf = (answer: Effect.Success<ReturnType<typeof ask>>) => {
          expect(answer).toMatchObject({ name: "pushed" });
          return (answer.data as { readonly commit: string }).commit;
        };

        const first = yield* accepted(life.write(job, 2, two("ada")));
        yield* check(job, first);
        const opened = commitOf(
          yield* ask(job, "job", { _tag: "propose", data: { ...named(first, 2), base } }),
        );
        expect(yield* branch(job.branches.job)).toEqual(trees(first));

        const second = yield* accepted(fix(job, more("lemon")));
        expect(second.parent).toBe(base);
        expect(second.commits.slice(0, 2)).toEqual(first.commits);
        expect(second.commits).toHaveLength(3);
        const push = { ...named(second, 1), parent: opened };
        expect(yield* ask(job, "job", { _tag: "push", data: push })).toMatchObject({
          name: "refused",
          data: { why: "edit" },
        });
        yield* check(job, second);
        const pushed = commitOf(yield* ask(job, "job", { _tag: "push", data: push }));
        expect(yield* branch(job.branches.job)).toEqual(trees(second));

        // The first of these two is accepted, and never checked or published by itself.
        yield* accepted(fix(job, more("mint")));
        const fourth = yield* accepted(fix(job, more("honey")));
        yield* check(job, fourth);
        commitOf(
          yield* ask(job, "job", { _tag: "push", data: { ...named(fourth, 2), parent: pushed } }),
        );
        expect(yield* branch(job.branches.job)).toEqual(trees(fourth));
        commitOf(
          yield* ask(job, "inner", { _tag: "propose", data: { ...named(fourth, 5), base } }),
        );
        expect(yield* branch(job.branches.inner)).toEqual(trees(fourth));
        expect(trees(fourth)).toHaveLength(5);

        const asked = (yield* life.outcomes).filter(({ type }) => type === "asked");
        expect(asked.map(({ body }) => (body as { readonly edit: string }).edit)).toEqual(
          [first, second, fourth, fourth].map(({ request }) => request),
        );
      }).pipe(Effect.provide(Digest.layerWebCrypto)),
    ),
  LONG,
);

/** 60 tests first, then 230 files, one of them larger than a megabyte, with a file removed, one changed and an executable edited. */
const LARGE = `
mkdir -p tests src/deep/er
i=0
while [ $i -lt 60 ]; do head -c 9000 /dev/urandom | base64 > "tests/part $i.test.ts"; i=$((i+1)); done
git add -A
git commit -q -m laws -m 'Why it changed.'
i=0
while [ $i -lt 230 ]; do head -c 9000 /dev/urandom | base64 > src/deep/er/$i.ts; i=$((i+1)); done
head -c 1500000 /dev/urandom > src/picture
rm b.txt
echo two > a.txt
echo more >> run
git add -A
git commit -q -m change
`;
// Both stops are clean ones: the runner's scope closes in this process. `LocalPrograms.integration.test.ts` kills a real project between the
// check and the publish, and A3 in `Changes.integration.test.ts` kills one inside a publish.
// Plants: keep no ref for an accepted edit; give the hosts' Git the 1 megabyte limit for a file that `ci` had.
it.live(
  "N12 whole: a large edit is written, checked and published with the project stopped between the check and the publish and in the middle of the publish, and with Git's own clean-up each time, and the branch then holds exactly the accepted files",
  () =>
    really(
      Effect.gen(function* () {
        const on = yield* publishing;
        const { ours, base } = on;
        const clean = ours("git gc -q --prune=now");
        const { job, turn, edit } = yield* Effect.scoped(
          Effect.gen(function* () {
            const { start, write, check } = yield* on.life;
            const job = yield* start("ada");
            const { turn, edit } = yield* write(job, 2, LARGE);
            if (!edit) return yield* Effect.die("no edit");
            yield* check(job, edit);
            return { job, turn, edit };
          }),
        );
        yield* on.forget(job.ids.job);
        yield* clean;
        const sizes = yield* ours(
          `git diff-tree -r --no-renames --diff-filter=AM ${base} ${edit.tree} | cut -d' ' -f4 | git cat-file --batch-check='%(objectsize)'`,
        );
        const bytes = sizes.trim().split("\n").map(Number);
        expect(bytes).toHaveLength(293);
        expect(bytes.reduce((sum, size) => sum + size, 0)).toBeGreaterThan(5_000_000);
        // One file that the smaller of the two old limits did not take.
        expect(Math.max(...bytes)).toBeGreaterThan(1_000_000);
        expect(Math.max(...bytes)).toBeLessThan(gitSettings.limits.blob);

        const branch = `refs/heads/${job.branches.inner}`;
        const data = {
          job: job.ids.job,
          turn,
          base,
          commits: edit.commits.map(({ commit }) => commit),
        };
        expect(JSON.stringify(data).length).toBeLessThan(1000);
        const answered = (rows: Effect.Success<Life["outcomes"]>) =>
          rows.filter(({ type }) => type === "answered").map(({ body }) => body);
        // From a step inside the job, as the script that lands a ticket will ask.
        const halfway = yield* Effect.scoped(
          Effect.gen(function* () {
            const life = yield* on.life;
            yield* life.submit(job, { _tag: "propose_inner", data });
            yield* eventually(
              "the first commit",
              Effect.map(ours(`git for-each-ref ${branch}`), (text) => text || undefined),
            );
            return answered(yield* life.outcomes);
          }),
        );
        // It stopped after its first commit, with nothing said.
        expect(halfway).toEqual([]);
        expect((yield* ours(`git rev-list ${base}..${branch}`)).trim().split("\n")).toHaveLength(1);
        yield* clean;

        const life = yield* on.life;
        const [end] = yield* eventually(
          "the answer",
          Effect.map(life.outcomes, (rows) => {
            const all = answered(rows);
            return all.length ? all : undefined;
          }),
        );
        const head = (yield* ours(`git rev-parse ${branch}`)).trim();
        expect(end).toMatchObject({ answer: { _tag: "pushed", commit: head, patchSet: 1 } });
        expect(yield* ours(`git log --reverse --format='%T %P' ${base}..${branch}`)).toBe(
          [
            `${edit.commits[0]!.tree} ${base}`,
            `${edit.commits[1]!.tree} ${(yield* ours(`git rev-parse ${branch}~1`)).trim()}`,
            "",
          ].join("\n"),
        );
        expect(yield* ours(`git log --reverse --format=%B ${base}..${branch}`)).toBe(
          yield* ours(`git log --reverse --format=%B ${base}..${edit.commits[1]!.commit}`),
        );
        expect(yield* ours(`git diff --stat ${edit.commits[1]!.commit} ${branch}`)).toBe("");
        yield* ours(`git fsck --strict --no-dangling`);
        // One answer, also after some more looks.
        yield* Effect.sleep("1 second");
        expect(answered(yield* life.outcomes)).toHaveLength(1);
      }).pipe(Effect.provide(Digest.layerWebCrypto)),
    ),
  LONG,
);
