/**
 * What a webhook delivery describes: the subject it touches, the account GitHub names as its sender, and the fields an answer holds once
 * it shows the change. None of it is an answer: a delivery says where to look, and whom to credit if the read shows what it described.
 */
import { Effect, Match, Option, Schema } from "effect";

import * as Author from "../Author.ts";
import type { HostUnreadable } from "../Errors.ts";
import type { RepositoryPath } from "../RepositoryPath.ts";
import { Review } from "../Review.ts";
import { Subject } from "../Subject.ts";
import type { Delivery } from "./Deliveries.ts";
import { authorOf, changeRequest } from "./Pull.ts";
import { checkFromRun, statusState } from "./ReviewChecks.ts";
import { Pull } from "./Routes.ts";

/**
 * What one webhook delivery describes.
 *
 * @category models
 */
export interface Described {
  /** What to read again: one subject, or everything of the repository. */
  readonly touches:
    | { readonly _tag: "subject"; readonly subject: Subject }
    | { readonly _tag: "repository"; readonly repository: RepositoryPath };
  /** Who GitHub says made the change. No key when GitHub names nobody this can read. */
  readonly account?: Author.Author;
  /** Fields some object inside `Subject.read`'s answer holds once the answer shows this change. No key when the delivery's action changed no such field, or it cannot be told. */
  readonly shows?: Schema.JsonObject;
}

/** Where a delivery points, and how to read what it shows from its body. */
interface Placed {
  /** None when no read could ever be woken by it. */
  readonly touches: Option.Option<Described["touches"]>;
  /** No key when no one read shows the event. */
  readonly shows?: (
    body: unknown,
  ) => Effect.Effect<Schema.JsonObject, HostUnreadable | Schema.SchemaError>;
}

/**
 * GitHub sends the whole object with every action, so each body below also names the actions that change a field its delivery shows. Any other
 * action, or none, does not decode: a label must not claim the title someone else just wrote.
 */
const PullBody = Schema.Union([
  Schema.Struct({
    action: Schema.Literals([
      "opened",
      "synchronize",
      "closed",
      "reopened",
      "converted_to_draft",
      "ready_for_review",
    ]),
    pull_request: Pull,
  }),
  Schema.Struct({
    action: Schema.Literal("edited"),
    // An edit names what it changed: the title, the description or the target branch.
    changes: Schema.Struct({ title: Schema.Unknown }),
    pull_request: Pull,
  }),
]);
const ReviewBody = Schema.Struct({
  action: Schema.Literal("submitted"),
  review: Schema.Struct({
    state: Schema.String,
    user: Schema.Struct({ id: Schema.Unknown, login: Schema.Unknown }),
    commit_id: Schema.Unknown,
  }),
});
const CheckRunBody = Schema.Struct({
  action: Schema.Literals(["created", "completed"]),
  check_run: Schema.Struct({
    name: Schema.String,
    status: Schema.String,
    conclusion: Schema.Unknown,
  }),
});
/** A status has no action: each one is a new state of its context. */
const StatusBody = Schema.Struct({
  context: Schema.String,
  state: Schema.Literals(["pending", "success", "failure", "error"]),
});
const SenderBody = Schema.Struct({ sender: Pull.fields.user });

const pullShows = (asked: RepositoryPath) =>
  Effect.fnUntraced(function* (body: unknown) {
    const { pull_request } = yield* Schema.decodeUnknownEffect(PullBody)(body);
    const { _tag, newest, title } = yield* changeRequest(asked, pull_request);

    return { _tag, newest, title };
  });

/** The review states that answer. Webhooks write them in lower case and the read's route in upper case, so either is taken. */
const answers = new Map([
  ["APPROVED", "Approve"],
  ["CHANGES_REQUESTED", "AskForChanges"],
]);

const reviewShows = Effect.fnUntraced(function* (body: unknown) {
  const { review } = yield* Schema.decodeUnknownEffect(ReviewBody)(body);
  const { _tag, reviewer, commit } = yield* Schema.decodeUnknownEffect(Review)({
    // None for a note or a dismissed review, which `Review` then refuses.
    _tag: answers.get(review.state.toUpperCase()),
    reviewer: { id: review.user.id, name: review.user.login },
    commit: review.commit_id,
  });

  return { _tag, reviewer: { id: reviewer.id, name: reviewer.name }, commit };
});

const checkRunShows = Effect.fnUntraced(function* (body: unknown) {
  const { check_run } = yield* Schema.decodeUnknownEffect(CheckRunBody)(body);
  const { name, state } = yield* checkFromRun(check_run);

  return { name, state };
});

const statusShows = Effect.fnUntraced(function* (body: unknown) {
  const { context, state } = yield* Schema.decodeUnknownEffect(StatusBody)(body);

  return { name: context, state: statusState[state] };
});

/** A subject a watch could name. A number or commit no subject can hold is none: no watch is on it. */
const subject = (value: typeof Subject.Encoded): Placed["touches"] =>
  Option.map(Schema.decodeOption(Subject)(value), (found) => ({ _tag: "subject", subject: found }));

const placed = (repository: RepositoryPath, delivery: Delivery): Placed =>
  Match.valueTags(delivery, {
    pull_request: ({ payload }): Placed => ({
      touches: subject({ _tag: "changeRequest", repository, number: payload.pull_request.number }),
      shows: pullShows(repository),
    }),
    pull_request_review: ({ payload }): Placed => ({
      touches: subject({ _tag: "reviews", repository, number: payload.pull_request.number }),
      shows: reviewShows,
    }),
    check_run: ({ payload }): Placed => ({
      touches: subject({ _tag: "checks", repository, commit: payload.check_run.head_sha }),
      shows: checkRunShows,
    }),
    status: ({ payload }): Placed => ({
      touches: subject({ _tag: "checks", repository, commit: payload.sha }),
      shows: statusShows,
    }),
    repository: (): Placed => ({ touches: Option.some({ _tag: "repository", repository }) }),
    // No read of ref rules exists yet.
    repository_ruleset: (): Placed => ({ touches: Option.none() }),
  });

const parse = Schema.decodeUnknownOption(Schema.fromJsonString(Schema.Unknown));

const account = (body: unknown): Option.Option<Author.Author> =>
  Schema.decodeUnknownOption(SenderBody)(body).pipe(
    Option.flatMap(({ sender }) => Schema.decodeUnknownOption(Author.Author)(authorOf(sender))),
  );

/**
 * What a delivery describes to the listener of `asked`, the repository the delivery is for in the listener's own spelling. None for a
 * ruleset, which no read shows, and for an id no watch can hold.
 *
 * **Details**
 *
 * Call it only on the bytes `Webhook.verify` accepted. An account or a detail that does not decode is left out, and the delivery still
 * says where to look.
 *
 * @category readers
 */
export const describe = Effect.fnUntraced(function* (
  asked: RepositoryPath,
  delivery: Delivery,
  body: Uint8Array,
): Effect.fn.Return<Option.Option<Described>> {
  const { touches, shows } = placed(asked, delivery);
  if (Option.isNone(touches)) return Option.none();

  const json = Option.getOrUndefined(parse(new TextDecoder().decode(body)));
  const sender = account(json);
  const shown = shows === undefined ? Option.none() : yield* Effect.option(shows(json));

  return Option.some({
    touches: touches.value,
    ...(Option.isSome(sender) ? { account: sender.value } : {}),
    ...(Option.isSome(shown) ? { shows: shown.value } : {}),
  });
});
