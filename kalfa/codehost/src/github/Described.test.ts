// DE1 to DE5 of ticket 3520: what a webhook delivery describes, and what `/github/webhook` exports. Bodies are made up in GitHub's own shape, and DE2's answers come from
// `Subject.read` over a fake GitHub that holds the same state the body tells of, so no law reaches real GitHub.
import { expect, expectTypeOf, it } from "@effect/vitest";
import { Arbitrary, Effect, Option, Predicate, Schema } from "effect";

import * as Author from "../Author.ts";
import * as ChangeRequest from "../ChangeRequest.ts";
import { between, SEED } from "../CodeHost.test-support.ts";
import type { RepositoryPath } from "../RepositoryPath.ts";
import { reviewCheckScene } from "../ReviewCheck.test-support.ts";
import * as Subject from "../Subject.ts";
import { onePull, toPull } from "./CodeHostGitHub.test-support.ts";
import * as CodeHostGitHub from "./CodeHostGitHub.ts";
import { bodies, caseTwin, deliver } from "./Deliveries.test-support.ts";
import {
  host,
  pages,
  REVIEWS,
  RUNS,
  runPage,
  runRow,
  STATUS,
  statusAt,
  statusPage,
} from "./ReviewChecks.test-support.ts";
import * as Webhook from "./Webhook.ts";

type World = typeof reviewCheckScene extends Arbitrary.Arbitrary<infer A> ? A : never;
type Json = Readonly<Record<string, unknown>>;

const run = { arbitrary: { runs: 100, seed: SEED }, timeout: 60_000 };
const bytes = (body: unknown) => new TextEncoder().encode(JSON.stringify(body));

/** What a delivery describes, once it touches something. */
const described = Effect.fnUntraced(function* (
  asked: RepositoryPath,
  delivery: Webhook.Delivery,
  body: unknown,
) {
  const found = yield* Webhook.describe(asked, delivery, bytes(body));
  return yield* Option.match(found, {
    onNone: () => Effect.die(`${delivery._tag} describes nothing`),
    onSome: Effect.succeed,
  });
});

/** What each event of `bodies` touches, by the event's name; a ruleset touches nothing. */
const touchedBy = ({ repository, id, head }: World): Json => ({
  pull_request: {
    _tag: "subject",
    subject: { _tag: "changeRequest", repository, number: id.number },
  },
  pull_request_review: {
    _tag: "subject",
    subject: { _tag: "reviews", repository, number: id.number },
  },
  check_run: { _tag: "subject", subject: { _tag: "checks", repository, commit: head } },
  status: { _tag: "subject", subject: { _tag: "checks", repository, commit: head } },
  repository: { _tag: "repository", repository },
});

// DE1. Plants: use the payload's `full_name`; make a subject of any number; add a seventh event to `events` (it must not compile until
// `describe` places it).
it.effect.prop(
  "DE1 a delivery touches the subject its event is about, in the listener's own spelling of the path however GitHub spelled it, and a ruleset or an id no watch can hold touches nothing",
  { world: reviewCheckScene, below: between(-5, 0) },
  ({ world, below }) =>
    Effect.gen(function* () {
      const { repository, id, head } = world;
      const expected = touchedBy(world);
      for (const spelled of [repository, caseTwin(repository)]) {
        const drawn = bodies(spelled, id.number, head);
        expect(new Set(drawn.map(({ event }) => event)).size, "every event").toBe(6);
        for (const { event, body, decoded } of drawn) {
          // `bodies` pairs each event with the payload it decodes to, a relation its row's type does not say.
          const delivery = { id: "d", _tag: event, payload: decoded } as Webhook.Delivery;
          const found = yield* Webhook.describe(repository, delivery, bytes(body));
          expect(Option.getOrUndefined(found)?.touches, `${event} of ${spelled}`).toEqual(
            expected[event],
          );
        }
      }
      for (const delivery of [
        deliver.pullRequest("d", repository, below),
        deliver.review("d", repository, below),
        deliver.checkRun("d", repository, "no commit"),
        deliver.status("d", repository, "no commit"),
      ]) {
        const found = yield* Webhook.describe(repository, delivery, bytes(delivery.payload));
        expect(Option.isNone(found), delivery._tag).toBe(true);
      }
    }),
  run,
);

it("DE1 type: describe takes every delivery Webhook.verify gives for the declared events", () => {
  // type: checked by tsc. A seventh event widens `Delivery`, and `describe` then does not compile until it places the event.
  expectTypeOf<Parameters<typeof Webhook.describe>[1]>().toEqualTypeOf<Webhook.Delivery>();
});

// ---- DE2

/** Two JSON values are the same. Both came from the same encoders, so their keys stand in the same order. */
const same = (left: unknown, right: unknown) => JSON.stringify(left) === JSON.stringify(right);

/** Whether some object inside the answer holds every one of these fields. */
const holds = (answer: unknown, shows: Json): boolean =>
  Array.isArray(answer)
    ? answer.some((each) => holds(each, shows))
    : Predicate.isObject(answer) &&
      (Object.entries(shows).every(([key, value]) => same(Reflect.get(answer, key), value)) ||
        Object.values(answer).some((each) => holds(each, shows)));

/** One state of a host: the delivery that tells of it, what the host answers while it holds it, and the fields that must tell it apart. */
interface State {
  readonly label: string;
  readonly delivery: Webhook.Delivery;
  readonly body: Json;
  readonly answers: Parameters<typeof host>[0];
  /** The fields `shows` must carry, as one value; none for a state whose delivery shows nothing. */
  readonly tells: Option.Option<unknown>;
}

/** A change request in all four states, each beside one with another title, another newest commit and another description. */
const pullStates = (world: World): ReadonlyArray<State> => {
  const { id, repository, head, earlier, marker } = world;
  const [row] = world.seed.changeRequests;
  if (row === undefined) return [];
  const plain = { ...row, id, newest: head, title: `${marker} title`, description: "one" };
  return [
    plain,
    { ...plain, title: `${marker} other` },
    { ...plain, newest: earlier },
    { ...plain, description: "two" },
  ].flatMap((fields) =>
    [
      new ChangeRequest.Draft({ ...fields, _tag: "Draft" }),
      new ChangeRequest.Open({ ...fields, _tag: "Open" }),
      new ChangeRequest.Merged({ ...fields, _tag: "Merged", mergedAs: earlier }),
      new ChangeRequest.Closed({ ...fields, _tag: "Closed" }),
    ].map((each): State => ({
      label: `${each._tag} ${each.title} ${each.newest} ${each.description}`,
      delivery: deliver.pullRequest("d", repository, id.number),
      body: { action: "opened", pull_request: toPull(each) },
      answers: [onePull(toPull(each))],
      tells: Option.some([each._tag, each.title, each.newest]),
    })),
  );
};

/** A review of each kind, by two accounts at two commits, in the lower case webhooks write and the upper case the read does. */
const reviewStates = (world: World): ReadonlyArray<State> => {
  const { id, repository, head, earlier, marker } = world;
  const users = [
    { id: 11, login: `${marker}-one` },
    { id: 12, login: `${marker}-two` },
  ];
  const beside = { state: "APPROVED", user: { id: 13, login: "beside" }, commit_id: head };
  return ["APPROVED", "CHANGES_REQUESTED", "COMMENTED", "DISMISSED"].flatMap((state) =>
    users.flatMap((user) =>
      [head, earlier].flatMap((commit_id) =>
        [state, state.toLowerCase()].map((written): State => ({
          label: `${written} by ${user.login} at ${commit_id}`,
          delivery: deliver.review("d", repository, id.number),
          body: { action: "submitted", review: { state: written, user, commit_id } },
          answers: [pages(REVIEWS, [beside, { state, user, commit_id }])],
          tells:
            state === "APPROVED" || state === "CHANGES_REQUESTED"
              ? Option.some([state, user.id, commit_id])
              : Option.none(),
        })),
      ),
    ),
  );
};

/** What GitHub's words come to, as the reference's table says it, apart from the code that reads them. */
const RUN_STATES = [
  ["queued", null, "Pending"],
  ["in_progress", null, "Pending"],
  ["requested", null, "Pending"],
  ["waiting", null, "Pending"],
  ["pending", null, "Pending"],
  ["completed", "action_required", "Pending"],
  ["completed", "success", "Passed"],
  ["completed", "failure", "Failed"],
  ["completed", "timed_out", "Failed"],
  ["completed", "neutral", "None"],
  ["completed", "skipped", "None"],
  ["completed", "cancelled", "None"],
  ["completed", "stale", "None"],
] as const;
const STATUS_STATES = [
  ["pending", "Pending"],
  ["success", "Passed"],
  ["failure", "Failed"],
  ["error", "Failed"],
] as const;

/** A check in every status and conclusion, and a commit status in every state, each under two names. */
const checkStates = (world: World): ReadonlyArray<State> => {
  const { repository, head, marker } = world;
  const beside = statusAt(`${marker} beside`, "success");
  return [`${marker} one`, `${marker} two`].flatMap((name) => [
    ...RUN_STATES.map(([status, conclusion, state]): State => ({
      label: `run ${name} ${status} ${conclusion}`,
      delivery: deliver.checkRun("d", repository, head),
      // The run's own text is in the delivery. It is never in what the delivery shows, since a subject's answer holds none.
      body: {
        action: "completed",
        check_run: {
          ...runRow(head, name, status, conclusion),
          output: { title: name, summary: `notes on ${marker}` },
        },
      },
      answers: [
        pages(STATUS, statusPage(head, beside)),
        pages(RUNS, runPage(runRow(head, name, status, conclusion))),
      ],
      tells: Option.some([name, state]),
    })),
    ...STATUS_STATES.map(([written, state]): State => ({
      label: `status ${name} ${written}`,
      delivery: deliver.status("d", repository, head),
      body: { ...statusAt(name, written), sha: head },
      answers: [
        pages(STATUS, statusPage(head, beside, statusAt(name, written))),
        pages(RUNS, runPage()),
      ],
      tells: Option.some([name, state]),
    })),
  ]);
};

// DE2. Plants: map `cancelled` to `Failed`; read the review state in upper case only; leave `newest` out of `shows`.
it.effect.prop(
  "DE2 the fields a delivery shows stand in Subject.read's answer while the host holds the state it tells of, and not in the answer for a state that differs in one of them",
  { world: reviewCheckScene },
  ({ world }) =>
    Effect.gen(function* () {
      for (const states of [pullStates(world), reviewStates(world), checkStates(world)]) {
        const read = yield* Effect.forEach(states, (state) =>
          Effect.gen(function* () {
            const { touches, shows } = yield* described(
              world.repository,
              state.delivery,
              state.body,
            );
            if (touches._tag !== "subject") return yield* Effect.die("a subject is touched");
            const answer = yield* Subject.read(touches.subject).pipe(
              Effect.provide(host(state.answers, 10)),
            );
            return { ...state, shows, answer };
          }),
        );
        expect(read.length, "states are drawn").toBeGreaterThan(0);
        for (const told of read) {
          expect(told.shows !== undefined, `${told.label}: shows`).toBe(Option.isSome(told.tells));
          if (told.shows === undefined) continue;
          for (const held of read) {
            expect(holds(held.answer, told.shows), `${told.label} in ${held.label}`).toBe(
              same(told.tells, held.tells),
            );
          }
        }
      }
    }),
  run,
);

// ---- DE3

const authorJson = Schema.encodeSync(Author.Author);

// DE3. Plants: fail when `sender` does not decode; drop `shows` with a malformed sender; read `ghost` as an account.
it.effect.prop(
  "DE3 the sender is an account or the ghost; one that is missing or malformed gives no account, and a detail that does not decode gives no shows, but each keeps the other and still wakes",
  { world: reviewCheckScene, account: between(1, 1_000_000), below: between(-5, 0) },
  ({ world, account, below }) =>
    Effect.gen(function* () {
      const { repository, marker } = world;
      const senders: ReadonlyArray<readonly [label: string, body: Json, account: unknown]> = [
        [
          "account",
          { sender: { login: marker, id: account, type: "User" } },
          { _tag: "Account", account: { id: account, name: marker } },
        ],
        ["ghost", { sender: { login: "ghost", id: 10137, type: "User" } }, { _tag: "Ghost" }],
        ["null", { sender: null }, { _tag: "Ghost" }],
        ["missing", {}, undefined],
        ["text", { sender: marker }, undefined],
        ["no login", { sender: { id: account } }, undefined],
        ["an id as text", { sender: { login: marker, id: `${account}` } }, undefined],
        ["an id no account has", { sender: { login: marker, id: below } }, undefined],
      ];
      // One delivery of each event that shows something, whole and with its detail broken, and the whole repository's, which shows nothing.
      const [pull] = pullStates(world);
      const [review] = reviewStates(world);
      const [checkRun] = checkStates(world);
      const status = checkStates(world).find(({ delivery }) => delivery._tag === "status");
      if (!pull || !review || !checkRun || !status) return yield* Effect.die("states are drawn");
      const deliveries: ReadonlyArray<
        readonly [delivery: Webhook.Delivery, body: Json, shown: boolean]
      > = [
        ...[pull, review, checkRun, status].map(
          ({ delivery, body }) => [delivery, body, true] as const,
        ),
        [pull.delivery, { action: "opened", pull_request: { number: world.id.number } }, false],
        [
          review.delivery,
          { action: "submitted", review: { state: "approved", user: null } },
          false,
        ],
        [
          checkRun.delivery,
          {
            action: "completed",
            check_run: runRow(world.head, marker, "completed", "a word GitHub adds later"),
          },
          false,
        ],
        [status.delivery, { context: marker, state: "a word GitHub adds later" }, false],
        [deliver.repository("d", repository), { action: "edited" }, false],
      ];
      for (const [delivery, detail, shown] of deliveries) {
        const alone = yield* described(repository, delivery, detail);
        for (const [label, sender, expected] of senders) {
          const found = yield* described(repository, delivery, { ...detail, ...sender });
          const named = `${delivery._tag}, ${shown ? "whole" : "broken"}, sender ${label}`;
          expect(found.touches, `${named}: still wakes`).toEqual(alone.touches);
          expect(found.account && authorJson(found.account), named).toEqual(expected);
          expect("account" in found, `${named}: an unknown account is an absent key`).toBe(
            expected !== undefined,
          );
          expect("shows" in found, `${named}: shows`).toBe(shown);
          expect(found.shows, `${named}: the sender changes no shows`).toEqual(alone.shows);
        }
      }
    }),
  run,
);

// ---- DE5

/** GitHub's own words for what happened to a pull request, a review and a check run, and which of them change a field the delivery shows. */
const ACTIONS = {
  pull_request: {
    shows: [
      "opened",
      "synchronize",
      "closed",
      "reopened",
      "converted_to_draft",
      "ready_for_review",
    ],
    quiet: [
      "assigned",
      "unassigned",
      "labeled",
      "unlabeled",
      "locked",
      "unlocked",
      "milestoned",
      "demilestoned",
      "review_requested",
      "review_request_removed",
      "auto_merge_enabled",
      "auto_merge_disabled",
      "enqueued",
      "dequeued",
    ],
  },
  pull_request_review: { shows: ["submitted"], quiet: ["edited", "dismissed"] },
  check_run: { shows: ["created", "completed"], quiet: ["rerequested", "requested_action"] },
} as const;

/** What stands beside the action: nothing, or what an edit says it changed. */
const CHANGES: ReadonlyArray<readonly [changes: Json, title: boolean]> = [
  [{}, false],
  [{ changes: null }, false],
  [{ changes: {} }, false],
  [{ changes: { body: { from: "a title" } } }, false],
  [{ changes: { base: { ref: { from: "main" }, title: "x" } } }, false],
  [{ changes: { title: { from: "old" } } }, true],
  [{ changes: { body: { from: "old" }, title: { from: "" } } }, true],
];

// DE5. Plants: ignore the action; take an `edited` that does not name the title.
it.effect.prop(
  "DE5 a delivery shows its fields only when its action changed one of them: by each event's own list, and for a pull request's `edited` only when the title is among its changes; with any other action, one GitHub adds later or none it shows nothing, but wakes the same read and names the same account; a status, which has no action, always shows",
  { world: reviewCheckScene, later: Arbitrary.schema(Schema.String) },
  ({ world, later }) =>
    Effect.gen(function* () {
      const [pull] = pullStates(world);
      const [review] = reviewStates(world);
      const [checkRun] = checkStates(world);
      const status = checkStates(world).find(({ delivery }) => delivery._tag === "status");
      if (!pull || !review || !checkRun || !status) return yield* Effect.die("states are drawn");
      const sender = { sender: { login: world.marker, id: 7, type: "User" } };
      const events: ReadonlyArray<readonly [State, ReadonlySet<string>]> = [
        [pull, new Set(ACTIONS.pull_request.shows)],
        [review, new Set(ACTIONS.pull_request_review.shows)],
        [checkRun, new Set(ACTIONS.check_run.shows)],
      ];
      // Each event meets every other event's words too.
      const words = Object.values(ACTIONS).flatMap(({ shows, quiet }) => [...shows, ...quiet]);
      const told: ReadonlyArray<Json> = [
        ...new Set([...words, ...words.map((word) => word.toUpperCase()), later]),
      ].map((action) => ({ action }));
      for (const [{ delivery, body }, shows] of events) {
        const { action: _drawn, ...detail } = body;
        const whole = yield* described(world.repository, delivery, { ...body, ...sender });
        expect(whole.shows, `${delivery._tag}: its detail is whole`).toBeDefined();
        for (const action of [...told, {}, { action: null }, { action: ["opened"] }])
          for (const [changes, title] of CHANGES) {
            const found = yield* described(world.repository, delivery, {
              ...detail,
              ...sender,
              ...action,
              ...changes,
            });
            const word = action["action"];
            const expected =
              typeof word === "string" &&
              (shows.has(word) || (delivery._tag === "pull_request" && word === "edited" && title));
            const { shows: _shows, ...rest } = whole;
            expect(found, `${delivery._tag} ${JSON.stringify([action, changes])}`).toEqual(
              expected ? whole : rest,
            );
          }
      }
      const plain = yield* described(world.repository, status.delivery, status.body);
      expect(plain.shows, "status").toBeDefined();
      for (const action of told)
        expect(
          yield* described(world.repository, status.delivery, { ...status.body, ...action }),
        ).toEqual(plain);
    }),
  run,
);

// DE4. Plants: leave `describe` off the entry point; export `granted` from it.
it("DE4 scenario: the /github/webhook entry point gives the watch's events, describe and redeliverer, and no layer, no login and no grant", () => {
  // scenario: a module's export list is one fixed value; no generated input says what a module exports.
  expect(Object.keys(Webhook).toSorted(), "/github/webhook: exactly its own names").toEqual([
    "describe",
    "events",
    "redeliverer",
  ]);
  expect(Webhook.events, "the very events a watch wakes on").toBe(CodeHostGitHub.events);
  // type: checked by tsc, with the two types the entry point exports.
  expectTypeOf<keyof typeof Webhook>().toEqualTypeOf<"describe" | "events" | "redeliverer">();
  expectTypeOf<Webhook.Delivery>().toEqualTypeOf<CodeHostGitHub.Delivery>();
  expectTypeOf<Effect.Success<ReturnType<typeof Webhook.describe>>>().toEqualTypeOf<
    Option.Option<Webhook.Described>
  >();
});
