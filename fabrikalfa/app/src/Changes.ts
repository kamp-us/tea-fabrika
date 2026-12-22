import type { RepositoryPath } from "@kalfa/codehost";
import * as changerequest from "@kalfa/fabrika/changerequest";
import * as Ref from "@kalfa/git/Ref";
import { EntryId } from "@kalfa/ledger";
import {
  askers,
  BranchHosts,
  type BranchSettings,
  ChangeHosts,
  Pack,
  PackRefused,
} from "@kalfa/os";
import type { PublishingHost } from "@kalfa/os/node";
import { Tool } from "@kalfa/program";
import { ProcessLedger } from "@kalfa/program/ledger";
import { Context, type Duration, Effect, Option, Schedule, Schema } from "effect";

import type { buildPacks } from "./Packs.ts";

type Input = typeof changerequest.publish.input.Type;
const { message: Message } = changerequest.publish.input.fields;
const readSent = Schema.decodeUnknownOption(Schema.toCodecJson(Message));
const isSame = Schema.toEquivalence(Message);

/** Whether the saved message is the request this use carries, which has lost every key the program does not know. */
const isSent = (saved: Schema.Json, message: Input["message"]) =>
  Option.exists(readSent(saved), (sent) => isSame(sent, message));

/** A `propose` with nothing left out. It reads the saved request alone, so every try asks the host for the same change. */
const wholeOf = (
  data: Extract<Input["message"], { _tag: "propose" }>["data"],
  { branch }: Input["args"],
) => {
  const lines = data.commits[0]?.message.split(/[\r\n]+/u) ?? [];
  const title = lines.map((line) => line.trim()).find((line) => line !== "") ?? branch;
  return { title, description: "", ...data };
};

interface Options {
  /** The one repository whose changes this app publishes. */
  readonly repository: RepositoryPath.RepositoryPath;
  /** The reviewed rows that say which program may push which branches. */
  readonly relationships: readonly ReturnType<typeof BranchSettings.relationship>["Type"][];
  /** How long a publish waits before it looks at the host again. */
  readonly poll: Duration.Duration;
}

const refused = (why: changerequest.Why): changerequest.Answer => ({
  _tag: "refused",
  why,
  head: null,
});

/** Runs the `changerequest` program's publishes on this app's change host, and answers each one as its own asker. The hosts it takes must outlive each runner opened on it. */
export const installChanges = Effect.fn("fabrikalfa.changes.install")(function* (
  pack: Effect.Success<ReturnType<typeof buildPacks>>,
  { repository, relationships, poll }: Options,
) {
  const selected = yield* pack.inspect("/packs/fabrika", "changerequest");
  const loaded = yield* pack.resolve(selected);
  if (!Pack.matches(loaded, changerequest)) return yield* new PackRefused({ reason: "mismatch" });
  const { program, version, name } = loaded;
  const { project, computer } = selected.read;
  // Taken now, as `installDelivery` does, so that whoever opens the runner need not hold them.
  const hosts = Context.make(BranchHosts, yield* BranchHosts).pipe(
    Context.add(ChangeHosts, yield* ChangeHosts),
  );
  const services = Effect.fnUntraced(function* (host: PublishingHost) {
    const scope = yield* Effect.scope;
    const waiting = new Set<string>();
    /** How each request ended whose asker has not been told yet. A new runner is handed them again, and finds the same answers. */
    const ended = new Map<string, changerequest.Answer>();
    const keyOf = (recipient: string | undefined, request: string) => `${recipient}/${request}`;
    const read = askers(host.ledger, { project, place: computer }, { name, version });
    const publish = Effect.fnUntraced(function* (
      { args, id, change, message }: Input,
      request: Parameters<PublishingHost["bind"]>,
    ) {
      if (args.repository !== repository) return refused("denied");
      if (!Schema.is(Ref.BranchName)(args.branch)) return refused("host");
      const binding = {
        entry: loaded,
        repository,
        branch: args.branch,
        request: EntryId.make(id),
        relationships,
      };
      const { target } = args;
      const ask =
        message._tag === "propose"
          ? { _tag: "propose", target, ...wholeOf(message.data, args) }
          : { _tag: "push", target, change, ...message.data };
      return yield* host.publish(request, binding, ask).pipe(
        Effect.provideContext(hosts),
        Effect.catchTag("BranchRefused", (error) =>
          // No try can hold such a request, for example a base that is no commit id, and nothing was sent for it.
          error.reason === "invalid" ? Effect.succeed(refused("host")) : Effect.fail(error),
        ),
      );
    });
    /** Whether the publish is over. False means try again later. */
    const run = Effect.fnUntraced(function* (input: Input) {
      const { id, token } = input;
      const key = keyOf(yield* ProcessLedger.Recipient, id);
      const asker = yield* read(id);
      if (asker._tag === "Gone") {
        ended.delete(key);
        yield* Effect.logWarning("a publish stops, its process has ended or changed");
        return true;
      }
      if (asker._tag === "Held") return false;
      if (!isSent(asker.message, input.message)) {
        yield* Effect.logWarning("a publish stops, it is not the saved request");
        return true;
      }
      const request: Parameters<PublishingHost["bind"]> = [name, version, id, asker.message];
      // The request goes to its end first, whoever may hear of it. For an asker who lost access that end takes no more writes.
      const answer = ended.get(key) ?? (yield* publish(input, request));
      ended.set(key, answer);
      if (asker._tag === "Lost") return false;
      // It may be down or without access by now. Then this fails, and the next look says which.
      const original = yield* host.bind(...request);
      const reply = { _tag: "@published", data: Tool.succeed(token, { request: id, answer }) };
      const told = yield* original.answer(
        token.id,
        yield* Schema.decodeUnknownEffect(Schema.Json)(reply),
      );
      if (told) ended.delete(key);
      return told;
    });
    const call = Effect.fnUntraced(function* (input: Input) {
      const key = input.token.id;
      if (waiting.has(key)) return;
      waiting.add(key);
      yield* run(input).pipe(
        Effect.catch((error) =>
          Effect.logWarning("publish pending", error._tag).pipe(
            // The saved request holds other content than this one, or does not fit its own sender. No later look can change that.
            Effect.as(
              (error._tag === "BranchRefused" && error.reason === "duplicate") ||
                (error._tag === "SendFailed" && error.reason === "invalid"),
            ),
          ),
        ),
        // A defect, such as a row that does not read, must not end the work without a word.
        Effect.catchDefect(() =>
          Effect.logWarning("publish pending", "defect").pipe(Effect.as(false)),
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
    return Context.make(changerequest.Publish, { contract: changerequest.publish, call }).pipe(
      Context.add(changerequest.Outcome, {
        contract: changerequest.outcome,
        call: ({ request }) =>
          Effect.map(
            ProcessLedger.Recipient,
            (recipient) => ended.get(keyOf(recipient, request)) ?? null,
          ),
      }),
    );
  });
  return { program, version, services };
});
