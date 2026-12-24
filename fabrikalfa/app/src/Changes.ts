import { ChangeRequest, Errors, Read, type RepositoryPath } from "@kalfa/codehost";
import * as changerequest from "@kalfa/fabrika/changerequest";
import * as Ref from "@kalfa/git/Ref";
import { EntryId, Ledger, type Revision } from "@kalfa/ledger";
import {
  acceptedOn,
  AcceptedEdits,
  answering,
  BranchHosts,
  type BranchSettings,
  ChangeHosts,
  judgeSets,
  Pack,
  PackRefused,
  Publications,
  standingOf,
} from "@kalfa/os";
import type { PublishingHost } from "@kalfa/os/node";
import { type Process, Program, Tool } from "@kalfa/program";
import { ProcessLedger } from "@kalfa/program/ledger";
import { Context, type Duration, Effect, Option, Redacted, Result, Schedule, Schema } from "effect";

import { placeOf } from "./ChangePlaces.ts";
import type { Found, Source } from "./Packs.ts";
import { unavailable } from "./TicketHistory.ts";

type Input = typeof changerequest.publish.input.Type;
const { args: Args, message: Message } = changerequest.publish.input.fields;
const readSent = Schema.decodeUnknownOption(Schema.toCodecJson(Message));
const isSame = Schema.toEquivalence(Message);

/** Whether the saved message is the request this use carries, which has lost every key the program does not know. */
const isSent = (saved: Schema.Json, message: Input["message"]) =>
  Option.exists(readSent(saved), (sent) => isSame(sent, message));

interface Options {
  /** The one repository whose changes this app publishes. */
  readonly repository: RepositoryPath.RepositoryPath;
  /** The branch that a change goes to when its writer was not told another one. Without one, such a writer publishes nothing. */
  readonly target: Ref.BranchName | undefined;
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

/** One `pushed` of the program, as far as the watch needs it. */
const readPushed = Schema.decodeUnknownSync(
  Schema.Struct({
    change: ChangeRequest.ChangeNumber,
    patchSet: Schema.Int,
    asker: Schema.NullOr(Schema.Struct({ request: Program.DeliveryId })),
  }),
);

type Pushed = ReturnType<typeof readPushed>;
interface Said {
  /** The last push that a request of this writer made. A push whose answer came late is an older one. */
  readonly own?: { readonly change: Pushed["change"]; readonly request: Program.DeliveryId };
  /** The last patch set told that no request made, or 0. */
  readonly told: number;
}
const saidIn = (events: readonly { readonly event: typeof ProcessLedger.Event.Type }[]): Said => {
  const pushed = events.flatMap(({ event }) =>
    event._tag === "event" && event.name === "pushed" ? [readPushed(event.data)] : [],
  );
  let [own, newest, told]: [Said["own"], number, number] = [undefined, 0, 0];
  for (const { change, patchSet, asker } of pushed)
    if (!asker) told = patchSet;
    else if (patchSet > newest) [own, newest] = [{ change, request: asker.request }, patchSet];
  return { told, ...(own && { own }) };
};

/** Runs the `changerequest` program's publishes on this app's change host, and answers each one as its own asker. It also watches the change of
 * each live writer for patch sets that no request made, and wakes the writer, under the job that pushed last, until it told them. The hosts it takes, and the
 * `AcceptedEdits` that says which edit a sender may name, must outlive each runner opened on it. */
export const installChanges = Effect.fn("fabrikalfa.changes.install")(function* <
  F extends Found,
  E,
  R,
>(pack: Source<F, E, R>, { repository, target, relationships, poll }: Options) {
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
    /** How each request ended, by writer. A new runner is handed the ones without an answer again, and finds the same ends. */
    const ended = new Map<
      string | undefined,
      Map<string, { readonly answer: changerequest.Answer; isSent: boolean }>
    >();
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
      if (branch === undefined) return refused("ticket");
      // A project with more than one merge rule has no target of its own, and this writer was told none.
      if (target === undefined || !Schema.is(Ref.BranchName)(branch)) return refused("host");
      // The writer sees this by itself only when it was told both.
      if (message._tag === "propose" && branch === target) return refused("target");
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
      const known = ended.get(recipient) ?? new Map<string, never>();
      ended.set(recipient, known);
      const asker = yield* read(id);
      if (asker._tag === "Gone" || !recipient) {
        ended.delete(recipient);
        yield* Effect.logWarning("a publish stops, its process has ended or changed");
        return true;
      }
      if (!isSent(asker.message, input.message)) {
        yield* Effect.logWarning("a publish stops, it is not the saved request");
        return true;
      }
      const request: Parameters<PublishingHost["bind"]> = [name, version, id, asker.message];
      // The request goes to its end first, whoever may hear of it. For an asker who lost access that end takes no more writes.
      let end = known.get(id);
      if (!end) {
        const place = yield* placed(input, asker.process, recipient);
        const answer = yield* publish(input, place, request);
        const { repository } = place;
        end = {
          answer: answer._tag === "pushed" ? { ...answer, repository } : answer,
          isSent: false,
        };
        known.set(id, end);
      }
      yield* follow(asker.process, recipient);
      if (asker._tag === "Lost") return false;
      // It may be down or without access by now. Then this fails, and the next look says which.
      const original = yield* host.bind(...request);
      const reply = {
        _tag: "@published",
        data: Tool.succeed(token, { request: id, answer: end.answer }),
      };
      // The process may still not take this answer in, when its asker lost access just now. Then its next request asks how this one ended.
      end.isSent = yield* original.answer(
        token.id,
        yield* Schema.decodeUnknownEffect(Schema.Json)(reply),
      );
      return end.isSent;
    });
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
    /** What a writer that is woken may ask for. One that was told keeps it here until its loop looks again. */
    const news = new Map<string, changerequest.Found>();
    /** Reads what one writer has said so far, and reads it again only once its journal grew. None while its rows do not say, or it is gone. */
    const sayingOf = (process: typeof Process.Name.Type, id: typeof Process.Id.Type) => {
      const [facts, journal] = [ProcessLedger.streamOf(process), `journal/${process}#${id}`];
      let last: { readonly grown: Revision; readonly said: Said } | undefined;
      return Effect.gen(function* () {
        const now = yield* host.ledger.transaction((tx) => {
          const saved = Result.getOrThrow(ProcessLedger.registration(tx, process));
          const { holder } = saved;
          if (!holder || standingOf(saved, id) === "gone") return;
          const grown = tx.head(journal).revision;
          const owner = holder.parent?.id;
          const source = { name: process, id, version, program, ...(owner ? { owner } : {}) };
          return {
            grown,
            seen: tx.head(facts).revision,
            args: holder.args,
            history:
              last?.grown === grown
                ? undefined
                : ProcessLedger.observation(tx, source, undefined, "history"),
          };
        });
        if (!now) return { _tag: "gone" } as const;
        const { grown, seen, args, history } = now;
        /** Waits for the writer to say more, or to end. */
        const more = Effect.raceFirst(
          host.ledger.wait(journal, grown),
          host.ledger.wait(facts, seen),
        );
        if (history) {
          const read = Option.getOrUndefined(yield* history);
          // A step is saved and not yet taken in. Its journal grows again right after, or once its process is back.
          if (!read) return { _tag: "read", args, more, said: { told: 0 } } as const;
          last = { grown, said: saidIn(read.events) };
        }
        return { _tag: "read", args, more, said: last!.said } as const;
      });
    };
    /**
     * Watches the change of one writer for as long as both live. All it needs is read from what the writer said, so it can start at any
     * time and after any stop. It wakes the writer again and again until that has told every patch set that others pushed.
     */
    const follow = (process: typeof Process.Name.Type, recipient: typeof Process.Id.Type) => {
      const saying = sayingOf(process, recipient);
      /** The last patch set of the last look that found nothing to tell. No request of ours can change what it said. */
      let quiet = 0;
      const look = Effect.gen(function* () {
        const now = yield* saying;
        if (now._tag === "gone") {
          ended.delete(recipient);
          news.delete(recipient);
          yield* Effect.logInfo("a change watch stops, its process has ended or changed");
          return true;
        }
        const { own, told } = now.said;
        if (!own) {
          yield* now.more;
          return false;
        }
        const args = yield* Schema.decodeUnknownEffect(Args)(now.args);
        const { branch, ...place } = yield* placed({ args, id: own.request }, process, recipient);
        // Its push was for these, so only a project that publishes another repository since then has none of them.
        if (place.repository !== repository || !Schema.is(Ref.BranchName)(branch)) {
          yield* Effect.logWarning(
            "a change watch stops, this project publishes another repository",
          );
          return true;
        }
        const asker = yield* read(own.request);
        // It ended since the look began, and the next one says so.
        if (asker._tag === "Gone") return false;
        const { sets, over } = yield* setsOf(own.change);
        const last = sets.at(-1)?.patchSet ?? 0;
        if (!over && last === quiet) return false;
        const at = { project, repository, branch, writer: recipient };
        const judged = yield* judgeSets(at, sets).pipe(
          Effect.provideContext(hosts),
          Effect.provideService(Ledger, host.ledger),
        );
        if (Option.isNone(judged)) return false;
        const outside = judged.value
          .filter(({ patchSet, isOurs }) => patchSet > told && !isOurs)
          .map(({ patchSet, commit, account }) => ({
            patchSet,
            commit,
            // A blank name names nobody.
            account: account?.trim() ? account : null,
          }));
        if (!outside.length) {
          quiet = last;
          news.delete(recipient);
          return over;
        }
        news.set(recipient, { repository, change: own.change, sets: outside });
        // Nobody can be told while the job that pushed last has no access. What there is to tell stays on the host.
        if (asker._tag === "Live") yield* host.wake(name, version, own.request, asker.message);
        return false;
      });
      return until("follow/" + recipient, "change watch pending", look, () => false).pipe(
        Effect.provideService(ProcessLedger.Recipient, recipient),
      );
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
    const call = Effect.fnUntraced(function* (input: Input) {
      // A next request means that the writer has settled every one before it, so it asks for none of those again.
      const known = ended.get(yield* ProcessLedger.Recipient);
      for (const [request, { isSent }] of known ?? [])
        if (isSent && request !== input.id) known!.delete(request);
      yield* until(
        input.token.id,
        "publish pending",
        run(input),
        // The saved request holds other content than this one, or does not fit its own sender.
        (error) =>
          (error._tag === "BranchRefused" && error.reason === "duplicate") ||
          (error._tag === "SendFailed" && error.reason === "invalid"),
      );
    });
    // Every writer that is there already. The rows say all there is to know of each, so a wake that was lost with the last runner comes again.
    const writers = acceptedOn(host.ledger, { name, version, program });
    yield* until(
      "writers",
      "change watches pending",
      Effect.gen(function* () {
        const all = new Map(
          (yield* writers(() => true)).map(({ process, recipient }) => [recipient, process]),
        );
        for (const [recipient, process] of all) yield* follow(process, recipient);
        return true;
      }),
      () => false,
    );
    return Context.make(changerequest.Publish, { contract: changerequest.publish, call }).pipe(
      Context.add(changerequest.Outcome, {
        contract: changerequest.outcome,
        call: ({ request }) =>
          Effect.map(
            ProcessLedger.Recipient,
            (recipient) => ended.get(recipient)?.get(request)?.answer ?? null,
          ),
      }),
      Context.add(changerequest.Outside, {
        contract: changerequest.outside,
        call: () =>
          Effect.map(
            ProcessLedger.Recipient,
            (recipient) => (recipient && news.get(recipient)) ?? null,
          ),
      }),
    );
  });
  return { program, version, services };
});
