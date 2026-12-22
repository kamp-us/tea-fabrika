import type { RepositoryPath } from "@kalfa/codehost";
import * as changerequest from "@kalfa/fabrika/changerequest";
import * as Ref from "@kalfa/git/Ref";
import { EntryId } from "@kalfa/ledger";
import { BranchHosts, type BranchSettings, ChangeHosts, Pack, PackRefused } from "@kalfa/os";
import type { PublishingHost } from "@kalfa/os/node";
import { type Process, Tool } from "@kalfa/program";
import { InboxLedger, ProcessLedger } from "@kalfa/program/ledger";
import { Context, type Duration, Effect, Option, Schedule, Schema } from "effect";

import type { buildPacks } from "./Packs.ts";

type Input = typeof changerequest.publish.input.Type;
const { message: Message } = changerequest.publish.input.fields;
const readSent = Schema.decodeUnknownOption(Schema.toCodecJson(Message));
const isSame = Schema.toEquivalence(Message);

/** The whole message of a saved inbox entry, when it is the request this use carries. */
const storedOf = (body: Schema.Json, message: Input["message"]) =>
  Schema.decodeUnknownOption(ProcessLedger.Addressed)(body).pipe(
    Option.map((mail) => mail.message),
    Option.filter((sent) => Option.exists(readSent(sent), (read) => isSame(read, message))),
  );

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
  const services = Effect.fnUntraced(function* (host: PublishingHost) {
    const scope = yield* Effect.scope;
    const hosts = Context.make(BranchHosts, yield* BranchHosts).pipe(
      Context.add(ChangeHosts, yield* ChangeHosts),
    );
    const waiting = new Set<string>();
    /** How each request ended whose asker has not been told yet. A new runner is handed them again, and finds the same answers. */
    const ended = new Map<string, changerequest.Answer>();
    const keyOf = (recipient: string | undefined, request: string) => `${recipient}/${request}`;
    /** The request as its sender saved it, with the process it was sent to. None when no later look can find it either. */
    const savedOf = Effect.fnUntraced(function* ({ id, message }: Input) {
      const recipient = yield* ProcessLedger.Recipient;
      const { holder, life } =
        (yield* ProcessLedger.registrationsOn(host.ledger)).find(
          (known) => known.holder !== undefined && known.holder.id === recipient,
        ) ?? {};
      // A process still starting has no life saved yet, and reads as gone too.
      if (
        !holder?.room ||
        (life?.started && life.fate._tag === "gone") ||
        holder.program !== name ||
        holder.version !== version
      ) {
        yield* Effect.logWarning("a publish stops, its process has ended or changed");
        return;
      }
      const { process, room } = holder;
      const { entry } = yield* host.ledger.transaction((tx) => ({
        entry: tx.get(InboxLedger.streamOf(process), EntryId.make(id)),
      }));
      // `bind` compares the whole saved message, and the one here has lost every key the program does not know.
      const stored = Option.flatMap(entry, ({ body }) => storedOf(body, message));
      if (Option.isSome(stored)) return { process, room, message: stored.value };
      yield* Effect.logWarning("a publish stops, it is not the saved request");
      return;
    });
    const publish = Effect.fnUntraced(function* (
      { args, id, change, message }: Input,
      { process, room }: { readonly process: typeof Process.Name.Type; readonly room: string },
      { recipient, senders }: Effect.Success<ReturnType<PublishingHost["asker"]>>,
    ) {
      if (args.repository !== repository) return refused("denied");
      if (!Schema.is(Ref.BranchName)(args.branch)) return refused("host");
      const binding = {
        project,
        computer,
        room,
        senders,
        name: process,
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
          ? { _tag: "propose", target, ...wholeOf(message.data, args) }
          : { _tag: "push", target, change, ...message.data };
      return yield* host.publish(binding, ask).pipe(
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
      const saved = yield* savedOf(input);
      if (!saved) return true;
      const request = [name, version, id, saved.message] as const;
      const asker = yield* host.asker(...request).pipe(
        // The saved request does not fit its own sender, place or project. No later look can change that.
        Effect.catchIf(
          (error) => error.reason === "invalid",
          () => Effect.logWarning("a publish stops, its saved request does not hold"),
        ),
      );
      if (!asker) return true;
      // The request goes to its end first, whoever may hear of it. For an asker who lost access that end takes no more writes.
      const key = keyOf(asker.recipient, id);
      const answer = ended.get(key) ?? (yield* publish(input, saved, asker));
      ended.set(key, answer);
      // Only an asker who still has access is answered. Until then this fails, and is tried again.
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
            // The saved request holds other content than this one. No later look can change that.
            Effect.as(error._tag === "BranchRefused" && error.reason === "duplicate"),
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
