import { createHash } from "node:crypto";

import { expect, it } from "@effect/vitest";
import { Ledger } from "@kalfa/ledger";
import { runsFor } from "@kalfa/quality/vitest";
import { Effect, Logger, Schema } from "effect";

import { proof, verified } from "./Criteria.test-support.ts";
import {
  contents,
  drawn,
  ended,
  Holds,
  type Life,
  planText,
  play,
  points,
  question,
  questionText,
  rooms,
  scene,
} from "./Planning.test-support.ts";
import {
  breakText,
  briefs,
  broken,
  documents,
  later,
  roles,
  texts,
  versionOf,
} from "./RoleBriefs.test-support.ts";
import { roleBriefs } from "./RoleBriefs.ts";

const depth = { arbitrary: { runs: runsFor({ fast: 3, full: 10 }) } };
type Begun = Effect.Success<ReturnType<Effect.Success<ReturnType<typeof scene>>["begin"]>>;
const nothing = { turns: 0, messages: 0, ran: 0, parts: 0, plans: 0 };
const once = { turns: 1, messages: 1, ran: 1, parts: 2, plans: 1 };
const blocked = (why: string) => ({ _tag: "blocked", why });
const textOf = (brief: Begun["brief"]) => brief.plan?.parts.map(({ text }) => text).join("");
const reword = (at: Life, ticket = 1) =>
  at.tickets.edit("reword", {
    _tag: "reword",
    ticket,
    criterion: 1,
    opening: 1,
    version: 1,
    words: "Other words",
  });

// Plants: send the prompt before `asked` is saved; make a new reference on a repeat; let a second `prepare` ask again.
it.effect.prop(
  "C1 one request buys one turn, one message and one plan, wherever the computer stops, and twice",
  { first: Schema.Literals(points), second: Schema.Literals(points) },
  ({ second }) =>
    Effect.forEach(
      points,
      (first) =>
        Effect.gen(function* () {
          const place = yield* scene();
          const { at, job, brief } = yield* place.begin(first);
          at.planner.state.says = ended(planText());
          const letter = yield* at.prepare(job, brief);
          yield* at.until(at.isDown);
          expect([first, at.isDown()]).toEqual([first, true]);
          yield* at.crash;
          const next = yield* place.life(second);
          next.planner.state.says = ended(planText());
          yield* next.prepare(job, brief, letter);
          yield* next.until(() => next.isDown() || next.outcome(letter) !== undefined);
          yield* next.crash;
          const last = yield* place.life();
          last.planner.state.says = ended(planText());
          yield* last.prepare(job, brief, letter);
          // The program sends the same use again until it is answered.
          yield* last.prepare(job, brief, letter);
          const outcome = yield* last.finish(letter);
          expect([first, second, outcome]).toMatchObject([first, second, { _tag: "ready" }]);
          expect([first, second, yield* last.counts]).toEqual([first, second, once]);
          const now = yield* last.tickets.brief(1);
          expect(textOf(now)).toBe(planText());
          expect(outcome).toMatchObject({ brief: now, plan: now.plan });
          // Another request of the same job buys nothing.
          const more = yield* last.prepare(job, now);
          expect(yield* last.finish(more)).toEqual(blocked("repeated"));
          expect(yield* last.counts).toEqual(once);
        }).pipe(play),
      { discard: true },
    ),
  depth,
);

// Plant: look after one use twice at a time.
it.effect("C1 the same use handed over twice at once is one request with one answer", () =>
  Effect.gen(function* () {
    const place = yield* scene();
    const { at, job, brief } = yield* place.begin();
    at.planner.state.says = ended(planText());
    const letter = yield* at.prepare(job, brief);
    yield* at.prepare(job, brief, letter);
    expect(yield* at.finish(letter)).toMatchObject({ _tag: "ready" });
    yield* at.until(() => false, 3);
    expect(place.told).toHaveLength(1);
    expect(yield* at.counts).toEqual(once);
  }).pipe(play),
);

// Plant: look for the job's earlier turn before the reads only, and not as `asked` is saved.
it.effect("C1 two requests of one job at once buy one turn", () =>
  Effect.gen(function* () {
    const place = yield* scene();
    const { at, job, brief } = yield* place.begin();
    at.planner.state.says = ended(planText());
    const letters = [yield* at.prepare(job, brief), yield* at.prepare(job, brief)];
    yield* at.until(() => letters.every((letter) => at.outcome(letter) !== undefined));
    expect(yield* at.counts).toEqual(once);
    expect(yield* at.rows("asked")).toHaveLength(1);
    const outcomes = letters.map((letter) => at.outcome(letter));
    expect(outcomes).toContainEqual(blocked("repeated"));
    expect(outcomes).toContainEqual(expect.objectContaining({ _tag: "ready" }));
  }).pipe(play),
);

// Plants: as `asked` is saved, look for the earlier turn alone; skip the words; skip the reservation; pay for a stopped step.
it.effect("C1 whatever changes before the turn is saved, nothing is paid", () =>
  Effect.gen(function* () {
    const cases = {
      changed: ({ at }: Begun) => reword(at),
      lost: ({ at, job }: Begun) => at.end(job),
      "lost by a stop": ({ at, job }: Begun) => at.halt(job),
    };
    for (const [name, change] of Object.entries(cases))
      yield* Effect.gen(function* () {
        const place = yield* scene();
        const begun = yield* place.begin();
        const { at, job, brief } = begun;
        at.planner.state.says = ended(planText());
        place.law.after.set("issue", change(begun));
        const outcome = yield* at.finish(yield* at.prepare(job, brief));
        expect([name, outcome]).toEqual([name, blocked(name.split(" ")[0]!)]);
        expect([name, yield* at.counts]).toEqual([name, nothing]);
      }).pipe(play);
  }),
);

// Plants: pay for a paused step; publish for a paused step; end the request on a pause.
it.effect("C1 a paused step pays nothing and publishes nothing until it goes on", () =>
  Effect.forEach(["issue", "answered"], (moment) =>
    Effect.gen(function* () {
      const place = yield* scene();
      const { at, job, brief } = yield* place.begin();
      at.planner.state.says = ended(planText());
      place.law.after.set(moment, at.control(job, "pause"));
      const letter = yield* at.prepare(job, brief);
      yield* at.until(() => at.passed.includes(moment));
      yield* at.until(() => false, 4);
      const paid = moment === "issue" ? nothing : { ...once, parts: 0, plans: 0 };
      expect([moment, yield* at.counts]).toEqual([moment, paid]);
      expect([moment, at.outcome(letter), yield* at.rows("planned")]).toEqual([
        moment,
        undefined,
        [],
      ]);
      yield* at.control(job, "resume");
      expect(yield* at.finish(letter)).toMatchObject({ _tag: "ready" });
      expect([moment, yield* at.counts]).toEqual([moment, once]);
    }).pipe(play),
  ),
);

// Plants: publish for a stopped step; save a pick for a stopped step.
it.effect("C3 a stopped step publishes nothing and keeps no pick", () =>
  Effect.gen(function* () {
    yield* Effect.gen(function* () {
      const place = yield* scene();
      const { at, job, brief } = yield* place.begin();
      at.planner.state.says = ended(planText());
      place.law.after.set("answered", at.halt(job));
      expect(yield* at.finish(yield* at.prepare(job, brief))).toEqual(blocked("lost"));
      expect(yield* at.counts).toEqual({ ...once, parts: 0, plans: 0 });
    }).pipe(play);
    yield* Effect.gen(function* () {
      const place = yield* scene();
      const { at, job, letter } = yield* begun(place);
      yield* at.halt(job);
      expect((yield* at.answer(job, letter.id, "support")).answer).toEqual(blocked("lost"));
      expect(yield* at.rows("chosen")).toEqual([]);
    }).pipe(play);
  }),
);

// Plants: pay for a message of another kind; pay for other words than the saved ones.
it.effect("C1 only the request that was saved is paid for", () =>
  Effect.gen(function* () {
    const place = yield* scene();
    const { at, job, brief } = yield* place.begin();
    at.planner.state.says = ended(planText());
    const { letter } = yield* at.answer(job, "none", "support");
    yield* at.prepare(job, brief, letter);
    // The step's saved request has the ticket's own words, and the use carries others.
    yield* at.prepare(job, { ...brief, title: "Another title" }, at.asking(job, brief));
    yield* at.until(() => false, 8);
    expect(place.told).toEqual([]);
    expect(yield* at.counts).toEqual(nothing);
  }).pipe(play),
);

// Plant: end the request when the project cannot be asked for a turn.
it.effect("C1 a paid turn that cannot be asked for now is asked for again, once", () =>
  Effect.gen(function* () {
    const place = yield* scene();
    const { at, job, brief } = yield* place.begin();
    at.planner.state.says = ended(planText());
    place.law.payAway = 3;
    const letter = yield* at.prepare(job, brief);
    yield* at.until(() => place.law.payAway <= 1);
    expect([at.outcome(letter), yield* at.rows("answered")]).toEqual([undefined, []]);
    expect(yield* at.finish(letter)).toMatchObject({ _tag: "ready" });
    expect(yield* at.counts).toEqual(once);
  }).pipe(play),
);

// Plant: take the starter from the agent.
it.effect("C1 a turn runs for the person who asked, and not for the agent's owner", () =>
  Effect.gen(function* () {
    const place = yield* scene();
    const { at, job, brief } = yield* place.begin();
    at.planner.state.says = ended(planText());
    yield* at.finish(yield* at.prepare(job, brief));
    const { asker, agent } = place.people();
    expect(asker.actsFor).not.toBe(agent.actsFor);
    expect(yield* at.sessions).toMatchObject([{ work: { starter: asker.actsFor } }]);
  }).pipe(play),
);

// Plant: tell a plan that was found for free, and save nothing.
it.effect("C1 a request that was told of a plan it found for free buys nothing later", () =>
  Effect.forEach([false, true], (moves) =>
    Effect.gen(function* () {
      const place = yield* scene();
      const { at, job, brief } = yield* place.begin();
      at.planner.state.says = ended(planText());
      yield* at.finish(yield* at.prepare(job, brief));
      const now = yield* at.tickets.brief(1);
      yield* at.end(job);
      const later = yield* at.start();
      yield* at.hold(later, now);
      const letter = yield* at.prepare(later, now);
      const ready = { _tag: "ready", plan: now.plan };
      expect(yield* at.finish(letter)).toMatchObject(ready);
      expect(yield* at.counts).toEqual(once);
      // The computer stops before the step took its answer in, so the program sends the same use again.
      yield* at.crash;
      place.told.length = 0;
      if (moves) place.law.inputs.settings = "s2";
      const next = yield* place.life();
      next.planner.state.says = ended(planText());
      yield* next.prepare(later, now, letter);
      const again = yield* next.finish(letter);
      expect([moves, yield* next.counts]).toEqual([moves, once]);
      expect([moves, again]).toMatchObject([moves, moves ? { _tag: "blocked" } : ready]);
    }).pipe(play),
  ),
);

// Plants: send without a look at the reservation; pay for someone who may not write.
it.effect(
  "C1 scenario: a job without the ticket's work, no agent or no right to write buys nothing",
  () =>
    Effect.gen(function* () {
      const cases = [
        { why: "lost", change: ({ at, job }: Begun) => at.end(job) },
        {
          why: "agent",
          change: ({ place }: Begun & { place: Effect.Success<ReturnType<typeof scene>> }) =>
            Effect.sync(() => (place.law.noAgent = true)),
        },
        { why: "changed", change: ({ at }: Begun) => reword(at) },
        {
          why: "denied",
          // They may ask here, but could not record the plan.
          change: ({ at, place }: Begun & { place: Effect.Success<ReturnType<typeof scene>> }) =>
            at.right(place.people().asker, "write", "Delete"),
        },
      ];
      for (const { why, change } of cases)
        yield* Effect.gen(function* () {
          const place = yield* scene();
          const begun = yield* place.begin();
          yield* change({ ...begun, place });
          const letter = yield* begun.at.prepare(begun.job, begun.brief);
          expect(yield* begun.at.finish(letter)).toEqual(blocked(why));
          expect([why, yield* begun.at.counts]).toEqual([why, nothing]);
        }).pipe(play);
    }),
);

// Plants: look at the planner's role alone; pin the commit first; answer the check with `unverified`; pay first and then look.
it.effect(
  "A6 a bad role brief stops a job at its free check and at its paid step, whoever's it is, and nothing is saved or paid",
  () =>
    Effect.gen(function* () {
      for (const role of roles)
        for (const how of ["missing", "blank", "encoding"] as const)
          yield* Effect.gen(function* () {
            const place = yield* scene();
            place.law.briefs = broken(role, how);
            const { at, job, brief } = yield* place.begin();
            at.planner.state.says = ended(planText());
            const why = `no_${role}_brief`;
            expect([how, yield* at.check(job, brief)]).toEqual([
              how,
              { _tag: "wait", reason: why },
            ]);
            expect([how, yield* at.finish(yield* at.prepare(job, brief))]).toEqual([
              how,
              blocked(why),
            ]);
            expect([why, how, yield* at.counts]).toEqual([why, how, nothing]);
            expect([why, how, yield* at.held]).toEqual([why, how, []]);
            expect(at.passed).not.toContain("issue");
            // The file is put right, kalfa is built again and the project restarted.
            yield* at.crash;
            place.law.briefs = briefs;
            const next = yield* place.life();
            next.planner.state.says = ended(planText());
            expect(yield* next.check(job, brief)).toEqual({ _tag: "absent" });
            expect(yield* next.finish(yield* next.prepare(job, brief))).toMatchObject({
              _tag: "ready",
            });
          }).pipe(play);
    }),
);

// Plants: treat a broken text as an outage, so the step waits for ever.
it.effect(
  "B10 a planner's brief whose saved text does not fit stops a job at its free check and at its paid step, and nothing is paid",
  () =>
    Effect.gen(function* () {
      const place = yield* scene();
      const { at, job, brief } = yield* place.begin();
      yield* breakText(at.files, texts.planner).pipe(Effect.provideService(Ledger, at.ledger));
      at.planner.state.says = ended(planText());
      const why = "no_planner_brief";
      expect(yield* at.check(job, brief)).toEqual({ _tag: "wait", reason: why });
      expect(yield* at.finish(yield* at.prepare(job, brief))).toEqual(blocked(why));
      expect(yield* at.counts).toEqual(nothing);
      expect(at.passed).not.toContain("issue");
    }).pipe(play),
);

// Plants: name the brief of today's build in the turn; in the session; compare it with today's in `current`; take the briefs again at each life.
it.effect.prop(
  "A8 A9 a job's session and its paid turn name the brief it took, by the file's own SHA-256, wherever the computer stops and whatever is built then",
  { words: Schema.String },
  ({ words }) =>
    Effect.forEach(
      points,
      (point) =>
        Effect.gen(function* () {
          const place = yield* scene();
          const planner = "You are the planner of tea. " + words.replaceAll(/\p{Cs}/gu, "");
          place.law.briefs = roleBriefs(documents({ ...texts, planner }));
          const { at, job, brief } = yield* place.begin(point);
          at.planner.state.says = ended(planText());
          const letter = yield* at.prepare(job, brief);
          yield* at.until(at.isDown);
          expect([point, at.isDown()]).toEqual([point, true]);
          yield* at.crash;
          place.law.briefs = roleBriefs(documents(later));
          const next = yield* place.life();
          next.planner.state.says = ended(planText());
          yield* next.prepare(job, brief, letter);
          expect([point, yield* next.finish(letter)]).toMatchObject([point, { _tag: "ready" }]);
          expect([point, yield* next.counts]).toEqual([point, once]);
          // B9: its session is told what it is, so the prompt is the task alone.
          expect([point, (yield* next.prompts).join("").includes(planner)]).toEqual([point, false]);
          const { ticket, revision } = brief;
          const roleBrief = versionOf(planner);
          expect([point, yield* next.abouts]).toEqual([point, [{ ticket, revision, roleBrief }]]);
          expect([point, yield* next.sessions]).toMatchObject([point, [{ roleBrief }]]);
          // A later job works by the new one, and so the plan of the old one does not fit it.
          yield* next.end(job);
          const other = yield* next.start();
          const now = yield* next.tickets.brief(1);
          yield* next.hold(other, now);
          expect([point, yield* next.check(other, now)]).toMatchObject([
            point,
            { _tag: "stale", differences: [{ _tag: "read", field: "planning" }] },
          ]);
          yield* next.finish(yield* next.prepare(other, now));
          expect((yield* next.abouts).at(-1)).toMatchObject({
            roleBrief: versionOf(later.planner),
          });
        }).pipe(play),
      { discard: true },
    ),
  depth,
);

// Plant: tell the reason without saving it.
it.effect("C1 a request that was told why it bought nothing buys nothing later", () =>
  Effect.gen(function* () {
    const place = yield* scene();
    const { at, job, brief } = yield* place.begin();
    place.law.noAgent = true;
    const letter = yield* at.prepare(job, brief);
    expect(yield* at.finish(letter)).toEqual(blocked("agent"));
    place.law.noAgent = false;
    at.planner.state.says = ended(planText());
    yield* at.prepare(job, brief, letter);
    yield* at.until(() => false, 6);
    expect(place.told.map(({ outcome }) => outcome)).toEqual([blocked("agent"), blocked("agent")]);
    expect(yield* at.counts).toEqual({ turns: 0, messages: 0, ran: 0, parts: 0, plans: 0 });
  }).pipe(play),
);

// Plants: read `NoSession` as an end before the asker is checked; count a read that failed as an answer.
it.effect("C1 reads that fail for a while are asked again, and pay once", () =>
  Effect.gen(function* () {
    const place = yield* scene();
    place.law.away = 5;
    const { at, job, brief } = yield* place.begin();
    at.planner.state.away = true;
    const letter = yield* at.prepare(job, brief);
    yield* at.until(() => false, 8);
    expect(at.outcome(letter)).toBeUndefined();
    expect(yield* at.counts).toEqual(nothing);
    at.planner.state.away = false;
    yield* at.until(() => at.passed.includes("send"));
    at.planner.state.away = true;
    at.planner.state.says = ended(planText());
    yield* at.until(() => false, 5);
    expect(at.outcome(letter)).toBeUndefined();
    at.planner.state.away = false;
    expect(yield* at.finish(letter)).toMatchObject({ _tag: "ready" });
    expect(yield* at.counts).toEqual(once);
  }).pipe(play),
);

const secret = "a word nobody may see";
const said = {
  max_tokens: ["stopped", ended(planText(secret), { reason: "max_tokens" })],
  max_turn_requests: ["stopped", ended(planText(secret), { reason: "max_turn_requests" })],
  refusal: ["stopped", ended(planText(secret), { reason: "refusal" })],
  cancelled: ["stopped", ended(planText(secret), { reason: "cancelled" })],
  "a piece is missing": ["unreadable", ended(planText(secret), { whole: false })],
  "no plan": ["unreadable", ended(secret)],
  "two plans": ["unreadable", ended(planText(secret) + planText(secret))],
  "a question with one choice": [
    "unreadable",
    ended(`# Question\n${secret}?\n\n## Choice: one\nOne.\n\n${planText()}`),
  ],
  "too long": ["long", ended(planText(secret.repeat(30)))],
  malformed: ["unreadable", { how: "malformed" }],
  stuck: ["cut", { how: "stuck" }],
  "refused before it asked": ["start", { how: "refused" }],
} as const;

// Plants: take a plan that ended with `max_tokens`; skip `whole`; save the text with the reason; print the text in a log.
it.effect(
  "C2 each ending without a plan is told with its own reason, and its text stays private",
  () => {
    const lines: string[] = [];
    const log = Logger.make(({ message, cause }) => lines.push(JSON.stringify([message, cause])));
    return Effect.gen(function* () {
      for (const [name, [why, says]] of Object.entries(said))
        yield* Effect.gen(function* () {
          const place = yield* scene();
          const { at, job, brief } = yield* place.begin();
          at.planner.state.says = says;
          const letter = yield* at.prepare(job, brief);
          expect([name, yield* at.finish(letter)]).toEqual([name, blocked(why)]);
          const ran = says.how === "refused" ? 0 : 1;
          expect([name, yield* at.counts]).toEqual([name, { ...once, ran, parts: 0, plans: 0 }]);
          const seen = (yield* at.everything) + JSON.stringify(place.told) + lines.join("");
          // Whom the planner is told to be is no part of what it is told to do.
          const prompts = (yield* at.prompts).join("");
          expect([name, seen.includes(secret), prompts.includes(texts.planner.trim())]).toEqual([
            name,
            false,
            false,
          ]);
          // The reason is saved, so the same request hears it again and never pays for another turn.
          yield* at.crash;
          const next = yield* place.life();
          next.planner.state.says = ended(planText());
          place.told.length = 0;
          yield* next.prepare(job, brief, letter);
          expect([name, yield* next.finish(letter)]).toEqual([name, blocked(why)]);
          expect([name, (yield* next.counts).turns]).toEqual([name, 1]);
        }).pipe(play);
    }).pipe(Effect.provide(Logger.layer([log])));
  },
);

type Place = Effect.Success<ReturnType<typeof scene>>;
/** Why a turn that was asked for did not run. The agent's side says only `refused`. */
const refusals: Record<
  string,
  (at: Life, place: Place, begun: Begun) => Effect.Effect<unknown, unknown>
> = {
  payer: (at, place) => at.right(place.people().agent, "use", "Delete"),
  start: (at, place) =>
    Effect.sync(() => {
      at.planner.state.owner = place.people().other;
    }),
  lost: (at, _, { job }) => at.end(job),
  changed: (at) => reword(at),
  cut: (at) =>
    Effect.sync(() => {
      at.planner.state.loses = true;
    }),
};

// Plants: one reason for both kinds of `access`; end the step on `status` while `said` is empty; no look inside `started`.
it.effect("C2 a refused turn is told with its cause", () =>
  Effect.gen(function* () {
    for (const [why, change] of Object.entries(refusals))
      yield* Effect.gen(function* () {
        const place = yield* scene();
        const begun = yield* place.begin();
        const { at, job, brief } = begun;
        place.law.after.set("send", change(at, place, begun));
        const letter = yield* at.prepare(job, brief);
        expect([why, yield* at.finish(letter)]).toEqual([why, blocked(why)]);
        expect([why, yield* at.counts]).toMatchObject([why, { turns: 1, parts: 0, plans: 0 }]);
      }).pipe(play);
  }),
);

// Plants: read an empty status as "could not start"; tell a cut turn when the text may not be read; one reason for both kinds of `access`.
for (const lost of ["the use of the room", "the room", "the project"] as const)
  for (const refused of [true, false])
    it.effect(
      `C2 an asker who lost ${lost} ${refused ? "before the turn started" : "after it ended"} gets that reason`,
      () =>
        Effect.gen(function* () {
          const place = yield* scene();
          const { at, job, brief } = yield* place.begin();
          const { asker, leave } = place.people();
          const letter = yield* at.prepare(job, brief);
          yield* at.until(() => at.passed.includes("send"));
          if (!refused) {
            // Its text is no longer for them.
            at.planner.state.says = ended(planText());
            yield* at.planner.step;
            at.planner.state.barred = true;
          }
          if (lost === "the project") yield* leave;
          else yield* at.right(asker, "use", "Delete");
          if (lost === "the room") yield* at.right(asker, "read", "Delete");
          yield* at.until(() => at.passed.includes("answered"));
          const status = yield* at.standing(letter);
          // The project says why only to someone who may still read the room.
          if (refused && lost === "the use of the room")
            expect(status).toEqual({ _tag: "no", why: "access" });
          if (lost !== "the use of the room") expect(status).toBeUndefined();
          // It is saved for the next look, and nobody without access hears it.
          expect(yield* at.rows("answered")).toMatchObject([{ outcome: { why: "asker" } }]);
          yield* at.until(() => false, 3);
          expect(at.outcome(letter)).toBeUndefined();
          expect(yield* at.counts).toMatchObject({ turns: 1, parts: 0, plans: 0 });
          if (lost === "the project") return;
          yield* at.right(asker, "use", "Write");
          yield* at.right(asker, "read", "Write");
          expect(yield* at.finish(letter)).toEqual(blocked("asker"));
        }).pipe(play),
    );

// Plants: end the step on `AgentsUnavailable`; look for ever after `NoSession`.
it.effect("C2 trouble that passes ends nothing, and a final no is told as a cut", () =>
  Effect.forEach([true, false], (passes) =>
    Effect.gen(function* () {
      const place = yield* scene();
      const { at, job, brief } = yield* place.begin();
      const { state } = at.planner;
      const letter = yield* at.prepare(job, brief);
      yield* at.until(() => at.passed.includes("send"));
      state.says = ended(planText());
      yield* at.planner.step;
      state.away = true;
      yield* at.until(() => false, 6);
      expect([at.outcome(letter), yield* at.rows("answered")]).toEqual([undefined, []]);
      expect(yield* at.counts).toEqual({ ...once, parts: 0, plans: 0 });
      // The agent was stopped for good, and the asker may still use the room.
      state.barred = !passes;
      state.away = false;
      const outcome = yield* at.finish(letter);
      if (passes) expect(outcome).toMatchObject({ _tag: "ready" });
      else expect(outcome).toEqual(blocked("cut"));
      expect(yield* at.counts).toMatchObject({ turns: 1, ran: 1, plans: passes ? 1 : 0 });
    }).pipe(play),
  ),
);

// Plants: tell a sentence for a step that is gone; look for its end for ever.
it.effect("C2 a stopped job hears nothing and stops looking", () =>
  Effect.gen(function* () {
    const place = yield* scene();
    const { at, job, brief } = yield* place.begin();
    const letter = yield* at.prepare(job, brief);
    yield* at.until(() => at.passed.includes("send"));
    place.law.gone.add(job.worker.id);
    at.planner.state.says = ended(planText());
    yield* at.until(() => false, 5);
    const { looks } = place.law;
    yield* at.until(() => false, 5);
    expect(place.law.looks).toBe(looks);
    expect(at.outcome(letter)).toBeUndefined();
    expect(yield* at.counts).toMatchObject({ turns: 1, parts: 0, plans: 0 });
    expect(at.passed).not.toContain("said");
  }).pipe(play),
);

/** What makes a turn wait, and what lets it go on. */
const waits: Record<
  string,
  { dollars?: number; before?: (begun: Begun) => Effect.Effect<unknown, unknown>; by?: "other" }
> = {
  unset: { dollars: 0 },
  running: { before: ({ at, job }) => at.earlier(job, { _tag: "open" }) },
  unknown: { before: ({ at, job }) => at.earlier(job, { _tag: "unknown" }) },
  spent: {
    dollars: 0.5,
    before: ({ at, job }) => at.earlier(job, { _tag: "ended", costs: ["USD"] }),
  },
  currency: {
    before: ({ at, job }) => at.earlier(job, { _tag: "ended", costs: ["USD", "EUR"] }),
  },
  missing: {
    before: ({ at, job }) =>
      Effect.forEach(Array.from({ length: 10 }), () =>
        at.earlier(job, { _tag: "ended", costs: [null] }),
      ),
  },
  person: { by: "other" },
};

// Plants: end the step on a `spent` wait; ask for a new turn after a while; say that a waiting turn was cut off.
it.effect(
  "C2 a turn that waits keeps its job, says nothing and pays nothing, also after a stop",
  () =>
    Effect.gen(function* () {
      for (const [why, { dollars = 20, before, by }] of Object.entries(waits))
        yield* Effect.gen(function* () {
          const place = yield* scene({ dollars });
          const begun = yield* place.begin();
          const { at, brief } = begun;
          if (before) yield* before(begun);
          const job = by ? { ...begun.job, by: place.people().other } : begun.job;
          const { turns } = yield* at.counts;
          at.planner.state.says = ended(planText());
          const letter = yield* at.prepare(job, brief);
          yield* at.until(() => false, 6);
          expect([why, yield* at.standing(letter)]).toMatchObject([why, { _tag: "wait", why }]);
          yield* at.crash;
          const next = yield* place.life();
          next.planner.state.says = ended(planText());
          yield* next.prepare(job, brief, letter);
          yield* next.until(() => false, 6);
          expect([why, next.outcome(letter), yield* next.rows("answered")]).toEqual([
            why,
            undefined,
            [],
          ]);
          expect([why, yield* next.counts]).toEqual([
            why,
            { ...nothing, turns: turns + 1, messages: 1 },
          ]);
        }).pipe(play);
    }),
);

type Kind = "assign" | "evidence" | "reword" | "add" | "drop";
const changes: Record<
  Kind,
  { same: boolean; make: (at: Life) => Effect.Effect<unknown, unknown> }
> = {
  assign: { same: true, make: (at: Life) => at.assign("assign") },
  evidence: {
    same: true,
    make: (at: Life) =>
      at.tickets.meet(
        "meet",
        { ticket: 1, criterion: 1, opening: 1 },
        proof(),
        verified(proof(), "Keyboard access"),
      ),
  },
  reword: { same: false, make: (at: Life) => reword(at) },
  add: {
    same: false,
    make: (at: Life) =>
      Effect.flatMap(at.tickets.brief(1), ({ revision }) =>
        at.tickets.edit("add", { _tag: "add", ticket: 1, expected: revision, words: "One more" }),
      ),
  },
  drop: {
    same: false,
    make: (at: Life) => at.tickets.drop("drop", { ticket: 1, criterion: 1, opening: 1 }),
  },
};
const Moment = Schema.Literals(["send", "said", "answered", "planned", "part", "part again"]);

// Plants: compare the revision numbers; compare the words once, at the end of the turn; record on the revision the planner read.
it.effect.prop(
  "C3 a ticket that changes during the turn keeps its plan only while its words are the same",
  {
    edits: Schema.Array(
      Schema.Struct({
        change: Schema.Literals(["assign", "evidence", "reword", "add", "drop"]),
        when: Moment,
      }),
    ).check(Schema.isMaxLength(3)),
  },
  ({ edits }) =>
    Effect.forEach(
      // Each kind of change once at each moment, by turns, and then the drawn ones.
      [
        edits,
        ...Moment.literals.map(
          (when, n) =>
            [
              { change: "reword", when },
              ...(n % 2 ? [{ change: "assign", when }] : []),
            ] as typeof edits,
        ),
        ...Moment.literals.map(
          (when, n) => [{ change: n % 2 ? "evidence" : "assign", when }] as typeof edits,
        ),
      ],
      (edits) =>
        Effect.gen(function* () {
          const place = yield* scene();
          const { at, job, brief } = yield* place.begin();
          at.planner.state.says = ended(planText());
          const made = new Map(edits.map(({ change, when }) => [change, when]));
          for (const when of Moment.literals) {
            const mine = [...made].filter(([, at]) => at === when);
            if (mine.length)
              place.law.after.set(
                when,
                Effect.forEach(mine, ([change]) => changes[change].make(at)),
              );
          }
          const letter = yield* at.prepare(job, brief);
          const outcome = yield* at.finish(letter);
          const now = yield* at.tickets.brief(1);
          const same = [...made.keys()].every((change) => changes[change].same);
          if (same) {
            expect([edits, outcome]).toMatchObject([edits, { _tag: "ready", brief: now }]);
            expect(textOf(now)).toBe(planText());
            // The plan is on the newest revision of the ticket.
            expect(now.plan?.accepted).toBe(now.revision - 1);
          } else {
            expect([edits, outcome]).toEqual([edits, blocked("changed")]);
            expect(now.plan).toBeUndefined();
          }
          expect(yield* at.counts).toMatchObject({ turns: 1, plans: same ? 1 : 0 });
        }).pipe(play),
      { discard: true },
    ),
  depth,
);

// Plant: compare the words only for a plan.
it.effect("C3 a question about old words is not asked", () =>
  Effect.gen(function* () {
    const place = yield* scene();
    const { at, job, brief } = yield* place.begin();
    at.planner.state.says = ended(questionText);
    place.law.after.set("said", reword(at));
    expect(yield* at.finish(yield* at.prepare(job, brief))).toEqual(blocked("changed"));
  }).pipe(play),
);

// Plants: save the plan without a look at the reservation; look once, before the first part.
it.effect.prop(
  "C3 a job that lost the ticket writes nothing over a newer plan",
  { stop: Schema.Literals(["said", "answered", "planned", "part"]) },
  () =>
    Effect.forEach(
      (["said", "answered", "planned", "part"] as const).flatMap((stop) =>
        [true, false].map((plans) => ({ stop, plans })),
      ),
      ({ stop, plans }) =>
        Effect.gen(function* () {
          const place = yield* scene();
          const { at, job, brief } = yield* place.begin();
          at.planner.state.says = ended(planText("The old plan."));
          let newer: string | undefined;
          // The old job goes on, half way through its writes, after another job got the ticket and planned it.
          place.law.after.set(
            stop,
            Effect.gen(function* () {
              yield* at.end(job);
              const next = yield* at.start();
              yield* at.hold(next, brief);
              newer = next.owner.id;
              if (!plans) return;
              at.planner.state.says = ended(planText("The new plan."));
              const letter = yield* at.prepare(next, brief);
              expect(yield* at.finish(letter)).toMatchObject({ _tag: "ready" });
            }),
          );
          const letter = yield* at.prepare(job, brief);
          yield* at.until(() => newer !== undefined && at.outcome(letter) !== undefined);
          expect([stop, plans, at.outcome(letter)]).toEqual([stop, plans, blocked("lost")]);
          const now = yield* at.tickets.brief(1);
          if (plans) expect(textOf(now)).toBe(planText("The new plan."));
          expect((yield* at.counts).plans).toBe(plans ? 1 : 0);
          // It did not even start to save its own, which would make the newer plan look old while that one is saved.
          const mine = stop === "planned" || stop === "part" ? 1 : 0;
          expect(yield* at.rows("planned")).toHaveLength(mine + (plans ? 1 : 0));
        }).pipe(play),
      { discard: true },
    ),
  depth,
);

const asks = { _tag: "asks", ...question };
const chosen = planText().trimEnd() + "\n\n# Choice: support\n\nBuild the support page.";
const begun = Effect.fnUntraced(function* (place: Place) {
  const { at, job, brief } = yield* place.begin();
  at.planner.state.says = ended(questionText);
  const letter = yield* at.prepare(job, brief);
  expect(yield* at.finish(letter)).toEqual(asks);
  return { at, job, brief, letter };
});

// Plants: take the newest question; ask for a turn; let the later answer win; offer the question again under its old id.
it.effect("C4 the first answer to a question counts, and a prepared one is free", () =>
  Effect.gen(function* () {
    const place = yield* scene();
    const { at, job, letter } = yield* begun(place);
    const { other } = place.people();
    const paid = { turns: 1, messages: 1, ran: 1 };
    expect(yield* at.counts).toEqual({ ...paid, parts: 0, plans: 0 });
    const missed = yield* at.answer(job, letter.id, "elsewhere");
    expect(missed.answer).toEqual(asks);
    expect(missed.letter.id).not.toBe(letter.id);
    expect(yield* at.counts).toEqual({ ...paid, parts: 0, plans: 0 });
    // The question came again under the id of that answer, and both ids name it.
    const first = yield* at.answer(job, missed.letter.id, "support");
    expect(first.answer).toMatchObject({ _tag: "ready", choice: "support" });
    const now = yield* at.tickets.brief(1);
    expect(textOf(now)).toBe(chosen);
    expect(first.answer).toMatchObject({ brief: now, plan: now.plan });
    const late = yield* at.answer(job, letter.id, "vendor", other);
    expect(late.answer).toEqual(first.answer);
    // A repeat after a stop gives the same answer.
    yield* at.crash;
    const next = yield* place.life();
    const again = yield* next.answer(job, missed.letter.id, "support", job.by, first.letter);
    expect(again.answer).toEqual(first.answer);
    expect(yield* next.counts).toMatchObject({ ...paid, plans: 1 });
  }).pipe(play),
);

// Plants: ask for a turn; forget the answer.
it.effect("C4 an answer that needs more thinking is kept for the next job, which pays for it", () =>
  Effect.gen(function* () {
    const place = yield* scene();
    const { at, job, brief, letter } = yield* begun(place);
    expect((yield* at.answer(job, letter.id, "vendor")).answer).toEqual(blocked("another"));
    expect((yield* at.answer(job, letter.id, "support")).answer).toEqual(blocked("another"));
    expect(yield* at.counts).toMatchObject({ turns: 1, plans: 0 });
    yield* at.end(job);
    const later = yield* at.start();
    yield* at.hold(later, brief);
    expect(yield* at.check(later, brief)).toEqual({ _tag: "absent" });
    at.planner.state.says = ended(planText());
    const more = yield* at.prepare(later, brief);
    expect(yield* at.finish(more)).toMatchObject({ _tag: "ready" });
    const [, asked] = yield* at.rows("asked");
    const answers = [{ question: question.question, answer: "vendor" }];
    expect(asked).toMatchObject({ reads: { answers } });
    const prompts = yield* at.prompts;
    expect(prompts).toHaveLength(2);
    expect(prompts[0]).not.toContain("vendor");
    for (const words of [question.question, "vendor", brief.title, brief.body])
      expect(prompts[1]).toContain(words);
    // The plan was made with that answer, so it fits as long as the answer stands.
    expect(yield* at.check(later, brief)).toMatchObject({ _tag: "ready" });
  }).pipe(play),
);

// Plant: take the older of two answers.
it.effect("C4 the same question answered again in a later job counts with its latest answer", () =>
  Effect.gen(function* () {
    const place = yield* scene();
    const { at, job, brief, letter } = yield* begun(place);
    expect((yield* at.answer(job, letter.id, "vendor")).answer).toEqual(blocked("another"));
    yield* at.end(job);
    const later = yield* at.start();
    yield* at.hold(later, brief);
    const more = yield* at.prepare(later, brief);
    expect(yield* at.finish(more)).toEqual(asks);
    const picked = yield* at.answer(later, more.id, "support");
    expect(picked.answer).toMatchObject({ _tag: "ready", choice: "support" });
    const now = yield* at.tickets.brief(1);
    expect(yield* at.check(later, now)).toMatchObject({ _tag: "ready", plan: now.plan });
  }).pipe(play),
);

/** Each right missing in one room, of a ticket in the job's own room and of one in another. */
const missing = [[rooms.job], [rooms.job, rooms.other]].flatMap((both) =>
  both.flatMap((room) =>
    (["use", "read", "write"] as const).map((right) => ({ filed: both.at(-1)!, room, right })),
  ),
);

// Plants: save the pick, or the repeat of a question, before the sender's rights are read; ask only for the ticket's room, or only
// for the job's; leave out one of the three rights.
it.effect("C4 a pick is saved only for a sender who could publish it", () =>
  Effect.gen(function* () {
    for (const { filed, room, right } of missing)
      for (const [refused, allowed] of [
        ["support", "vendor"],
        ["vendor", "support"],
        ["elsewhere", "support"],
      ] as const)
        yield* Effect.gen(function* () {
          const name = [filed, room, right, refused].join(" ");
          const place = yield* scene({ filed });
          const { at, job, letter } = yield* begun(place);
          const { other } = place.people();
          yield* at.right(other, right, "Delete", room);
          const said = yield* at.answer(job, letter.id, refused, other);
          expect([name, said.answer]).toEqual([name, blocked("denied")]);
          const rows = [yield* at.rows("chosen"), yield* at.rows("reasked")];
          expect([name, ...rows]).toEqual([name, [], []]);
          // The next person who may publish picks as if nothing was said.
          const next = yield* at.answer(job, letter.id, allowed);
          expect([name, next.answer]).toMatchObject([
            name,
            allowed === "vendor" ? blocked("another") : { _tag: "ready", choice: allowed },
          ]);
          expect(yield* at.rows("chosen")).toMatchObject([{ choice: allowed }]);
        }).pipe(play);
  }),
);

// Plants: ask only for the ticket's room, or only for the job's.
it.effect("C1 nobody pays for a plan that they could not publish, in either room", () =>
  Effect.gen(function* () {
    for (const { filed, room, right } of missing)
      yield* Effect.gen(function* () {
        const name = [filed, room, right].join(" ");
        const place = yield* scene({ filed });
        const { at, job, brief } = yield* place.begin();
        at.planner.state.says = ended(planText());
        yield* at.right(place.people().asker, right, "Delete", room);
        const letter = yield* at.prepare(job, brief);
        yield* at.until(() => at.outcome(letter) !== undefined, 8);
        // Whoever may not use the job's room hears nothing there.
        const heard = room === rooms.job && right === "use" ? undefined : blocked("denied");
        expect([name, at.outcome(letter)]).toEqual([name, heard]);
        expect([name, yield* at.counts]).toEqual([name, nothing]);
      }).pipe(play);
  }),
);

// Plant: take the choice of the use, and not the one that the person wrote.
it.effect("C4 only the choice that the person wrote counts", () =>
  Effect.gen(function* () {
    const place = yield* scene();
    const { at, job, letter } = yield* begun(place);
    const missed = yield* at.answer(job, letter.id, "elsewhere");
    const said = yield* at.answer(job, letter.id, "support", job.by, missed.letter);
    expect(said.answer).toEqual(blocked("denied"));
    expect(yield* at.rows("chosen")).toEqual([]);
  }).pipe(play),
);

// Plants: take the newest question of the ticket; skip the words of the ticket; skip the reservation.
it.effect(
  "C4 an answer to another job's question, or to old words, or from a job that lost, records nothing",
  () =>
    Effect.gen(function* () {
      const wrong = {
        denied: (
          at: Life,
          {
            job,
            brief,
            letter,
          }: { job: Begun["job"]; brief: Begun["brief"]; letter: { id: string } },
        ) =>
          Effect.gen(function* () {
            yield* at.end(job);
            const later = yield* at.start();
            yield* at.hold(later, brief);
            const mine = yield* at.prepare(later, brief);
            expect(yield* at.finish(mine)).toEqual(asks);
            return yield* at.answer(later, letter.id, "support");
          }),
        changed: (at: Life, { job, letter }: { job: Begun["job"]; letter: { id: string } }) =>
          Effect.andThen(reword(at), at.answer(job, letter.id, "support")),
        lost: (at: Life, { job, letter }: { job: Begun["job"]; letter: { id: string } }) =>
          Effect.andThen(at.end(job), at.answer(job, letter.id, "support")),
      };
      for (const [why, answer] of Object.entries(wrong))
        yield* Effect.gen(function* () {
          const place = yield* scene();
          const { at, ...rest } = yield* begun(place);
          expect([why, (yield* answer(at, rest)).answer]).toEqual([why, blocked(why)]);
          expect([why, (yield* at.counts).plans]).toEqual([why, 0]);
          expect([why, yield* at.rows("chosen")]).toEqual([why, []]);
        }).pipe(play);
    }),
);

// Plants: start a later job from the plan's commit; leave `commit` out of the comparison; pin after the comparison.
it.effect.prop(
  "C6 a later job starts from the newest commit, and a plan fits only its own",
  { moved: Schema.Boolean },
  () =>
    Effect.forEach(
      [
        { moved: false, later: false },
        { moved: true, later: false },
        { moved: false, later: true },
        { moved: true, later: true },
      ],
      ({ moved, later }) =>
        Effect.gen(function* () {
          const place = yield* scene();
          const [c1, c2] = place.source.commits;
          const { at, job, brief } = yield* place.begin();
          expect(yield* at.check(job, brief)).toEqual({ _tag: "absent" });
          at.planner.state.says = ended(planText());
          expect(yield* at.finish(yield* at.prepare(job, brief))).toMatchObject({ _tag: "ready" });
          if (moved) yield* place.move(c2!);
          const now = yield* at.tickets.brief(1);
          let next = job;
          if (later) {
            yield* at.end(job);
            next = yield* at.start();
            yield* at.hold(next, now);
          }
          const found = yield* at.check(next, now);
          const fits = !(moved && later);
          expect([moved, later, found]).toMatchObject([
            moved,
            later,
            { _tag: fits ? "ready" : "stale" },
          ]);
          if (fits) return;
          const letter = yield* at.prepare(next, now);
          expect(yield* at.finish(letter)).toMatchObject({ _tag: "ready" });
          const asked = yield* at.rows("asked");
          expect(asked).toMatchObject([{ reads: { commit: c1 } }, { reads: { commit: c2 } }]);
          expect(yield* at.sessions).toMatchObject([
            { commit: c1, edits: false },
            { commit: c2, edits: false },
          ]);
          expect(yield* at.check(next, yield* at.tickets.brief(1))).toMatchObject({
            _tag: "ready",
          });
        }).pipe(play),
      { discard: true },
    ),
  { arbitrary: { runs: 1 } },
);

// Plants: say `absent` for someone without access; say `absent` when a read does not answer; pay in `check`.
it.effect("C6 scenario: a check never pays, and says only what it could prove", () =>
  Effect.gen(function* () {
    const place = yield* scene();
    const { at, job, brief } = yield* place.begin();
    place.law.away = 1;
    expect(yield* at.check(job, brief)).toEqual({ _tag: "unavailable" });
    expect(yield* at.check(job, brief)).toEqual({ _tag: "absent" });
    yield* at.right(place.people().asker, "use", "Delete");
    expect(yield* at.check(job, brief)).toMatchObject({ _tag: "wait", reason: "denied" });
    expect(yield* at.counts).toEqual(nothing);
  }).pipe(play),
);

// Plants: check a message of another kind; check other words than the saved ones.
it.effect("C6 only the check that was saved is answered", () =>
  Effect.gen(function* () {
    const place = yield* scene();
    const { at, job, brief } = yield* place.begin();
    const denied = { _tag: "wait", reason: "denied" };
    const { letter } = yield* at.answer(job, "none", "support");
    expect(yield* at.check(job, brief, letter)).toEqual(denied);
    const saved = at.asking(job, brief, "check");
    expect(yield* at.check(job, { ...brief, title: "Another title" }, saved)).toEqual(denied);
    expect(yield* at.check(job, brief, saved)).toEqual({ _tag: "absent" });
  }).pipe(play),
);

// Plants: read every failure of the starting commit as one that passes; end the check on a failure that passes.
it.effect(
  "C6 a branch that is missing or refused ends the check, and one out of reach is asked again",
  () =>
    Effect.gen(function* () {
      for (const head of ["missing", "refused"] as const)
        yield* Effect.gen(function* () {
          const place = yield* scene();
          const { at, job, brief } = yield* place.begin();
          place.law.head = head;
          const wait = { _tag: "wait", reason: "unverified" };
          expect([head, yield* at.check(job, brief)]).toEqual([head, wait]);
          const letter = yield* at.prepare(job, brief);
          expect([head, yield* at.finish(letter)]).toEqual([head, blocked("unverified")]);
          expect([head, yield* at.counts]).toEqual([head, nothing]);
        }).pipe(play);
      yield* Effect.gen(function* () {
        const place = yield* scene();
        const { at, job, brief } = yield* place.begin();
        place.law.head = "down";
        expect(yield* at.check(job, brief)).toEqual({ _tag: "unavailable" });
        place.law.head = undefined;
        expect(yield* at.check(job, brief)).toEqual({ _tag: "absent" });
      }).pipe(play);
    }),
);

const Listed = Schema.Struct({
  before: Holds,
  after: Holds,
  /** The planner says that the plan creates this file. */
  isNew: Schema.Boolean,
});
/** Git's own name for a file's bytes, by the rule of its manual and not by the product's code. */
const blob = (content: Uint8Array) =>
  createHash("sha1")
    .update("blob " + content.length + "\0")
    .update(content)
    .digest("hex");
/** Each kind of path once with the mark that is right for it. A drawn list then changes some of them. */
const everyKind = Holds.literals.map((before, n) => ({
  before,
  after: Holds.literals[(n + 1) % Holds.literals.length]!,
  isNew: before === "nothing",
}));

// Plants: read the files at the branch's newest commit; leave out a path that is not there; hash the bytes without Git's header.
it.effect.prop(
  "C8 a plan keeps what its commit held at each path, or says that the list is wrong",
  { list: Schema.NonEmptyArray(Listed).check(Schema.isMaxLength(5)), away: Schema.Boolean },
  ({ list, away }) =>
    Effect.forEach(
      [everyKind.slice(0, 4), everyKind.slice(4), list],
      (list) =>
        Effect.gen(function* () {
          const paths = list.map((one, n) => ({ ...one, path: `area${n}/part/name-${n}.ts` }));
          const [before, after] = (["before", "after"] as const).map((when) =>
            contents(
              paths.map((one) => ({ path: one.path, holds: one[when] })),
              when,
            ),
          );
          const source = yield* drawn([before!, after!]);
          const place = yield* scene({ source, part: 1000 });
          const { at, job, brief } = yield* place.begin();
          const lines = paths.map(({ path, isNew }) => (isNew ? "- new: " : "- ") + path);
          const text = planText("Add the link.", lines.join("\n"));
          at.planner.state.says = ended(text);
          place.law.after.set("pinned", place.move(source.commits[1]!));
          place.law.gitAway = away;
          const letter = yield* at.prepare(job, brief);
          if (away) {
            yield* at.until(() => at.passed.includes("said"));
            yield* at.until(() => false, 4);
            expect(at.outcome(letter)).toBeUndefined();
            expect([yield* at.rows("answered"), yield* at.rows("planned")]).toEqual([[], []]);
            place.law.gitAway = false;
          }
          expect(yield* at.finish(letter)).toMatchObject({ _tag: "ready" });
          expect(textOf(yield* at.tickets.brief(1))).toBe(text);
          const isWrong = paths.some(({ before, isNew }) => (before === "nothing") !== isNew);
          const holds = { link: "link", folder: "folder", large: "large" } as const;
          const files = paths.map(({ path, before: kind }) => ({
            path,
            held:
              kind === "nothing"
                ? { _tag: "nothing" }
                : kind === "file" || kind === "empty"
                  ? { _tag: "file", id: blob(before!.get(path)!.content) }
                  : { _tag: "other", holds: kind === "below a link" ? "link" : holds[kind] },
          }));
          expect(yield* at.rows("planned")).toMatchObject([
            {
              files: isWrong ? { _tag: "unknown", why: "mismatch" } : { _tag: "known", files },
              reads: { commit: source.commits[0] },
            },
          ]);
          expect(yield* at.counts).toMatchObject({ turns: 1, plans: 1 });
        }).pipe(play),
      { discard: true },
    ),
  depth,
);

// Plants: read `new:` without its blank as a mark; keep the list and drop the odd line.
it.effect("C8 scenario: `new:` without a blank after it names a file that is not there", () =>
  Effect.gen(function* () {
    const place = yield* scene({
      source: yield* drawn([contents([{ path: "area/b.ts", holds: "file" }], "one")]),
    });
    const { at, job, brief } = yield* place.begin();
    at.planner.state.says = ended(planText("Add it.", "- area/b.ts\n- new:a.ts"));
    expect(yield* at.finish(yield* at.prepare(job, brief))).toMatchObject({ _tag: "ready" });
    expect(yield* at.rows("planned")).toMatchObject([
      { files: { _tag: "unknown", why: "mismatch" } },
    ]);
  }).pipe(play),
);

// Plants: look for ever for a commit that is gone; end a paid plan because its files cannot be read.
it.effect(
  "C8 a starting commit that is gone after the turn costs nobody the plan or the question",
  () =>
    Effect.gen(function* () {
      const files = { _tag: "unknown", why: "unreadable" };
      yield* Effect.gen(function* () {
        const place = yield* scene();
        const { at, job, brief } = yield* place.begin();
        at.planner.state.says = ended(planText());
        place.law.after.set(
          "send",
          Effect.sync(() => (place.law.commitGone = true)),
        );
        const letter = yield* at.prepare(job, brief);
        expect(yield* at.finish(letter)).toMatchObject({ _tag: "ready" });
        const now = yield* at.tickets.brief(1);
        expect(textOf(now)).toBe(planText());
        expect(yield* at.rows("answered")).toMatchObject([{ outcome: { _tag: "plan", files } }]);
        expect(yield* at.rows("planned")).toMatchObject([{ files }]);
        expect(yield* at.counts).toEqual(once);
        expect(yield* at.check(job, now)).toMatchObject({ _tag: "ready" });
      }).pipe(play);
      yield* Effect.gen(function* () {
        const place = yield* scene();
        place.law.commitGone = true;
        const { at, job, letter } = yield* begun(place);
        expect(yield* at.rows("answered")).toMatchObject([
          { outcome: { _tag: "question", files } },
        ]);
        expect((yield* at.answer(job, letter.id, "support")).answer).toMatchObject({
          _tag: "ready",
        });
      }).pipe(play);
    }),
);
