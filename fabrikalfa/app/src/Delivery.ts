import type { RepositoryPath } from "@kalfa/codehost";
import * as deliver from "@kalfa/fabrika/deliver";
import { answering, type BranchSettings, Pack, PackRefused, QueueHosts } from "@kalfa/os";
import type { QueueingHost } from "@kalfa/os/node";
import { Tool } from "@kalfa/program";
import { Context, type Duration, Effect, Schedule, Schema } from "effect";

import { powers } from "./LocalSettings.ts";
import type { buildPacks } from "./Packs.ts";
import { isWithin } from "./Reservations.ts";

type Input = typeof deliver.follow.input.Type;

interface Options {
  /** The one repository whose changes this app queues. */
  readonly repository: RepositoryPath.RepositoryPath;
  /** The reviewed rows that say which program may queue changes. */
  readonly relationships: readonly ReturnType<typeof BranchSettings.relationship>["Type"][];
  /** The paths that count as CI beside `.github/**`, the project's file and this app's settings: the values of `delivery.ci`. */
  readonly ci: readonly string[];
  /** How long a delivery waits before it looks at the host again. */
  readonly poll: Duration.Duration;
}

/**
 * Follows the `deliver` program's requests on this app's change host, and answers each one as its own asker, once what it saw last is not
 * so any more. `QueueHosts` is taken here and not by `services`: what runs a project's programs hands them all it was itself given, and
 * no program may reach the host's queue.
 * The hosts it takes must outlive each runner opened on it.
 */
export const installDelivery = Effect.fn("fabrikalfa.delivery.install")(function* (
  pack: Effect.Success<ReturnType<typeof buildPacks>>,
  { repository, relationships, ci, poll }: Options,
) {
  const selected = yield* pack.inspect("/packs/fabrika", "deliver");
  const loaded = yield* pack.resolve(selected);
  if (!Pack.matches(loaded, deliver)) return yield* new PackRefused({ reason: "mismatch" });
  const { program, version, name } = loaded;
  const { project, computer } = selected.read;
  const hosts = yield* QueueHosts;
  const binding = {
    entry: loaded,
    repository,
    relationships,
    ci: [...powers, ...ci],
    within: isWithin,
  };
  const services = Effect.fnUntraced(function* (host: QueueingHost) {
    const scope = yield* Effect.scope;
    const waiting = new Set<string>();
    const read = answering(host.ledger, { project, place: computer }, { name, version });
    /** Whether this question is over. False means look again later. */
    const run = Effect.fnUntraced(function* ({ id, message, seen, token }: Input) {
      const asker = yield* read(id);
      if (asker._tag === "Gone") {
        yield* Effect.logWarning("a delivery stops, its process has ended or changed");
        return true;
      }
      const request: Parameters<QueueingHost["bind"]> = [name, version, id, asker.message];
      // What became of a sent request is saved whoever may hear of it. For an asker who lost access nothing is sent.
      const look = yield* host
        .queue(request, binding, message)
        .pipe(Effect.provideService(QueueHosts, hosts));
      if (asker._tag === "Lost" || (seen && deliver.isSameLook(seen, look))) return false;
      // It may be down or without access by now. Then this fails, and the next look says which.
      const original = yield* host.bind(...request);
      const { commit } = message.data;
      const reply = { _tag: "@followed", data: Tool.succeed(token, { id, commit, look }) };
      return yield* original.answer(
        token.id,
        yield* Schema.decodeUnknownEffect(Schema.Json)(reply),
      );
    });
    const call = Effect.fnUntraced(function* (input: Input) {
      const key = input.token.id;
      if (waiting.has(key)) return;
      waiting.add(key);
      yield* run(input).pipe(
        Effect.catch((error) =>
          Effect.logWarning("delivery pending", error._tag).pipe(
            // It is not the saved request, its process is gone, or this question has another answer already. No later look can change that.
            Effect.as(
              error._tag === "BranchRefused" ||
                (error._tag === "SendFailed" &&
                  (error.reason === "invalid" || error.reason === "conflict")),
            ),
          ),
        ),
        // A defect, such as a row that does not read, must not end the work without a word.
        Effect.catchDefect(() =>
          Effect.logWarning("delivery pending", "defect").pipe(Effect.as(false)),
        ),
        Effect.repeat({ while: (done) => !done, schedule: Schedule.spaced(poll) }),
        Effect.ensuring(
          Effect.sync(() => {
            waiting.delete(key);
          }),
        ),
        Effect.forkIn(scope),
      );
    });
    // The jobs that are over ask nothing any more, also those that ended before this project last closed.
    yield* host.settleEnded.pipe(
      Effect.provideService(QueueHosts, hosts),
      Effect.catchDefect(() => Effect.logWarning("deliveries pending", "defect")),
      Effect.repeat(Schedule.spaced(poll)),
      Effect.forkIn(scope),
    );
    return Context.make(deliver.Follow, { contract: deliver.follow, call });
  });
  return { program, version, services };
});
