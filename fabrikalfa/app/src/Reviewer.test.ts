// The real reviewer between the agents' side and the project's: V11b, V12c, V21 and V22 of ticket 3842, and whom a review is for.
import { expect, it } from "@effect/vitest";
import * as Agent from "@kalfa/agents/program";
import { Ledger } from "@kalfa/ledger";
import { Process, Program } from "@kalfa/program";
import { ProcessLedger } from "@kalfa/program/ledger";
import { Effect, Exit, Option } from "effect";
import { Digest } from "effect/crypto";

import {
  type Heard,
  by,
  job,
  starts,
  type Status,
  type World,
  world,
} from "./Reviewer.test-support.ts";
import { endOf, isPaid, type Said } from "./ReviewRows.ts";
import {
  breakText,
  briefs,
  broken,
  changed,
  later,
  roles,
  texts,
  versionOf,
} from "./RoleBriefs.test-support.ts";

// ---- V11b: how a turn ends

const reasons = ["end_turn", "max_tokens", "max_turn_requests", "refusal", "cancelled"] as const;
const approved = "# Verdict: approved";
/** What the agents' side can say, by a name of its own. `nobody` is no such session. */
const heard = {
  nothing: undefined,
  nobody: "nobody",
  malformed: { how: "malformed" },
  stuck: { how: "stuck" },
  refused: { how: "refused" },
  approved: { how: "ended", reason: "end_turn", text: approved, whole: true },
  changes: {
    how: "ended",
    reason: "end_turn",
    text: "# Verdict: changes\n\n## Note\n\nToo cold.",
    whole: true,
  },
  another: { how: "ended", reason: "end_turn", text: "Fine.\n" + approved, whole: true },
  blank: { how: "ended", reason: "end_turn", text: " \n", whole: true },
  "not whole": { how: "ended", reason: "end_turn", text: approved, whole: false },
  max_tokens: { how: "ended", reason: "max_tokens", text: approved, whole: true },
  max_turn_requests: { how: "ended", reason: "max_turn_requests", text: approved, whole: true },
  refusal: { how: "ended", reason: "refusal", text: approved, whole: true },
  cancelled: { how: "ended", reason: "cancelled", text: approved, whole: true },
} as const satisfies Record<string, Heard | "nobody">;
type Reason = Extract<Heard, { readonly how: "ended" }>["reason"];
// Every reason a turn can stop for is in the table.
const _: Exclude<Reason, (typeof reasons)[number]> extends never ? true : false = true;
void _;
type No = Extract<NonNullable<Status>, { readonly _tag: "no" }>["why"];
const nos = {
  ended: "start",
  lost: "ticket",
  changed: "changed",
  payer: "start",
  over: "cut",
  access: "payer",
} as const satisfies Record<No, string>;
const wait = { _tag: "wait", why: "spent", line: "", after: {} } as unknown as NonNullable<Status>;
/** Every answer about the money, and why the turn was refused when its asker is there. */
const statuses: readonly { name: string; status: Status; live: string }[] = [
  { name: "nothing", status: undefined, live: "start" },
  { name: "wait", status: wait, live: "start" },
  { name: "ready", status: { _tag: "ready" }, live: "start" },
  { name: "started, yes", status: { _tag: "started", again: { _tag: "yes" } }, live: "start" },
  { name: "started, wait", status: { _tag: "started", again: wait } as Status, live: "start" },
  ...Object.entries(nos).flatMap(([why, live]) => {
    const no = { _tag: "no", why: why as No } as const;
    return [
      { name: "no " + why, status: no, live },
      { name: "started, no " + why, status: { _tag: "started", again: no } as const, live },
    ];
  }),
];
const none = (why: string, began?: string) => ({ _tag: "none", why, ...(began && { began }) });
/** The answer of the table, and whether somebody may have paid. */
const answers: Readonly<
  Record<Exclude<keyof typeof heard, "refused">, readonly [unknown, boolean | undefined]>
> = {
  nothing: [undefined, undefined],
  nobody: [none("cut"), true],
  malformed: [none("unclear"), true],
  stuck: [none("cut"), true],
  approved: [{ _tag: "approved" }, true],
  changes: [{ _tag: "changes", notes: ["Too cold."] }, true],
  another: [none("unclear", "Fine."), true],
  blank: [none("unclear"), true],
  "not whole": [none("unclear"), true],
  max_tokens: [none("stopped"), true],
  max_turn_requests: [none("stopped"), true],
  refusal: [none("stopped"), true],
  cancelled: [none("stopped"), true],
};
const refusedFor = (
  asker: "Live" | "Lost" | "Gone",
  { name, live }: (typeof statuses)[number],
): string => {
  // Nobody is told about the money of a step that is over.
  if (asker === "Gone") return "start";
  if (asker === "Lost" && (name === "nothing" || name.endsWith("access"))) return "asker";
  return live;
};

// Plants: read a text that is not whole; take a refused turn for a cut one; ask as whoever joined; leave the asker's own access out.
it.effect.each(Object.keys(heard) as (keyof typeof heard)[])(
  "V11b a turn that says %s has its one answer, whatever the money, the asker and whoever asks",
  (what) =>
    Effect.gen(function* () {
      const w = yield* world;
      const [commit] = w.commits;
      yield* w.life((reviewer) =>
        Effect.gen(function* () {
          yield* w.review(reviewer, "first", commit, { until: "asked" });
          const turn = (yield* w.rows).turnOf("first")!;
          const said = heard[what];
          if (said === "nobody") w.script.start = starts.again;
          w.end(turn.reference, said === "nobody" ? undefined : said);
          for (const status of statuses)
            for (const asker of ["Live", "Lost", "Gone"] as const)
              for (const who of ["first", "joined"] as const) {
                w.script.status = status.status;
                w.steps.get("first")!.asker = asker;
                const { step } = w.step(who, commit, ["ada"]);
                const found = (yield* reviewer
                  .said(turn)
                  .pipe(Effect.provideService(ProcessLedger.Recipient, step))) as Said | undefined;
                const [answer, paid] =
                  what === "refused"
                    ? [none(refusedFor(asker, status)), refusedFor(asker, status) === "cut"]
                    : answers[what];
                const at = [status.name, asker, who].join(", ");
                expect([at, found]).toEqual([at, answer]);
                expect(found && isPaid(endOf(turn, found))).toBe(paid);
              }
        }),
      );
    }),
);

// Plants: end a turn that nobody can say about now; take a changed ask for one to look at again.
it.effect.each([
  { reason: "unavailable", waits: true },
  { reason: "ended", waits: true },
  { reason: "invalid", waits: false },
  { reason: "denied", waits: false },
  { reason: "changed", waits: false },
] as const)("V11b the project's $reason to the money: waits $waits", ({ reason, waits }) =>
  Effect.gen(function* () {
    const w = yield* world;
    yield* w.life((reviewer) =>
      Effect.gen(function* () {
        w.script.asks = reason;
        const run = w.review(reviewer, "r1", w.commits[1]);
        if (!waits) {
          expect(yield* run).toMatchObject({ _tag: "failed", why: "start" });
          expect(w.ran()).toEqual([]);
          return;
        }
        expect(Exit.isFailure(yield* Effect.exit(run))).toBe(true);
        expect((yield* w.rows).endOf((yield* w.rows).turnOf("r1")!)).toBeUndefined();
        w.script.asks = undefined;
        expect(yield* w.review(reviewer, "r1", w.commits[1])).toMatchObject({ _tag: "verdict" });
      }),
    );
  }),
);

// ---- V12c: which conversation

const sessionOf = (w: World, n: number) => w.ran().at(n)!.origin;
/** What the last turn said, and that says nothing against its conversation. */
const fine = {
  "gave a verdict": heard.approved,
  "asked for changes": heard.changes,
  "gave no clear one": heard.another,
  "stopped early": heard.max_tokens,
  "was malformed": heard.malformed,
} as const;
type Before = (w: World) => Effect.Effect<unknown, unknown>;
const one =
  (said: NonNullable<Heard> = heard.approved): Before =>
  (w) =>
    w.life((reviewer) => {
      w.script.says = () => said;
      return w.review(reviewer, "r1", w.commits[0]);
    });
const after =
  (said: NonNullable<Heard>, more: (w: World) => Effect.Effect<unknown, unknown>): Before =>
  (w) =>
    Effect.andThen(one(said)(w), more(w));
const does = (run: (w: World) => void) => (w: World) => Effect.sync(() => run(w));
const cases: readonly { what: string; before: Before; is: "same" | "fresh" }[] = [
  ...Object.entries(fine).map(([name, said]) => ({
    what: "the last turn " + name,
    before: one(said),
    is: "same" as const,
  })),
  {
    what: "the project started again and the agents ran on",
    before: after(
      heard.approved,
      does((w) => w.restart("apart")),
    ),
    is: "same",
  },
  {
    what: "the computer started again and the conversation is closed",
    before: after(
      heard.approved,
      does((w) => w.restart("together")),
    ),
    is: "same",
  },
  {
    what: "a later turn never left, since the ticket changed",
    before: after(heard.approved, (w) =>
      w.life((reviewer) =>
        Effect.gen(function* () {
          yield* w.review(reviewer, "r2", w.commits[1], { until: "taken" });
          const turn = (yield* w.rows).turnOf("r2")!;
          yield* w.save(endOf(turn, { _tag: "none", why: "changed" }));
        }),
      ),
    ),
    is: "same",
  },
  {
    what: "a later turn was refused for its payer",
    before: after(heard.approved, (w) =>
      w.life((reviewer) => {
        w.script.says = () => heard.refused;
        w.script.status = { _tag: "no", why: "access" };
        return w.review(reviewer, "r2", w.commits[1]);
      }),
    ),
    is: "same",
  },
  { what: "the last turn was cut off", before: one(heard.stuck), is: "fresh" },
  {
    what: "the conversation does not open again",
    before: after(
      heard.approved,
      does((w) => (w.script.resumes = false)),
    ),
    is: "fresh",
  },
  {
    what: "there is no such conversation any more",
    before: after(
      heard.approved,
      does((w) => (w.script.resumes = "none")),
    ),
    is: "fresh",
  },
  {
    what: "the last fill was refused",
    before: after(heard.approved, (w) =>
      w.life((reviewer) =>
        Effect.gen(function* () {
          w.script.refuseFill = true;
          expect(yield* w.review(reviewer, "r2", w.commits[1])).toMatchObject({
            _tag: "failed",
            why: "start",
          });
          w.script.refuseFill = false;
        }),
      ),
    ),
    is: "fresh",
  },
  {
    what: "the agent was summoned again",
    before: after(
      heard.approved,
      does((w) => (w.script.start = starts.again)),
    ),
    is: "fresh",
  },
  {
    what: "a turn was sent, and its step ended before it did",
    before: after(heard.approved, (w) =>
      w.life((reviewer) =>
        Effect.gen(function* () {
          yield* w.review(reviewer, "r2", w.commits[1], { until: "sent" });
          w.steps.get("r2")!.asker = "Gone";
        }),
      ),
    ),
    is: "fresh",
  },
];
// Plants: always a fresh one; never a fresh one; read the last end alone when a later turn was refused.
it.effect.each(cases)("V12c $is conversation when $what", ({ before, is }) =>
  Effect.gen(function* () {
    const w = yield* world;
    const [, , third] = w.commits;
    yield* before(w);
    w.script.says = () => heard.approved;
    const first = sessionOf(w, 0);
    const resumes = w.script.resumes;
    const end = yield* w.life((reviewer) =>
      Effect.gen(function* () {
        yield* w.review(reviewer, "last", third, { until: "asked" });
        w.script.resumes = is === "same" ? resumes : true;
        return yield* w.review(reviewer, "last", third);
      }),
    );
    expect(end).toMatchObject({ _tag: "verdict", answer: { _tag: "approved" } });
    const last = sessionOf(w, -1);
    expect(first.work).toMatchObject({ role: "reviewer", job, room: "shared", starter: "ada" });
    expect(Agent.key(last) === Agent.key(first) ? "same" : "fresh").toBe(is);
    expect(w.ran().at(-1)!.read).toBe(third);
    // No earlier session of this job has the name of a fresh one, whatever start it is of.
    if (is === "fresh" && last.start === first.start)
      expect(last.work.job).toBe(job + "/" + (yield* w.rows).all.length);
    expect(w.faults).toEqual([]);
  }),
);

// Plants: look at the turns of this person alone; wait for a turn whose step is over; wait for one that was never sent.
it.effect.each(["ada", "bob"] as const)(
  "V12c a review by %s waits for each turn of this agent in this job that somebody still brings to its end",
  (who) =>
    Effect.gen(function* () {
      const w = yield* world;
      const [one, two, three] = w.commits;
      yield* w.life((reviewer) =>
        Effect.gen(function* () {
          yield* w.review(reviewer, "r1", one, { until: "asked" });
          const next = (id: string) =>
            Effect.exit(w.review(reviewer, id, three, { people: [who], until: "asked" }));
          expect(Exit.isSuccess(yield* next("before"))).toBe(true);
          yield* w.review(reviewer, "r1", two, { until: "sent" });
          const issued = w.turns.size;
          expect(Exit.hasDies(yield* next("during"))).toBe(true);
          expect(w.turns.size).toBe(issued);
          w.steps.get("r1")!.asker = "Gone";
          expect(Exit.isSuccess(yield* next("after"))).toBe(true);
        }),
      );
    }),
);
// Plant: look at the conversation only when it is picked.
it.effect(
  "V12c a turn whose conversation was cut off since it picked it cannot start, with no prompt sent and nothing filled",
  () =>
    Effect.gen(function* () {
      const w = yield* world;
      const [one, two, three] = w.commits;
      yield* w.life((reviewer) =>
        Effect.gen(function* () {
          yield* w.review(reviewer, "r1", one);
          yield* w.review(reviewer, "r2", two, { until: "asked" });
          yield* w.review(reviewer, "r3", three, { until: "asked" });
          w.script.says = () => heard.stuck;
          expect(yield* w.review(reviewer, "r2", two)).toMatchObject({ why: "cut" });
          w.script.says = () => heard.approved;
          w.calls.length = 0;
          expect(yield* w.review(reviewer, "r3", three)).toMatchObject({ why: "start" });
          expect(w.calls).not.toContain("empty");
          const turn = (yield* w.rows).turnOf("r3")!;
          expect(w.turns.get(turn.reference)!.sent).toBe(false);
          // The next one is asked for in a fresh one.
          expect(yield* w.review(reviewer, "r4", three)).toMatchObject({ _tag: "verdict" });
        }),
      );
      expect(w.faults).toEqual([]);
    }),
);
// Plant: ask again for ever.
it.effect(
  "V12c an agent that stops before its prompt is made could not start, and nothing is asked",
  () =>
    Effect.gen(function* () {
      const w = yield* world;
      yield* w.life((reviewer) =>
        Effect.gen(function* () {
          const found = yield* reviewer.find(by(starts.first), job, w.boundOf("r1", w.commits[1]));
          w.script.start = starts.again;
          const at = w.step("r1", w.commits[1], ["ada"]);
          // The brief that the job took, so the agent is the only thing that is missing.
          const asked = w.about(w.commits[1]);
          const no = yield* reviewer
            .issue(["review", "v", Program.DeliveryId.make("r1"), w.messageOf(at)], found, {
              ...asked,
              basis: { ...asked.basis, brief: found.brief },
            })
            .pipe(Effect.flip, Effect.provideService(ProcessLedger.Recipient, at.step));
          expect(no).toEqual({ _tag: "Refused", why: "start" });
          expect(w.turns.size).toBe(0);
        }),
      );
    }),
);

// ---- V22: whose reviewer, and whose conversation

// Plants: take the name alone; take whichever agent the other side gives.
it.effect("V22 `--by` means the process it named, and never whoever has that name", () =>
  Effect.gen(function* () {
    const w = yield* world;
    yield* w.life((reviewer) =>
      Effect.gen(function* () {
        const bound = w.boundOf("r1", w.commits[0]);
        const find = (who: ReturnType<typeof by>) => Effect.exit(reviewer.find(who, job, bound));
        const no = Exit.fail({ _tag: "NoReviewer" });
        expect(yield* find(by(starts.first))).toMatchObject({
          _tag: "Success",
          value: { origin: { start: starts.first }, brief: reviewed },
        });
        expect(yield* find(by(null))).toEqual(no);
        expect(yield* find(by(starts.again))).toEqual(no);
        // An agents' side that goes by the name.
        const agent = yield* Effect.map(
          reviewer.find(by(starts.first), job, w.boundOf("r1", w.commits[1])),
          (one) => one.agent,
        );
        w.findBy(({ name }) =>
          name === agent.name
            ? Effect.succeed({ agent, origin: { start: starts.first, caller: "caller" } })
            : Effect.fail({ _tag: "NoReviewer" }),
        );
        expect(yield* find(by(starts.again))).toEqual(no);
        expect(yield* find(by(null))).toEqual(no);
      }),
    );
  }),
);

// Plants: take the last sender; look at the job's last turn, whoever it was for.
it.effect(
  "V22 a review is for the first person behind its request, and each person keeps a conversation of their own",
  () =>
    Effect.gen(function* () {
      const w = yield* world;
      const [one, two, three, four] = w.commits;
      yield* w.life((reviewer) =>
        Effect.gen(function* () {
          // The first one is cut off, so the next conversation of that person has another name.
          w.script.says = (commit) => (commit === one ? heard.stuck : heard.approved);
          yield* w.review(reviewer, "r1", one, { people: ["ada", "bob"] });
          yield* w.review(reviewer, "r2", two, { people: ["bob", "ada"] });
          yield* w.review(reviewer, "r3", three, { people: ["ada"] });
          yield* w.review(reviewer, "r4", four, { people: ["bob"] });
        }),
      );
      const all = w.ran().map(({ origin }) => origin);
      expect(all.map(({ work }) => work.starter)).toEqual(["ada", "bob", "ada", "bob"]);
      expect(all[2]!.work.job).toBe(job + "/3");
      expect(Agent.key(all[3]!)).toBe(Agent.key(all[1]!));
      expect(w.faults).toEqual([]);
    }),
);

// Plant: ask without the commit.
it.effect(
  "V22 the money is asked for this commit of this ticket, once, by the step's own request",
  () =>
    Effect.gen(function* () {
      const w = yield* world;
      const [, commit] = w.commits;
      yield* w.life((reviewer) => w.review(reviewer, "r1", commit, { until: "taken" }));
      yield* w.life((reviewer) => w.review(reviewer, "r1", commit));
      const turn = (yield* w.rows).turnOf("r1")!;
      expect(w.steps.get("r1")!.asked).toEqual([
        {
          reference: turn.reference,
          agent: turn.agent,
          reservation: 1,
          work: JSON.stringify({ ticket: 7, kind: "land" }),
          about: JSON.stringify({ ticket: 7, revision: 3, roleBrief: reviewed, commit }),
        },
      ]);
    }),
);

// ---- V23: the reviewer's brief

const reviewed = versionOf(texts.reviewer);
// Plants: keep the brief under the job that holds the ticket; take the build's own; ask, or pay, without the version; put the words back in the prompt.
it.effect(
  "V23 each review of a job works by the reviewer brief that the outermost job took, whatever is built since, and the next job takes the new one",
  () =>
    Effect.gen(function* () {
      const w = yield* world;
      const [one, two, three, four] = w.commits;
      const builds = [
        ["r1", one, briefs, texts.reviewer],
        ["r2", two, changed, texts.reviewer],
        ["r3", three, broken("reviewer", "missing"), texts.reviewer],
        ["r4", four, changed, later.reviewer],
      ] as const;
      for (const [request, commit, build, text] of builds) {
        w.script.briefs = build;
        if (request === "r4") {
          w.script.outer = Process.Id.make("00000000-0000-4000-8000-000000000018");
          // Another job's agent works in a session of its own, so the start is another too.
          w.script.start = starts.again;
        }
        expect(yield* w.life((reviewer) => w.review(reviewer, request, commit))).toMatchObject({
          _tag: "verdict",
        });
        const version = versionOf(text);
        const turn = (yield* w.rows).turnOf(request)!;
        expect(turn.basis.brief, request).toBe(version);
        const { origin, text: prompt } = w.turns.get(turn.reference)!;
        // B9: its session is told what it is, so the prompt is the task alone.
        expect(prompt.startsWith("# Your task\n\n"), request).toBe(true);
        for (const words of [texts, later])
          expect(prompt, request).not.toContain(words.reviewer.trim());
        const [asked] = w.steps.get(request)!.asked as { about: string }[];
        expect(JSON.parse(asked!.about), request).toMatchObject({ roleBrief: version, commit });
        const files = yield* w.files
          .of(origin)
          .pipe(Effect.provideService(Ledger, w.ledger), Effect.provide(Digest.layerWebCrypto));
        expect(Option.getOrThrow(files), request).toMatchObject({ roleBrief: version });
        const told = yield* w.files
          .briefOf(origin)
          .pipe(Effect.provideService(Ledger, w.ledger), Effect.provide(Digest.layerWebCrypto));
        expect(told, request).toEqual(Option.some(text));
      }
      expect(w.faults).toEqual([]);
    }),
);

// Plants: find the agent and leave the brief for later; name the reviewer for each role.
it.effect.each(
  roles.flatMap((role) =>
    (["missing", "blank", "encoding"] as const).map((how) => ({ role, how })),
  ),
)(
  "V23 a build whose $role brief is $how stops a review before anything is asked, and a good one goes on",
  ({ role, how }) =>
    Effect.gen(function* () {
      const w = yield* world;
      const [commit] = w.commits;
      w.script.briefs = broken(role, how);
      const no = yield* Effect.exit(w.life((reviewer) => w.review(reviewer, "r1", commit)));
      expect(no).toMatchObject(Exit.fail({ _tag: "NoRoleBrief", role }));
      expect([w.turns.size, w.steps.get("r1")!.asked, (yield* w.rows).all]).toEqual([0, [], []]);
      w.script.briefs = briefs;
      expect(yield* w.life((reviewer) => w.review(reviewer, "r1", commit))).toMatchObject({
        _tag: "verdict",
      });
    }),
);

// Plants: treat a broken text as an outage, so the review waits for ever.
it.effect(
  "B10 a reviewer's brief whose saved text does not fit stops a review before anything is asked",
  () =>
    Effect.gen(function* () {
      const w = yield* world;
      yield* breakText(w.files, texts.reviewer).pipe(Effect.provideService(Ledger, w.ledger));
      const no = yield* Effect.exit(w.life((reviewer) => w.review(reviewer, "r1", w.commits[0])));
      expect(no).toMatchObject(Exit.fail({ _tag: "NoRoleBrief", role: "reviewer" }));
      expect([w.turns.size, w.steps.get("r1")!.asked, (yield* w.rows).all]).toEqual([0, [], []]);
    }),
);

// ---- V21: no fill in a running turn, and none after `sent`

interface Shape {
  readonly reviews: 1 | 2;
  readonly how: "apart" | "together";
}
/** One review that is over, then one or two of other commits at once, stopped at one call of a life and taken up again in the next. */
const stopped = Effect.fnUntraced(function* (
  { reviews, how }: Shape,
  at: number,
  when: "before" | "after",
) {
  const w = yield* world;
  const [one, ...others] = w.commits;
  yield* w.life((reviewer) => w.review(reviewer, "r1", one));
  const next = others.slice(0, reviews);
  const run = w.life((reviewer) =>
    Effect.forEach(next, (commit, n) => w.review(reviewer, "next" + n, commit), {
      concurrency: "unbounded",
    }),
  );
  const hit = yield* w.stopAt(at, when);
  const isStopped = yield* Effect.raceFirst(Effect.as(run, false), Effect.as(hit, true));
  const calls = w.calls.length;
  if (isStopped) w.restart(how);
  const ends = yield* run;
  const name = JSON.stringify({ reviews, how, at, when });
  expect([name, w.faults]).toEqual([name, []]);
  // Each turn that ran found its own commit, and no request had two.
  const reads = w.ran().map(({ read }) => read);
  expect([name, new Set(reads).size]).toEqual([name, reads.length]);
  const all = yield* w.rows;
  for (const [n, commit] of next.entries()) {
    const end = ends[n]!;
    const turn = all.turnOf("next" + n)!;
    const found = w.turns.get(turn.reference)!;
    if (end._tag === "verdict") expect([name, found.read]).toEqual([name, commit]);
    // Only a computer that went down with its agents cuts a turn off, and only behind one of those can another not start.
    else {
      const cut = [...w.turns.values()].filter(({ end }) => end?.how === "stuck");
      expect([name, cut.length > 0]).toEqual([name, true]);
      if (end.why === "cut") expect([name, cut]).toEqual([name, expect.arrayContaining([found])]);
      expect([name, isStopped && how, ["cut", "start"]]).toEqual([
        name,
        "together",
        expect.arrayContaining([end.why]),
      ]);
    }
  }
  return { isStopped, calls };
});
// Plants: save the row before the fill; drop the lock; take a turn that is saved and not sent for one that is over; take a saved end for it.
it.effect.each<Shape>([
  { reviews: 1, how: "apart" },
  { reviews: 1, how: "together" },
  { reviews: 2, how: "apart" },
  { reviews: 2, how: "together" },
])(
  "V21 no fill meets a running turn, and none comes after `sent`: $reviews at once, the agents $how, a stop at each call",
  (shape) =>
    Effect.gen(function* () {
      let points = 0;
      for (let at = 1; ; at++) {
        const { isStopped } = yield* stopped(shape, at, "before");
        if (!isStopped) break;
        yield* stopped(shape, at, "after");
        points = at;
      }
      expect(points).toBeGreaterThan(20);
    }),
  120_000,
);

// Plants: take each saved end for the end of the turn; say yes for a turn without a `sent` row.
it.effect(
  "V21 the folder waits for a turn that runs on after its review ended, and for one that may still be sent",
  () =>
    Effect.gen(function* () {
      const w = yield* world;
      const [one, two, three] = w.commits;
      yield* w.life((reviewer) =>
        Effect.gen(function* () {
          yield* w.review(reviewer, "r1", one);
          // Two that started together, so both picked the same conversation. The first has its folder and no `sent` row.
          yield* w.review(reviewer, "r2", two, { until: "asked" });
          yield* w.review(reviewer, "r3", three, { until: "asked" });
          yield* w.review(reviewer, "r2", two, { until: "taken" });
          const again = (id: string, commit: (typeof w.commits)[number]) =>
            Effect.exit(w.review(reviewer, id, commit, { until: "taken" }));
          expect(Exit.hasDies(yield* again("r3", three))).toBe(true);
          w.script.looks = Infinity;
          yield* w.review(reviewer, "r2", two, { until: "sent" });
          // Its asker lost the room, so its review is over for the project. The agent still works in the folder.
          const turn = (yield* w.rows).turnOf("r2")!;
          w.turns.get(turn.reference)!.looks = Infinity;
          yield* w.save(endOf(turn, { _tag: "none", why: "stopped" }));
          expect(Exit.hasDies(yield* again("r3", three))).toBe(true);
          w.end(turn.reference, heard.approved);
          expect(yield* w.review(reviewer, "r3", three)).toMatchObject({ _tag: "verdict" });
        }),
      );
      expect(w.ran().map(({ read }) => read)).toEqual([one, two, three]);
      expect(w.faults).toEqual([]);
    }),
);
