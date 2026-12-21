import { Build, BuildHost, CI, Fact, Read, type Settings, Slots } from "@kalfa/ci";
import * as Local from "@kalfa/ci/local";
import { BuildRequests, layer, RequestBuild } from "@kalfa/ci/program";
import * as ci from "@kalfa/fabrika/ci";
import { CommitId } from "@kalfa/git/CommitId";
import { Sender } from "@kalfa/identity";
import { child, defaults, EntryId, EntryName, RemoteLedger, Revision } from "@kalfa/ledger";
import { Pack, PackRefused } from "@kalfa/os";
import type { ProjectHost } from "@kalfa/os/node";
import { ProgramVersion } from "@kalfa/os/version";
import { Process, Program, Tool } from "@kalfa/program";
import {
  Context,
  type Duration,
  Effect,
  Equal,
  Layer,
  Option,
  Result,
  Schedule,
  Schema,
  Stream,
} from "effect";

import type { buildPacks } from "./Packs.ts";

const normal = Build.PriorityClass.make("normal");
const size = (value: unknown) => Buffer.byteLength(JSON.stringify(value));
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
type Outcome = typeof ci.checked.success.Type;

/** Join both accounts. A partial, inconsistent or unverified report stays pending. */
export function verdict(
  ending: Build.Ending,
  jobs: readonly Fact.Job[],
  raw: unknown,
  bytes: number,
): Outcome | undefined {
  if (!Schema.is(Local.Evidence)(raw)) return;
  const { request, actual, state, outcomes } = raw;
  if (
    request.commit !== ending.commit ||
    request.build !== ending.build ||
    !Equal.equals(
      request.jobs,
      jobs.map((j) => j.name),
    )
  )
    return;
  if (Schema.is(Build.Canceled)(ending))
    return BuildHost.HostBuild.guards.HostCanceled(state)
      ? { _tag: "canceled", account: "unknown" }
      : undefined;
  if (
    !BuildHost.HostBuild.guards.HostEnded(state) ||
    actual !== ending.commit ||
    !Equal.equals(state.jobs, ending.jobs)
  )
    return;
  const failed = jobs.filter((job) => job.counts && state.jobs[job.name] !== "passed");
  if (!failed.length)
    return Schema.is(Build.Passed)(ending) ? { _tag: "passed", commit: actual } : undefined;
  if (!Schema.is(Build.Failed)(ending)) return;
  let why = "";
  let room = bytes - size({ _tag: "failed", why });
  for (const { name } of failed) {
    const exit = outcomes[name];
    if (!exit || !("code" in exit)) return;
    const note = (why ? ", " : "") + name + " exit " + exit.code;
    // JobName and decimal codes contain only unescaped ASCII.
    if (note.length > room) break;
    why += note;
    room -= note.length;
  }
  return why ? { _tag: "failed", why } : undefined;
}

type Input = typeof ci.check.input.Type | typeof ci.observe.input.Type;
type Accepted = Parameters<Parameters<typeof layer>[0]>[0];

export const installCI = Effect.fn("fabrikalfa.ci.install")(function* (
  pack: Effect.Success<ReturnType<typeof buildPacks>>,
  repository: Build.Repository,
  values: Settings.Values,
  poll: Duration.Duration,
) {
  const selected = yield* pack.inspect("/packs/fabrika", "ci");
  const loaded = yield* pack.resolve(selected);
  if (!Pack.matches(loaded, ci)) return yield* new PackRefused({ reason: "mismatch" });
  const { program, version, name } = loaded;
  const services = Effect.fnUntraced(function* ({ ledger, bind }: ProjectHost) {
    const scope = yield* Effect.scope;
    const builds = yield* Local.Builds;
    const context = yield* Layer.build(
      CI.layer(values, repository).pipe(Layer.provide(Layer.succeed(RemoteLedger, ledger))),
    );
    const service = Context.get(context, CI.CI);
    const waiting = new Set<string>();
    const run = Effect.fnUntraced(function* (input: Input, operation: "check" | "observe") {
      const { commit, id, token } = input;
      if (!Schema.is(CommitId)(commit)) return;
      const original = yield* bind(name, version, id, { _tag: operation, data: { commit } });
      const { recipient, senders } = original;
      const entry = child(EntryName.make(recipient), EntryId.make(id));
      const origin = { recipient, input: id, commit, version, senders, operation, token: token.id };
      const read = (stream: string) =>
        ledger.transaction((tx) => Option.getOrUndefined(tx.get(stream, entry)));
      const choices = "ci-inputs/" + repository;
      const results = "ci-results/" + repository;
      const facts = "ci/" + repository;
      const saved = yield* read(choices);
      let choice: typeof Selection.Type;
      if (saved) {
        choice = yield* Schema.decodeUnknownEffect(Selection, strict)(saved.body);
        if (!Equal.equals(choice, { ...choice, ...origin })) return;
      } else {
        const slots = yield* service.get(Read.Read.slots);
        let request: Build.RequestId | null = entry;
        let jobs = values.jobs;
        if (operation === "observe") {
          const match = slots.builds.findLast(
            ({ asked }) =>
              asked.commit === commit &&
              Equal.equals(
                asked.jobs.filter((job) => job.counts),
                values.jobs.filter((job) => job.counts),
              ),
          );
          request = null;
          if (match) {
            const fact = yield* ledger.read(facts, Revision.make(0)).pipe(
              Stream.filter((row) => row.type === "Requested"),
              Stream.mapEffect((row) => Effect.fromResult(Fact.fromEntry(row))),
              Stream.filter(
                (f) =>
                  Schema.is(Fact.Requested)(f) && Build.buildFor(f.request) === match.asked.build,
              ),
              Stream.runHead,
            );
            if (Option.isNone(fact) || !Schema.is(Fact.Requested)(fact.value)) return;
            request = fact.value.request;
            jobs = fact.value.jobs;
          }
        }
        choice = { ...origin, request, rule: { name: "allRequired", jobs } };
        yield* ledger.append(choices, entry, { type: "selected", body: choice });
      }
      const send = Effect.fnUntraced(function* (record: typeof ResultRecord.Type) {
        if (!Equal.equals(record, { ...record, ...choice })) return;
        const { outcome } = record;
        const message =
          token.tool === "ci.observe"
            ? { _tag: "@observed", data: Tool.succeed(token, outcome) }
            : ci.observed.success.isAnyOf(["canceled", "failed", "passed"])(outcome)
              ? { _tag: "@checked", data: Tool.succeed(token, outcome) }
              : undefined;
        if (!message) return;
        const data = yield* Schema.decodeUnknownEffect(Schema.Json)(message);
        yield* ledger.append(results, entry, { type: "result", body: record });
        return yield* original.answer(token.id, data);
      });
      const previous = yield* read(results);
      if (previous)
        return yield* send(yield* Schema.decodeUnknownEffect(ResultRecord, strict)(previous.body));
      const { request, rule } = choice;
      if (request === null) {
        if (operation === "observe")
          return yield* send({ ...choice, outcome: { _tag: "unchecked", commit } });
        return;
      }
      const build = Build.buildFor(request);
      const savedRequest = yield* ledger.transaction((tx) =>
        Option.getOrUndefined(tx.get(facts, request)),
      );
      let registered: Accepted | undefined;
      if (savedRequest) {
        const fact = yield* Effect.fromResult(Fact.fromEntry(savedRequest));
        if (
          !Schema.is(Fact.Requested)(fact) ||
          fact.commit !== commit ||
          !Equal.equals(fact.jobs, rule.jobs) ||
          (operation === "check" && (request !== entry || fact.class !== normal))
        )
          return;
      } else {
        if (operation !== "check" || request !== entry || !Equal.equals(values.jobs, rule.jobs))
          return;
        if (Option.isSome(yield* builds.read(build))) return;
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
          Effect.provide(
            layer((accepted) =>
              Effect.sync(() => {
                registered = accepted;
              }),
            ),
          ),
          Effect.provideContext(context),
        );
        if (Result.isFailure(reply) || reply.success !== build) return false;
      }
      const registration = () => registered;
      const check = Effect.gen(function* () {
        const accepted = registration();
        if (!accepted) return yield* service.get(Read.Read.build(build));
        const answer = yield* accepted.read;
        if (Option.isSome(answer) && answer.value.result._tag === "success")
          return answer.value.result.value;
      });
      for (;;) {
        const current = yield* check;
        if (current && Slots.isEnding(current)) {
          const evidence = yield* builds.read(build);
          if (Option.isNone(evidence)) return false;
          const record = {
            ...choice,
            build,
            ...(evidence.value.actual ? { actual: evidence.value.actual } : {}),
          };
          const budget =
            defaults.limits.bytes -
            size(record) -
            size(results) -
            size(entry) -
            size("result") -
            size({ outcome: null });
          const outcome = verdict(current, rule.jobs, evidence.value, budget);
          if (!outcome) return false;
          return yield* send({ ...record, outcome });
        }
        yield* service
          .watch(Read.Read.build(build))
          .pipe(Stream.filter(Slots.isEnding), Stream.runHead, Effect.timeoutOption(poll));
      }
    });
    const dispatch = (operation: "observe" | "check", input: Input) =>
      Effect.gen(function* () {
        const key = input.token.id;
        if (waiting.has(key)) return;
        waiting.add(key);
        yield* run(input, operation).pipe(
          Effect.catch((error) =>
            Effect.logWarning("CI reply pending", error._tag).pipe(Effect.as(false)),
          ),
          Effect.repeat({ while: (done) => done === false, schedule: Schedule.spaced(poll) }),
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
  return { program, version, services };
});
