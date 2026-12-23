import { Build, BuildHost, CI, Fact, Read, type Settings, Slots } from "@kalfa/ci";
import * as Local from "@kalfa/ci/local";
import { BuildRequests, layer, RequestBuild } from "@kalfa/ci/program";
import { Setting } from "@kalfa/config";
import * as ci from "@kalfa/fabrika/ci";
import { CommitId } from "@kalfa/git/CommitId";
import { ProjectId, Sender } from "@kalfa/identity";
import { child, defaults, EntryId, EntryName, RemoteLedger, Revision } from "@kalfa/ledger";
import {
  acceptedOn,
  answering,
  Asker,
  askers,
  Pack,
  PackRefused,
  SendFailed,
  waitingOnPause,
} from "@kalfa/os";
import type { ProjectHost } from "@kalfa/os/node";
import { ProgramVersion } from "@kalfa/os/version";
import { Process, Program, Tool } from "@kalfa/program";
import { ProcessLedger } from "@kalfa/program/ledger";
import {
  Array as Arr,
  Context,
  Data,
  Deferred,
  type Duration,
  Effect,
  Equal,
  Layer,
  Option,
  Predicate,
  Result,
  Schema,
  Stream,
} from "effect";

import { noteLine } from "./BuildLines.ts";
import type { buildPacks } from "./Packs.ts";
import { Judged, judge, select, shorten, size } from "./Verdict.ts";

const normal = Build.PriorityClass.make("normal");
const strict = { onExcessProperty: "error" } as const;
const Selection = Schema.Struct({
  recipient: Process.Id,
  input: Program.DeliveryId,
  commit: CommitId,
  version: ProgramVersion,
  operation: Schema.Literals(["check", "observe"]),
  token: Schema.String,
  senders: Schema.NonEmptyArray(Sender),
  rule: Schema.Struct({ name: Schema.Literal("allRequired"), jobs: Fact.Requested.fields.jobs }),
  request: Schema.NullOr(Build.RequestId),
});
const ResultRecord = Schema.Struct({
  ...Selection.fields,
  build: Schema.optionalKey(Build.BuildId),
  actual: Schema.optionalKey(CommitId),
  outcome: ci.observed.success,
});

/** How much of a failure the Ledger and the room carry. The least still holds any one job's name and exit. */
export const whyBytes = Setting.make(
  "ci.why-bytes",
  Schema.Int.check(Schema.isGreaterThanOrEqualTo(256)),
).pipe(
  Setting.withDefault(8192),
  Setting.withDescription(
    "The most bytes a failed build's why may take: its failed jobs, then the end of their logs.",
  ),
);

type Input = typeof ci.check.input.Type | typeof ci.observe.input.Type;

/** The request inside a stored message. Keys it does not know are left alone. */
const Sent = Schema.TaggedUnion({
  check: { data: Schema.Struct({ commit: Schema.String }) },
  observe: { data: Schema.Struct({ commit: Schema.String }) },
});

/** The process of a check that can still bring a build. A `held` one is down and may come back. One `at work` is past the project's door. */
interface Coming {
  readonly process: typeof Process.Name.Type;
  readonly id: typeof Process.Id.Type;
  readonly state: "live" | "held" | "at work";
}

/** Why a check or an observe has no answer yet. Each is looked at again, since none of them is final. */
type Wait = Data.TaggedEnum<{
  /** An accepted check can still bring a build: its process may ask, or its work goes on. In the order they were sent, those at work last. */
  Coming: { readonly checks: ReadonlyArray<Coming> };
  /** The build host holds builds of this commit that CI's record lacks. */
  Unrecorded: { readonly builds: ReadonlyArray<Build.BuildId> };
  /** The process that asked is down, or out of restarts. Its answer waits until it is back or ends. */
  Held: { readonly process: typeof Process.Name.Type };
  /** The job that asked is paused, so its check starts no build. */
  Paused: {};
  /** An owner of the job that asked is closing. The job ends with it, so its check starts no build. */
  Closing: {};
  /** The check saved other jobs than CI runs now, so only a new check asks for today's. */
  OtherJobs: { readonly next: string };
  /** A saved record says something else than this request. */
  Disagrees: { readonly record: "choice" | "request" | "result" | "host" };
  /** The project did not take the answer. */
  Refused: {};
  /** A step failed. */
  Failing: { readonly error: string };
}>;
const Wait = Data.taggedEnum<Wait>();

/** An error by its tag and its reason's, with nothing of what it wraps. Another error's reason may be any text, so only a send's is shown. */
const named = (error: { readonly _tag: string; readonly reason?: unknown }): string => {
  const { _tag, reason } = error;
  if (Schema.is(SendFailed)(error)) return _tag + ": " + error.reason;
  return Predicate.hasProperty(reason, "_tag") ? _tag + ": " + String(reason._tag) : _tag;
};

const isConflict = (cause: unknown) => Schema.is(SendFailed)(cause) && cause.reason === "conflict";

type Seen = readonly [stream: string, revision: Revision];

/** One input this process is answering. */
interface Waiting {
  readonly operation: "check" | "observe";
  readonly commit: string;
  /**
   * A check at the project's door or past it, until its request is on CI's record or this try ends. Once let in it asks for its
   * build, whatever becomes of its process. `passed` is the door's answer.
   */
  door:
    | {
        readonly process: typeof Process.Name.Type;
        readonly id: typeof Process.Id.Type;
        readonly input: Program.DeliveryId;
        readonly passed: Deferred.Deferred<boolean>;
      }
    | undefined;
  /** Why it last had no answer. */
  why: Wait | Judged | undefined;
  /** What its build waits for, in the build host's words. */
  say?: string | undefined;
  /** The held processes whose checks it waits for: the stream of each one's facts, and what was seen there. */
  until: ReadonlyArray<Seen>;
}

/** The services the pack's `ci` needs, for one installed copy of the program in one project. The hosts it takes must outlive each runner opened on it. */
export const ciServices = Effect.fnUntraced(function* ({
  name,
  version,
  program,
  project,
  computer,
  repository,
  values,
  poll,
  why,
}: {
  readonly name: string;
  readonly version: ProgramVersion;
  readonly program: Program.Any;
  readonly project: ProjectId;
  readonly computer: typeof Process.Place.Type;
  readonly repository: Build.Repository;
  readonly values: Settings.Values;
  readonly poll: Duration.Duration;
  readonly why: number;
}) {
  // Taken now, as `installDelivery` does, so that whoever opens the runner need not hold them.
  const builds = yield* Local.Builds;
  const host = Layer.succeed(BuildHost.BuildHost, yield* BuildHost.BuildHost);
  return Effect.fnUntraced(function* ({ ledger, bind, messageBytes }: ProjectHost) {
    const scope = yield* Effect.scope;
    const context = yield* Layer.build(
      CI.layer(values, repository).pipe(Layer.provide([Layer.succeed(RemoteLedger, ledger), host])),
    );
    const service = Context.get(context, CI.CI);
    const waiting = new Map<string, Waiting>();
    const choices = "ci-inputs/" + repository;
    const results = "ci-results/" + repository;
    const facts = "ci/" + repository;
    const accepted = acceptedOn(ledger, { name, version, program });
    const askerOf = askers(ledger, { project, place: computer }, { name, version });
    const answered = answering(ledger, { project, place: computer }, { name, version });
    const entryOf = (recipient: typeof Process.Id.Type, id: Program.DeliveryId) =>
      child(EntryName.make(recipient), EntryId.make(id));
    /** Whether a check saved other jobs than CI runs now. It asks for nothing until those jobs are back, though it is tried again and again. */
    const otherJobs = (choice: { readonly body: unknown }) =>
      Schema.decodeUnknownEffect(
        Selection,
        strict,
      )(choice.body).pipe(Effect.map(({ rule }) => !Equal.equals(rule.jobs, values.jobs)));
    /** The accepted checks of this commit whose process can bring a build, now or once it is back. */
    const able = Effect.fnUntraced(function* (commit: CommitId) {
      const checks = yield* accepted((message) =>
        Option.exists(
          Schema.decodeUnknownOption(Sent)(message),
          ({ _tag, data }) => _tag === "check" && data.commit === commit,
        ),
      );
      const found: Coming[] = [];
      const seen: Seen[] = [];
      for (const { process, recipient, id } of checks) {
        const entry = entryOf(recipient, id);
        const { choice, result, head } = yield* ledger.transaction((tx) => ({
          choice: Option.getOrUndefined(tx.get(choices, entry)),
          result: tx.get(results, entry),
          head: [
            ProcessLedger.streamOf(process),
            tx.head(ProcessLedger.streamOf(process)).revision,
          ] satisfies Seen,
        }));
        if (Option.isSome(result)) continue;
        if (choice && (yield* otherJobs(choice))) continue;
        const asker = yield* askerOf(id).pipe(
          Effect.provideService(ProcessLedger.Recipient, recipient),
        );
        if (Asker.$is("Live")(asker)) found.push({ process, id: recipient, state: "live" });
        if (Asker.$is("Held")(asker)) {
          found.push({ process, id: recipient, state: "held" });
          seen.push(head);
        }
      }
      return { found, seen };
    });
    /** The build that answers an observe, none once absence is confirmed, or why the observe waits. */
    const find = Effect.fnUntraced(function* (commit: CommitId, self: Waiting) {
      const found = select(yield* service.get(Read.Read.slots), commit, values.jobs);
      if (Option.isSome(found)) return found;
      // A check goes from its inbox through the project's door and onto CI's record. Reading in that order never misses one on
      // its way. One past the door needs its process no more, so `waiting` is read after who can ask, never before.
      const { found: checks, seen } = yield* able(commit);
      for (const { operation, commit: head, door } of waiting.values()) {
        if (operation !== "check" || head !== commit || !door) continue;
        const { process, id, input, passed } = door;
        if (checks.some((check) => check.id === id)) continue;
        // A check saved under other jobs is tried forever. Tries and looks can run in step, so counting it here could hold an observe for long.
        const choice = yield* ledger.transaction((tx) =>
          Option.getOrUndefined(tx.get(choices, entryOf(id, input))),
        );
        if (choice && (yield* otherJobs(choice))) continue;
        // (no answer from the door yet: it may let the check in)
        const inside = yield* Deferred.await(passed).pipe(Effect.timeoutOption(poll));
        if (Option.getOrElse(inside, () => true)) checks.push({ process, id, state: "at work" });
      }
      self.until = seen;
      if (Arr.isReadonlyArrayNonEmpty(checks)) return Wait.Coming({ checks: Arr.dedupe(checks) });
      const held = yield* builds.ofCommit(commit);
      // A request is on CI's record before its build can start, so this read comes after the host's
      // and sees each one that landed during this look.
      const slots = yield* service.get(Read.Read.slots);
      const landed = select(slots, commit, values.jobs);
      if (Option.isSome(landed)) return landed;
      const unrecorded = held.filter((id) => Option.isNone(slots.build(id)));
      return Arr.isReadonlyArrayNonEmpty(unrecorded)
        ? Wait.Unrecorded({ builds: unrecorded })
        : landed;
    });
    /** Says why there is no answer yet, once for each reason. */
    const said = (self: Waiting, commit: string, why: Wait | Judged) =>
      Effect.suspend(() => {
        if (Equal.equals(why, self.why)) return Effect.void;
        self.why = why;
        return Effect.logInfo("CI " + self.operation + " waits", { commit, why });
      });
    /** Waits a while before the next look, or until a held process it waits for is up or stopped. */
    const again = ({ until }: Waiting) =>
      Effect.raceAllFirst([
        Effect.sleep(poll),
        ...until.map(([stream, seen]) =>
          Effect.catch(ledger.wait(stream, seen), () => Effect.never),
        ),
      ]);
    const run = Effect.fnUntraced(function* (input: Input, self: Waiting) {
      self.until = [];
      const { operation } = self;
      const { commit, id, token } = input;
      const stop = (why: string) =>
        Effect.logWarning("CI request stops", { operation, commit, why });
      if (!Schema.is(CommitId)(commit)) return yield* stop("not a full commit id");
      const asker = yield* answered(id, (process) => said(self, commit, Wait.Held({ process })));
      if (Asker.$is("Gone")(asker))
        return yield* stop("its process has ended, or holds no such request");
      const sent = Option.getOrUndefined(Schema.decodeUnknownOption(Sent)(asker.message));
      if (sent?._tag !== operation || sent.data.commit !== commit) {
        yield* Effect.logWarning("CI request does not match its stored message", {
          operation,
          commit,
        });
        return;
      }
      // `bind` compares the whole stored message, which a rebuilt one need not equal: it may hold a key this program does not know.
      const asking = yield* ProcessLedger.Recipient;
      const door =
        operation === "check" && asking
          ? {
              process: asker.process,
              id: asking,
              input: id,
              passed: Deferred.makeUnsafe<boolean>(),
            }
          : undefined;
      self.door = door;
      // For one who lost access it fails, and the next look tries it again.
      const original = yield* bind(name, version, id, asker.message);
      if (door) yield* Deferred.succeed(door.passed, true);
      const { recipient, senders } = original;
      const entry = entryOf(recipient, id);
      const origin = { recipient, input: id, commit, version, senders, operation, token: token.id };
      const read = (stream: string) =>
        ledger.transaction((tx) => Option.getOrUndefined(tx.get(stream, entry)));
      const saved = yield* read(choices);
      let choice: typeof Selection.Type;
      if (saved) {
        choice = yield* Schema.decodeUnknownEffect(Selection, strict)(saved.body);
        if (choice.token !== token.id) return yield* stop("another use has this input");
        if (!Equal.equals(choice, { ...choice, ...origin }))
          return Wait.Disagrees({ record: "choice" });
      } else {
        let request: Build.RequestId | null = entry;
        let jobs = values.jobs;
        if (operation === "observe") {
          const found = yield* find(commit, self);
          if (!Option.isOption(found)) return found;
          request = null;
          if (Option.isSome(found)) {
            const { build } = found.value;
            const fact = yield* ledger.read(facts, Revision.make(0)).pipe(
              Stream.filter((row) => row.type === "Requested"),
              Stream.mapEffect((row) => Effect.fromResult(Fact.fromEntry(row))),
              Stream.filter(
                (f) => Schema.is(Fact.Requested)(f) && Build.buildFor(f.request) === build,
              ),
              Stream.runHead,
            );
            if (Option.isNone(fact) || !Schema.is(Fact.Requested)(fact.value))
              return Wait.Unrecorded({ builds: [build] });
            request = fact.value.request;
            jobs = found.value.jobs;
          }
        }
        choice = { ...origin, request, rule: { name: "allRequired", jobs } };
        yield* ledger.append(choices, entry, { type: "selected", body: choice });
      }
      const messageOf = (outcome: (typeof ResultRecord.Type)["outcome"]) =>
        token.tool === "ci.observe"
          ? { _tag: "@observed", data: Tool.succeed(token, outcome) }
          : ci.observed.success.isAnyOf(["canceled", "failed", "passed"])(outcome)
            ? { _tag: "@checked", data: Tool.succeed(token, outcome) }
            : undefined;
      const wrapping = size(messageOf({ _tag: "failed", why: "" })) - size("");
      const send = Effect.fnUntraced(function* (record: typeof ResultRecord.Type) {
        if (!Equal.equals(record, { ...record, ...choice }))
          return Wait.Disagrees({ record: "result" });
        const { outcome } = record;
        // A result saved under a higher limit is cut again to fit this one.
        const message = messageOf(
          messageBytes !== undefined && ci.observed.success.guards.failed(outcome)
            ? { ...outcome, why: shorten(outcome.why, messageBytes - wrapping) }
            : outcome,
        );
        if (!message) return Wait.Disagrees({ record: "result" });
        const data = yield* Schema.decodeUnknownEffect(Schema.Json)(message);
        yield* ledger.append(results, entry, { type: "result", body: record });
        const taken = yield* original.answer(token.id, data).pipe(
          // Its answer was taken before, cut to another limit. Offered again, it would be refused again.
          Effect.catchIf(isConflict, () => Effect.succeed(true)),
        );
        if (!taken) return Wait.Refused();
        if (operation === "observe" && record.build)
          yield* Effect.logInfo("CI observe answered", { commit, build: record.build });
        return;
      });
      const previous = yield* read(results);
      if (previous)
        return yield* send(yield* Schema.decodeUnknownEffect(ResultRecord, strict)(previous.body));
      const { request, rule } = choice;
      if (request === null) {
        if (operation === "observe")
          return yield* send({ ...choice, outcome: { _tag: "unchecked", commit } });
        return Wait.Disagrees({ record: "request" });
      }
      const build = Build.buildFor(request);
      const work = new Slots.Start({
        build,
        commit,
        jobs: Arr.map(rule.jobs, (job) => job.name),
      });
      const savedRequest = yield* ledger.transaction((tx) =>
        Option.getOrUndefined(tx.get(facts, request)),
      );
      if (savedRequest) {
        const fact = yield* Effect.fromResult(Fact.fromEntry(savedRequest));
        if (
          !Schema.is(Fact.Requested)(fact) ||
          fact.commit !== commit ||
          // An observe judges the same jobs, in the same order, by the rule of its own day. `judge`
          // refuses other jobs too, as `Unreadable`. This names the record that disagrees instead.
          !Equal.equals(
            fact.jobs.map((job) => job.name),
            rule.jobs.map((job) => job.name),
          ) ||
          (operation === "check" &&
            (request !== entry || fact.class !== normal || !Equal.equals(fact.jobs, rule.jobs)))
        )
          return Wait.Disagrees({ record: "request" });
      } else {
        if (operation !== "check") return Wait.Unrecorded({ builds: [build] });
        if (request !== entry) return Wait.Disagrees({ record: "request" });
        if (!Equal.equals(values.jobs, rule.jobs))
          return Wait.OtherJobs({ next: "send a new check" });
        const held = yield* builds.read(work);
        if (Option.isNone(held)) {
          const paused = yield* ledger.transaction((tx) =>
            waitingOnPause(tx, { id: recipient, name: asker.process }, { project, computer }),
          );
          if (paused === false) return Wait.Closing();
          if (paused !== undefined) return Wait.Paused();
        } else if (
          !Equal.equals(held.value.request, {
            build,
            commit,
            jobs: rule.jobs.map((job) => job.name),
          })
        )
          return Wait.Disagrees({ record: "host" });
        const use = yield* Schema.decodeUnknownEffect(RequestBuild.token)({
          tool: RequestBuild.name,
          id: token.id,
        });
        const reply = yield* BuildRequests.use((provider) =>
          provider.call({
            ask: new Build.BuildRequest({ commit, class: normal }),
            id: request,
            token: use,
          }),
        ).pipe(
          // The loop below reads the build itself, on this wake and on every later one.
          Effect.provide(layer(() => Effect.void)),
          Effect.provideContext(context),
        );
        if (Result.isFailure(reply)) return Wait.Failing({ error: named(reply.failure) });
      }
      self.door = undefined;
      for (;;) {
        const current = yield* service.get(Read.Read.build(build));
        const evidence = yield* Effect.result(builds.read(work));
        const held = Option.getOrUndefined(Option.flatten(Result.getSuccess(evidence)));
        const record = { ...choice, build, ...(held?.actual ? { actual: held.actual } : {}) };
        // The `ci` program's own rows must fit the Ledger, and one of them holds the why twice. A
        // script that forwards the answer saves a bigger row, which this does not cover.
        const row = Math.floor(defaults.limits.bytes / 3) - size(record);
        const room = Math.min(row, (messageBytes ?? row) - wrapping);
        const judged = judge({
          build: current,
          evidence,
          jobs: rule.jobs,
          bytes: Math.min(why, room),
        });
        if (Judged.$is("Settled")(judged))
          return yield* send({ ...record, outcome: judged.outcome });
        const say = held?.note && noteLine(build, held.note).say;
        if (!Equal.equals([judged, say], [self.why, self.say])) {
          self.why = judged;
          self.say = say;
          yield* Effect.logInfo("CI answer waits", {
            commit,
            build,
            state: judged,
            ...(say && { say }),
          });
        }
        if (Slots.isEnding(current)) return judged;
        yield* service
          .watch(Read.Read.build(build))
          .pipe(Stream.filter(Slots.isEnding), Stream.runHead, Effect.timeoutOption(poll));
      }
    });
    const dispatch = (operation: "observe" | "check", input: Input) =>
      Effect.gen(function* () {
        const key = input.token.id;
        if (waiting.has(key)) return;
        const self: Waiting = {
          operation,
          commit: input.commit,
          door: undefined,
          why: undefined,
          until: [],
        };
        waiting.set(key, self);
        yield* run(input, self).pipe(
          Effect.ensuring(
            Effect.suspend(() => {
              const { door } = self;
              self.door = undefined;
              return door ? Deferred.succeed(door.passed, false) : Effect.void;
            }),
          ),
          Effect.catch((error) => Effect.succeed(Wait.Failing({ error: named(error) }))),
          Effect.catchDefect(() => Effect.succeed(Wait.Failing({ error: "defect" }))),
          Effect.tap((why) =>
            why === undefined
              ? Effect.void
              : Effect.andThen(said(self, input.commit, why), again(self)),
          ),
          Effect.repeat({ while: (why) => why !== undefined }),
          Effect.ensuring(
            Effect.sync(() => {
              waiting.delete(key);
            }),
          ),
          Effect.forkIn(scope),
        );
      });
    return Context.make(ci.Check, {
      contract: ci.check,
      call: (input) => dispatch("check", input),
    }).pipe(
      Context.add(ci.Observe, {
        contract: ci.observe,
        call: (input) => dispatch("observe", input),
      }),
    );
  });
});

/** Runs the `ci` program's checks and observes on this app's build host. The hosts it takes must outlive each runner opened on it. */
export const installCI = Effect.fn("fabrikalfa.ci.install")(function* (
  pack: Effect.Success<ReturnType<typeof buildPacks>>,
  repository: Build.Repository,
  values: Settings.Values,
  poll: Duration.Duration,
  why: number,
) {
  const selected = yield* pack.inspect("/packs/fabrika", "ci");
  const loaded = yield* pack.resolve(selected);
  if (!Pack.matches(loaded, ci)) return yield* new PackRefused({ reason: "mismatch" });
  const { program, version, name } = loaded;
  const { project, computer } = selected.read;
  const services = yield* ciServices({
    name,
    version,
    program,
    project,
    computer,
    repository,
    values,
    poll,
    why,
  });
  return { program, version, services };
});
