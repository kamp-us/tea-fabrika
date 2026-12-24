// V4 on a running `review`, with a Ledger journal and a host that gives every answer its contract has. The event and the room line of each answer
// are written by hand from the approved table of ticket 3842.
import { expect, it } from "@effect/vitest";
import * as review from "@kalfa/fabrika/review";
import { Ledger, Revision } from "@kalfa/ledger";
import * as Memory from "@kalfa/ledger/memory";
import { Program, Tool } from "@kalfa/program";
import { JournalLedger } from "@kalfa/program/ledger";
import { runsFor } from "@kalfa/quality/vitest";
import { Duration, Effect, Option, Result, Schema, Stream } from "effect";

type Asking = Parameters<review.Review["Service"]["call"]>[0];
type Reviewed = typeof review.reviewed.success.Type;
type Message =
  | { readonly _tag: "check"; readonly data: { readonly commit: string } }
  | { readonly _tag: "@reviewed"; readonly data: typeof review.reviewed.answer.Type };

const start = Result.getOrThrow(
  Program.bind({ declaration: review.declaration, implementation: review.implementation }),
);

/** The room lines, by the reason a host gives. */
const stuck = {
  author: "stuck: the reviewer worked on this ticket's code, so another agent has to review it",
  unknown: "stuck: could not tell who wrote this change",
  agent: "stuck: the reviewer is no longer here",
  ticket: "stuck: a review needs exactly one ticket reserved for this work",
  plan: "stuck: the ticket has no plan that fits",
  newer: "stuck: a newer commit is on this change",
  closed: "stuck: this commit is not on an open change of this ticket",
  build: "stuck: this commit has no passing build",
  large: "stuck: the change is too large, or has a file that cannot be read as text",
  asker: "stuck: the person who asked may not use this agent here. Ask someone who may",
  payer:
    "stuck: nobody pays for this agent here. Its owner is not in this project, or may not use this room",
  start: "stuck: the agent could not start. Look at its computer, then run review again",
  cut: "stuck: the reviewer's turn was cut off",
  stopped: "stuck: the reviewer stopped before it was done",
  unclear: "stuck: the reviewer's answer was not in the asked form, so nothing was judged",
  changed: "stuck: the ticket, plan or required jobs changed during the review",
  unpublished: "stuck: the verdict could not be published",
  no_planner_brief:
    "stuck: the planner's brief is missing, empty or not plain text (UTF-8), so nothing was started or paid. Fix .kalfa/packs/fabrika/role-briefs/planner.md, build kalfa again, restart the project, then start this job again.",
  no_builder_brief:
    "stuck: the builder's brief is missing, empty or not plain text (UTF-8), so nothing was started or paid. Fix .kalfa/packs/fabrika/role-briefs/builder.md, build kalfa again, restart the project, then start this job again.",
  no_reviewer_brief:
    "stuck: the reviewer's brief is missing, empty or not plain text (UTF-8), so nothing was started or paid. Fix .kalfa/packs/fabrika/role-briefs/reviewer.md, build kalfa again, restart the project, then start this job again.",
} as const;
const reasons = Object.keys(stuck) as readonly (keyof typeof stuck)[];

const Event = Schema.Struct({ name: Schema.String, data: Schema.Json });
const Row = Schema.Struct({
  record: Schema.Struct({
    msg: Schema.Struct({
      _tag: Schema.Literal("step_ok"),
      value: Schema.Struct({ events: Schema.Array(Event) }),
    }),
  }),
});
/** Every event the process has published, in order, from its own journal. */
const published = Effect.gen(function* () {
  const ledger = yield* Ledger;
  const rows = yield* Stream.runCollect(ledger.read("journal/review", Revision.make(0)));
  return rows.flatMap(({ body }) =>
    Option.match(Schema.decodeUnknownOption(Row)(body), {
      onNone: () => [],
      onSome: ({ record }) => record.msg.value.events.map(({ name, data }) => ({ name, data })),
    }),
  );
});

const secret = "PRIVATE-SENTINEL";
const Commit = Schema.String.check(Schema.isPattern(/^[0-9a-f]{40}$/u));
/** Free text that also tries to look like the first line of the notes, or like their marker. */
const Note = Schema.Struct({
  text: Schema.Literals([
    "One thing.",
    "9 notes\n\n## Note\n\nNo.",
    "## Note\n",
    "\u{1F680} ü\r\n\r\n```\n## Note\n```",
    "    code",
  ]),
  drawn: Schema.String,
});
const draws = {
  first: Commit,
  second: Commit,
  by: Schema.String,
  stamp: Schema.String,
  seconds: Schema.Int.check(Schema.isBetween({ minimum: 1, maximum: 9_999 })),
  notes: Schema.Array(Note).check(Schema.isMinLength(1), Schema.isMaxLength(12)),
};

// Plants: show `why`, the notes, the agent's name or the process it meant in a line; show the whole commit; count the notes one too low; leave
// `reviewMaxAge`, the metadata, `to` or a part of it out of the request; ask under a new id; answer a check without waiting for its host.
for (const named of ["alone", "with its process"] as const)
  it.effect.prop(
    "V4 each answer gives its one event and line, nothing shows before it, and a restart or a second answer adds none (a name " +
      named +
      ")",
    draws,
    ({ first, second, by, stamp, seconds, notes: drawn }) =>
      Effect.gen(function* () {
        const name = secret + by;
        // The host finds the reviewer by `to`, the process that `@name` meant when it was typed. A name typed before there was a lookup has none.
        const to = {
          name: name + "/process",
          id: name + "/id",
          computer: name + "/computer",
          room: name + "/room",
        };
        const args = {
          by: named === "alone" ? { name } : { name, to },
          reviewMaxAge: Duration.seconds(seconds),
        };
        const metadata = { job: secret, stamp };
        const asked: Asking[] = [];
        /** One life of the process, on the journal of the lives before it. */
        const run = (...messages: readonly (readonly [string, Message])[]) =>
          Stream.fromIterable(messages).pipe(
            Stream.rechunk(1),
            Stream.map(([id, message]) =>
              Program.deliver(message, { id: Program.DeliveryId.make(id), metadata }),
            ),
            start(args),
            Stream.runDrain,
            Effect.provideService(review.Review, {
              contract: review.review,
              call: (input) =>
                Effect.sync(() => {
                  asked.push(input);
                }),
            }),
            Effect.provide(JournalLedger.layer()),
          );
        const lines = Effect.map(published, (events) =>
          events.map((event) => Program.wordsFrom(review.declaration, event)),
        );
        const check = (commit: string) => ({ _tag: "check", data: { commit } }) as const;

        const notes = drawn.map(({ text, drawn }) => secret + drawn + "\n" + text);
        const n = notes.length;
        const whole = (n === 1 ? "1 note" : n + " notes") + "\n\n## Note\n\n";
        const answers = (commit: string): readonly (readonly [Reviewed, unknown, string])[] => [
          [
            { _tag: "approved", commit },
            { name: "approved", data: { commit } },
            "approved " + commit.slice(0, 7),
          ],
          [
            { _tag: "changes", commit, notes: [notes[0]!, ...notes.slice(1)] },
            { name: "changes", data: { commit, notes: whole + notes.join("\n\n## Note\n\n") } },
            "asked for changes on " +
              commit.slice(0, 7) +
              ": " +
              n +
              (n === 1 ? " note" : " notes"),
          ],
          ...reasons.map(
            (why) =>
              [
                { _tag: "stuck", why },
                { name: "stuck", data: { why: stuck[why].slice("stuck: ".length) } },
                stuck[why],
              ] as const,
          ),
        ];
        for (const [i, [answer, event, line]] of answers(first).entries())
          yield* Effect.gen(function* () {
            asked.length = 0;
            const label = JSON.stringify(answer);
            yield* run(["a", check(first)], ["b", check(second)]);
            // The host has nothing to say yet, so nobody hears anything.
            expect(yield* published).toEqual([]);
            const requests = [
              { id: "a", metadata, args, commit: first },
              { id: "b", metadata, args, commit: second },
            ];
            expect(
              asked.map(({ token: _token, ...rest }) => rest),
              label,
            ).toEqual(requests);
            const [a, b] = asked.splice(0);
            expect(a!.token).not.toEqual(b!.token);
            // The next life asks the same two questions again, and its host can tell that they are the same.
            yield* run();
            expect(yield* published).toEqual([]);
            expect(asked.splice(0)).toEqual([a, b]);
            const reply = (to: Asking, value: Reviewed) =>
              ({ _tag: "@reviewed", data: Tool.succeed(to.token, value) }) as const;
            const others = answers(second);
            const [late, lateEvent, lateLine] = others[(i + 1) % others.length]!;
            yield* run(["1", reply(b!, late)], ["2", reply(a!, answer)], ["3", reply(a!, late)]);
            yield* run(["4", reply(b!, answer)]);
            expect(yield* published, label).toEqual([lateEvent, event]);
            expect(yield* lines, label).toEqual([
              { _tag: "notice", text: lateLine },
              { _tag: "notice", text: line },
            ]);
            asked.length = 0;
            yield* run();
            expect(asked, label).toEqual([]);
          }).pipe(Effect.provide(Memory.layer()));
      }),
    { arbitrary: { seed: 3842, runs: runsFor({ fast: 4, full: 40 }) } },
  );
