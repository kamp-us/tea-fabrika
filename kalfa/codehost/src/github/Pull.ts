import { Effect, Match, Option, Redacted, Schema } from "effect";

import * as ChangeRequest from "../ChangeRequest.ts";
import { HostUnreadable } from "../Errors.ts";
import type { RepositoryPath } from "../RepositoryPath.ts";
import type { Pull } from "./Routes.ts";

/** GitHub resolves the base repository without regard to case. Translation keeps the asked spelling. */
export const hasBase = (asked: RepositoryPath, pull: Pull): boolean =>
  asked.toLowerCase() === pull.base.repo.full_name.toLowerCase();

type Tag = ChangeRequest.ChangeRequest["_tag"];

/**
 * The class of a pull request. Only `merged_at` says merged: GitHub writes a `merge_commit_sha` on pulls it only test-merged.
 * A closed draft is closed. A merged pull that is still open is none: GitHub never sends one, and an answer that cannot be is
 * not read.
 */
const classOf = (pull: Pull): Option.Option<Tag> =>
  Match.value(pull.state).pipe(
    Match.when("closed", () => Option.some<Tag>(pull.merged_at === null ? "Closed" : "Merged")),
    Match.when("open", () =>
      pull.merged_at === null
        ? Option.some<Tag>(pull.draft === true ? "Draft" : "Open")
        : Option.none(),
    ),
    Match.exhaustive,
  );

// GitHub's reserved login of the stand-in account it gives a deleted account's work. GitHub reserves the name, so no person holds it.
const GHOST = "ghost";

/**
 * An author of a pull request or a comment, in the core's encoded form: GitHub says a deleted account two ways, `user: null` and its `ghost` stand-in, and both
 * are the ghost. Any other login is an account, one that only starts or ends with `ghost` too.
 */
export const authorOf = (user: Pull["user"]) =>
  user === null || user.login === GHOST
    ? { _tag: "Ghost" as const }
    : { _tag: "Account" as const, account: { id: user.id, name: user.login } };

/**
 * A pull request of the repository asked, as a change request. It is written in the core's encoded form and decoded by the
 * core's Schema, so every check of the core's words runs. The id is the asked path, never GitHub's spelling, and so is the
 * source of a pull from the repository itself, told by GitHub's repository id. GitHub's `null` for a deleted fork is the core's
 * `null`, a source repository that is gone. A gone fork is never the asked repository: GitHub answered from that one. A deleted
 * author is the ghost, however GitHub says it.
 */
export const changeRequest = (
  asked: RepositoryPath,
  pull: Pull,
): Effect.Effect<ChangeRequest.ChangeRequest, HostUnreadable> =>
  Option.match(classOf(pull), {
    onNone: () => Effect.fail(new HostUnreadable({})),
    onSome: (tag) =>
      Schema.decodeUnknownEffect(ChangeRequest.ChangeRequest)({
        _tag: tag,
        id: { repository: asked, number: pull.number },
        source: {
          repository:
            pull.head.repo === null
              ? null
              : pull.head.repo.id === pull.base.repo.id
                ? asked
                : pull.head.repo.full_name,
          name: pull.head.ref,
        },
        target: pull.base.ref,
        newest: pull.head.sha,
        title: pull.title,
        description: pull.body ?? "",
        author: authorOf(pull.user),
        ...(tag === "Merged" ? { mergedAs: pull.merge_commit_sha } : {}),
      }).pipe(Effect.mapError((cause) => new HostUnreadable({ cause: Redacted.make(cause) }))),
  });
