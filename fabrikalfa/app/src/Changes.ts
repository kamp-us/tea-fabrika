import type { RepositoryPath } from "@kalfa/codehost";
import * as changerequest from "@kalfa/fabrika/changerequest";
import * as Ref from "@kalfa/git/Ref";
import { EntryId, Ledger } from "@kalfa/ledger";
import {
  BranchHosts,
  type BranchSettings,
  ChangeHosts,
  Pack,
  PackRefused,
  Publications,
} from "@kalfa/os";
import type { ProjectHost } from "@kalfa/os/node";
import { Tool } from "@kalfa/program";
import { ProcessLedger } from "@kalfa/program/ledger";
import { Context, type Duration, Effect, Schedule, Schema } from "effect";

import type { buildPacks } from "./Packs.ts";

type Input = typeof changerequest.publish.input.Type;

interface Options {
  /** The one repository whose changes this app publishes. */
  readonly repository: RepositoryPath.RepositoryPath;
  /** The reviewed rows that say which program may push which branches. */
  readonly relationships: readonly ReturnType<typeof BranchSettings.relationship>["Type"][];
  /** How long a publish waits before it looks at the host again. */
  readonly poll: Duration.Duration;
}

interface Host extends ProjectHost {
  /** The Ledger that writes as the project's runner. The rows a publish saves are refused from any other writer. */
  readonly runner: Ledger["Service"];
}

const refused = (why: changerequest.Why): changerequest.Answer => ({
  _tag: "refused",
  why,
  head: null,
});

/** Runs the `changerequest` program's publishes on this app's change host, and answers each one as its own asker. */
export const installChanges = Effect.fn("fabrikalfa.changes.install")(function* (
  pack: Effect.Success<ReturnType<typeof buildPacks>>,
  { repository, relationships, poll }: Options,
) {
  const selected = yield* pack.inspect("/packs/fabrika", "changerequest");
  const loaded = yield* pack.resolve(selected);
  if (!Pack.matches(loaded, changerequest)) return yield* new PackRefused({ reason: "mismatch" });
  const { program, version, name } = loaded;
  const { project, computer } = selected.read;
  const services = Effect.fnUntraced(function* ({ ledger, bind, runner }: Host) {
    const scope = yield* Effect.scope;
    const hosts = Context.make(Ledger, runner).pipe(
      Context.add(BranchHosts, yield* BranchHosts),
      Context.add(ChangeHosts, yield* ChangeHosts),
    );
    const waiting = new Set<string>();
    const publish = Effect.fnUntraced(function* (
      { args, id, change, message }: Input,
      { recipient, senders }: Effect.Success<ReturnType<ProjectHost["bind"]>>,
    ) {
      if (args.repository !== repository) return refused("denied");
      if (!Schema.is(Ref.BranchName)(args.branch)) return refused("host");
      const { holder } =
        (yield* ProcessLedger.registrationsOn(ledger)).find(
          (known) => known.holder?.id === recipient,
        ) ?? {};
      if (!holder?.room) return;
      const binding = {
        project,
        computer,
        room: holder.room,
        senders,
        name: holder.process,
        id: recipient,
        entry: loaded,
        repository,
        branch: args.branch,
        request: EntryId.make(id),
        relationships,
      };
      const { target } = args;
      const ask =
        message._tag === "propose"
          ? { _tag: "propose", target, ...message.data }
          : { _tag: "push", target, change, ...message.data };
      return yield* Publications.bind(binding)
        .publish(ask)
        .pipe(
          Effect.provideContext(hosts),
          Effect.catchTag("BranchRefused", (error) =>
            // No try can hold such a request, for example a base that is no commit id, and nothing was sent for it.
            error.reason === "invalid" ? Effect.succeed(refused("host")) : Effect.fail(error),
          ),
        );
    });
    /** Whether the publish is over. False means try again later. */
    const run = Effect.fnUntraced(function* (input: Input) {
      const { id, message, token } = input;
      const original = yield* bind(
        name,
        version,
        id,
        yield* Schema.decodeUnknownEffect(Schema.Json)(message),
      );
      const answer = yield* publish(input, original);
      if (!answer) return false;
      const reply = { _tag: "@published", data: Tool.succeed(token, { request: id, answer }) };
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
          Effect.logWarning("publish pending", error._tag).pipe(
            // The saved request holds other content than this one. No later look can change that.
            Effect.as(error._tag === "BranchRefused" && error.reason === "duplicate"),
          ),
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
    return Context.make(changerequest.Publish, { contract: changerequest.publish, call });
  });
  return { program, version, services };
});
