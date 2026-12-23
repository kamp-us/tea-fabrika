import { ChangeRequest, Errors, Read, type RepositoryPath } from "@kalfa/codehost";
import * as changerequest from "@kalfa/fabrika/changerequest";
import * as Ref from "@kalfa/git/Ref";
import { EntryId, Ledger } from "@kalfa/ledger";
import {
  AcceptedEdits,
  answering,
  BranchHosts,
  type BranchSettings,
  ChangeHosts,
  judgeSets,
  Pack,
  PackRefused,
  Publications,
} from "@kalfa/os";
import type { PublishingHost } from "@kalfa/os/node";
import { type Process, Tool } from "@kalfa/program";
import { ProcessLedger } from "@kalfa/program/ledger";
import { Context, type Duration, Effect, Option, Redacted, Result, Schedule, Schema } from "effect";

import { placeOf } from "./ChangePlaces.ts";
import type { buildPacks } from "./Packs.ts";
import { unavailable } from "./TicketHistory.ts";

type Input = typeof changerequest.publish.input.Type;
type Question = typeof changerequest.watch.input.Type;
const { message: Message } = changerequest.publish.input.fields;
const readSent = Schema.decodeUnknownOption(Schema.toCodecJson(Message));
const isSame = Schema.toEquivalence(Message);

/** Whether the saved message is the request this use carries, which has lost every key the program does not know. */
const isSent = (saved: Schema.Json, message: Input["message"]) =>
  Option.exists(readSent(saved), (sent) => isSame(sent, message));

interface Options {
  /** The one repository whose changes this app publishes. */
  readonly repository: RepositoryPath.RepositoryPath;
  /** The branch that a change goes to when its writer was not told another one. */
  readonly target: Ref.BranchName;
  /** The reviewed rows that say which program may push which branches. */
  readonly relationships: readonly ReturnType<typeof BranchSettings.relationship>["Type"][];
  /** How long a publish or a watch waits before it looks at the host again. */
  readonly poll: Duration.Duration;
}

const refused = (why: changerequest.Why) => ({
  _tag: "refused" as const,
  why,
  head: null,
});

const isLive = Schema.is(Schema.Union([ChangeRequest.Open, ChangeRequest.Draft]));
const partial = new Errors.HostUnreadable({ cause: Redacted.make("the change is not there") });

/** Runs the `changerequest` program's publishes on this app's change host, and answers each one as its own asker. It also watches each open
 * change of the program for patch sets that no request made, and tells them under the job that pushed last. The hosts it takes, and the
 * `AcceptedEdits` that says which edit a sender may name, must outlive each runner opened on it. */
export const installChanges = Effect.fn("fabrikalfa.changes.install")(function* (
  pack: Effect.Success<ReturnType<typeof buildPacks>>,
  { repository, target, relationships, poll }: Options,
) {
  const selected = yield* pack.inspect("/packs/fabrika", "changerequest");
  const loaded = yield* pack.resolve(selected);
  if (!Pack.matches(loaded, changerequest)) return yield* new PackRefused({ reason: "mismatch" });
  const { program, version, name } = loaded;
  const { project, computer } = selected.read;
  // Taken now, as `installDelivery` does, so that whoever opens the runner need not hold them.
  const hosts = Context.make(BranchHosts, yield* BranchHosts).pipe(
    Context.add(ChangeHosts, yield* ChangeHosts),
    Context.add(AcceptedEdits, yield* AcceptedEdits),
  );
  const services = Effect.fnUntraced(function* (host: PublishingHost) {
    const scope = yield* Effect.scope;
    const waiting = new Set<string>();
    /** How each request ended whose asker has not been told yet. A new runner is handed them again, and finds the same answers. */
    const ended = new Map<string, changerequest.Answer>();
    const keyOf = (recipient: string | undefined, request: string) => `${recipient}/${request}`;
    const read = answering(host.ledger, { project, place: computer }, { name, version });
    /**
     * Where a request goes, with all that its writer was started without. What was saved of the request already stays as it was, so a new
     * target in the project's file changes no request that is on its way. `answer` is the saved end of one that was named here.
     */
    const placed = Effect.fnUntraced(function* (
      { args, id }: Pick<Input, "args" | "id">,
      process: typeof Process.Name.Type,
      writer: typeof Process.Id.Type,
    ) {
      const { repository: at, branch, target: to } = args;
      if (at !== undefined && branch !== undefined && to !== undefined)
        return { repository: at, branch, target: to, answer: undefined };
      const request = EntryId.make(id);
      const found = yield* host.ledger.transaction((tx) =>
        Result.gen(function* () {
          const rows = yield* Result.mapError(Publications.requests(tx, { project }), unavailable);
          const row = rows.find((one) => one.id === writer && one.request === request);
          const asked = { args, name: process, id: writer, request, row };
          const place = yield* placeOf(tx, { project, repository }, asked);
          return { ...place, target: to ?? row?.target ?? target, answer: row?.answer };
        }),
      );
      return yield* Effect.fromResult(found);
    });
    const publish = Effect.fnUntraced(function* (
      { id, change, message }: Input,
      { branch, target, ...place }: Effect.Success<ReturnType<typeof placed>>,
      request: Parameters<PublishingHost["bind"]>,
    ) {
      if (place.answer) return place.answer;
      if (place.repository !== repository) return refused("denied");
      // No branch was given, and the job holds no ticket to name one after.
      if (branch === undefined) return refused("edit");
      if (!Schema.is(Ref.BranchName)(branch)) return refused("host");
      const binding = {
        entry: loaded,
        repository,
        branch,
        request: EntryId.make(id),
        relationships,
      };
      const ask =
        message._tag === "propose"
          ? { _tag: "propose", target, description: "", commits: [], ...message.data }
          : { _tag: "push", target, change, ...message.data };
      return yield* host.publish(request, binding, ask).pipe(
        Effect.provideContext(hosts),
        Effect.catchTag("BranchRefused", (error) =>
          // No try can hold such a request, for example a target that is no branch name, and nothing was sent for it.
          error.reason === "invalid" ? Effect.succeed(refused("host")) : Effect.fail(error),
        ),
      );
    });
    /** Whether the publish is over. False means try again later. */
    const run = Effect.fnUntraced(function* (input: Input) {
      const { id, token } = input;
      const recipient = yield* ProcessLedger.Recipient;
      const key = keyOf(recipient, id);
      const asker = yield* read(id);
      if (asker._tag === "Gone" || !recipient) {
        ended.delete(key);
        yield* Effect.logWarning("a publish stops, its process has ended or changed");
        return true;
      }
      if (!isSent(asker.message, input.message)) {
        yield* Effect.logWarning("a publish stops, it is not the saved request");
        return true;
      }
      const request: Parameters<PublishingHost["bind"]> = [name, version, id, asker.message];
      // The request goes to its end first, whoever may hear of it. For an asker who lost access that end takes no more writes.
      let answer = ended.get(key);
      if (!answer) {
        const place = yield* placed(input, asker.process, recipient);
        const end = yield* publish(input, place, request);
        answer = end._tag === "pushed" ? { ...end, repository: place.repository } : end;
        ended.set(key, answer);
      }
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
    /** The newest push of each writer that a watch was asked for. That watch alone tells what others push. */
    const newest = new Map<string | undefined, number>();
    /** Every patch set of a change, and whether it can get another one. The state is read first, so an ended change has no set after these. */
    const setsOf = Effect.fnUntraced(function* (number: number) {
      const { host: from, patchSets } = Context.get(hosts, ChangeHosts);
      const id = new ChangeRequest.ChangeRequestId({
        repository,
        number: ChangeRequest.ChangeNumber.make(number),
      });
      const change = yield* from.get(Read.Read.changeRequest(id));
      const sets = yield* patchSets(id);
      // A host that does not find the change has not read it. That is never a change with no patch sets.
      if (Option.isNone(change) || Option.isNone(sets)) return yield* partial;
      return { sets: sets.value, over: !isLive(change.value) };
    });
    /** One look for patch sets that no request of this writer made. True once this question has its answer, or can have none. */
    const lookOut = (question: Question) => {
      /** The last patch set of the last look that found nothing to tell. No request of ours can change what it said. */
      let quiet = 0;
      return Effect.gen(function* () {
        const { id, own, change, after, token } = question;
        const recipient = yield* ProcessLedger.Recipient;
        const asker = yield* read(id);
        if (asker._tag === "Gone" || !recipient) {
          yield* Effect.logInfo("a change watch stops, its process has ended or changed");
          return true;
        }
        const { branch, ...place } = yield* placed(question, asker.process, recipient);
        // Its push was for these, so only a project that publishes another repository since then has none of them.
        if (place.repository !== repository || !Schema.is(Ref.BranchName)(branch)) {
          yield* Effect.logWarning(
            "a change watch stops, this project publishes another repository",
          );
          return true;
        }
        // Nobody can be told now. What there is to tell stays on the host, for this watch or for the next job's.
        if (asker._tag !== "Live") return false;
        const tell = Effect.fnUntraced(function* (found: Omit<changerequest.Watched, "_tag">) {
          const original = yield* host.bind(name, version, id, asker.message);
          const reply = { _tag: "@watched", data: Tool.succeed(token, found) };
          return yield* original.answer(
            token.id,
            yield* Schema.decodeUnknownEffect(Schema.Json)(reply),
          );
        });
        if ((newest.get(recipient) ?? own) > own) return yield* tell({ own, sets: [], over: true });
        const { sets, over } = yield* setsOf(change);
        const last = sets.at(-1)?.patchSet ?? 0;
        if (!over && last === quiet) return false;
        const at = { project, repository, branch, writer: recipient };
        const judged = yield* judgeSets(at, sets).pipe(
          Effect.provideContext(hosts),
          Effect.provideService(Ledger, host.ledger),
        );
        if (Option.isNone(judged)) return false;
        const outside = judged.value
          .filter(({ patchSet, isOurs }) => patchSet > after && !isOurs)
          .map(({ patchSet, commit, account }) => ({
            patchSet,
            commit,
            // A blank name names nobody.
            account: account?.trim() ? account : null,
          }));
        if (over || outside.length) return yield* tell({ own, sets: outside, over });
        quiet = last;
        return false;
      });
    };
    /** Runs one piece of work again and again until it is over, once for each use. */
    const until = Effect.fnUntraced(function* <E extends { readonly _tag: string }>(
      key: string,
      what: string,
      work: Effect.Effect<boolean, E>,
      /** Whether no later look can change this error. */
      isLast: (error: E) => boolean,
    ) {
      if (waiting.has(key)) return;
      waiting.add(key);
      yield* work.pipe(
        Effect.catch((error) => Effect.logWarning(what, error._tag).pipe(Effect.as(isLast(error)))),
        // A defect, such as a row that does not read, must not end the work without a word.
        Effect.catchDefect(() => Effect.logWarning(what, "defect").pipe(Effect.as(false))),
        Effect.repeat({ while: (done) => !done, schedule: Schedule.spaced(poll) }),
        Effect.ensuring(
          Effect.sync(() => {
            waiting.delete(key);
          }),
        ),
        Effect.forkIn(scope),
      );
    });
    const call = (input: Input) =>
      until(
        input.token.id,
        "publish pending",
        run(input),
        // The saved request holds other content than this one, or does not fit its own sender.
        (error) =>
          (error._tag === "BranchRefused" && error.reason === "duplicate") ||
          (error._tag === "SendFailed" && error.reason === "invalid"),
      );
    const watch = Effect.fnUntraced(function* (question: Question) {
      const recipient = yield* ProcessLedger.Recipient;
      newest.set(recipient, Math.max(question.own, newest.get(recipient) ?? 0));
      yield* until(
        question.token.id,
        "change watch pending",
        lookOut(question),
        // It is not the saved request, or this question has another answer already. The first one counts.
        (error) =>
          error._tag === "SendFailed" &&
          (error.reason === "invalid" || error.reason === "conflict"),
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
      Context.add(changerequest.Watch, { contract: changerequest.watch, call: watch }),
    );
  });
  return { program, version, services };
});
