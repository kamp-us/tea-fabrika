/**
 * Test code only (ticket 4422, I1): the start file of a `kalfa` that is the installed one, with one more pack. Its program `talk` asks an
 * agent for one paid turn as 4441's will: with the project's own rows, budget, reservation and rights, and past none of their checks.
 */
import { NodeServices } from "@effect/platform-node";
import { brief } from "@kalfa/fabrika/tickets/read_ticket";
import * as Git from "@kalfa/git/process";
import * as Ref from "@kalfa/git/Ref";
import { Repository } from "@kalfa/git/Repository";
import { Membership } from "@kalfa/identity";
import * as Identity from "@kalfa/identity/ledger";
import { EntryId, Ledger, RemoteLedger, Revision } from "@kalfa/ledger";
import {
  packs,
  type ProjectHosts,
  type ProjectPlace,
  type ProjectPrograms,
  runCommand,
} from "@kalfa/os/command";
import { Process } from "@kalfa/program";
import { InboxLedger, ProcessLedger } from "@kalfa/program/ledger";
import { Context, Effect, Layer, Option, Redacted, Result, Schedule, Schema, Stream } from "effect";
import * as Digest from "effect/crypto/Digest";

import { Talk, talk } from "../test-packs/rehearsal/talk.fab.ts";
import { asksOf } from "./Agents.ts";
import { agentsProcess } from "./AgentsCommand.ts";
import { turnFor } from "./AgentTurns.ts";
import { buildProcess, cancelBuild } from "./BuildCommand.ts";
import { gitSettings } from "./LocalGit.ts";
import { programs } from "./Programs.ts";
import { roleBriefs } from "./RoleBriefs.ts";

const inPack = (pack: string, path: string) => {
  const file = packs.find(({ name }) => name === pack)?.files.find((one) => one.path === path);
  if (!file || !("version" in file)) throw new Error("no " + path);
  return file.version;
};
const words = roleBriefs(packs.find(({ name }) => name === "fabrika")?.documents ?? []);
const Ended = Schema.decodeUnknownOption(
  Schema.Struct({
    message: Schema.Struct({
      _tag: Schema.Literal("ended"),
      data: Schema.Struct({
        result: Schema.Union([
          Schema.Struct({
            value: Schema.Struct({
              reference: Schema.String,
              outcome: Schema.NonEmptyString,
              reason: Schema.optional(Schema.String),
            }),
          }),
          Schema.Struct({ error: Schema.Struct({ reference: Schema.String }) }),
        ]),
      }),
    }),
  }),
);

const talkHost: ProjectHosts<ProjectPlace> = {
  admissions: [],
  install: Effect.fnUntraced(function* (place, host) {
    const git = yield* Layer.build(Git.layer({ path: place.git, settings: gitSettings })).pipe(
      Effect.orDie,
    );
    const { ledger } = host;
    const members = yield* Membership.make.pipe(
      Effect.provide(Identity.layer),
      Effect.provideService(RemoteLedger, ledger),
    );
    const version = inPack("rehearsal", "talk.fab.ts");
    const issue = Effect.fnUntraced(function* ({
      id,
      args,
      brief: ticket,
    }: Extract<typeof talk.input.Type, { _tag: "issue" }>) {
      const asks = asksOf(place);
      if (!asks) return yield* Effect.fail("this project approved no harness");
      const data = { brief: yield* Schema.encodeEffect(brief)(ticket) };
      const request = [
        "/packs/rehearsal/talk",
        version,
        id,
        { _tag: "ask", data: yield* Schema.decodeUnknownEffect(Schema.Json)(data) },
      ] as const;
      // The project finds the people behind this step. The step names nobody but the agent.
      const { senders } = yield* host.bind(...request);
      const [asker] = senders;
      if (asker._tag !== "command") return yield* Effect.fail("nobody asked");
      const project = yield* Effect.fromOption(yield* members.view);
      const agent = yield* Effect.fromOption(
        project.agent(asker.actsFor, args.agent as Parameters<typeof project.agent>[1]),
      );
      if (agent._tag !== "agent") return yield* Effect.fail("not an agent");
      const process = Process.Name.make(asker.actsFor + "/" + args.agent);
      const { holder } = yield* Effect.flatMap(
        ledger.transaction((tx) => ProcessLedger.registration(tx, process)),
        Effect.fromResult,
      );
      const asking = yield* ProcessLedger.currentDelivery;
      const row = yield* ledger.transaction((tx) =>
        asking ? tx.get(InboxLedger.streamOf(asking.name), EntryId.make(id)) : Option.none(),
      );
      const { to } = yield* Schema.decodeUnknownEffect(ProcessLedger.Addressed)(
        (yield* Effect.fromOption(row)).body,
      );
      if (!holder || to.room === undefined) return yield* Effect.fail("the agent does not run");
      const job = yield* host.jobOf([...request]);
      const { version: roleBrief } = yield* asks.files.brief(job, "builder", words);
      const store = Context.get(git, Repository);
      const refs = yield* store.readRefs(Ref.RefName.make("refs/heads/main"));
      const commit = refs[0]?.commit;
      if (!commit) return yield* Effect.fail("the project's repository has no main");
      const { reference } = yield* asks.files.ask(
        [...request],
        {
          start: holder.id,
          work: {
            agent: agent.id,
            starter: asker.actsFor,
            room: to.room,
            role: "builder",
            job,
          },
          caller: "signed",
        },
        { _tag: "prompt", text: args.prompt },
        { commit, edits: false, roleBrief },
        asks.issue,
      );
      yield* host.turns.ask([...request], {
        reference,
        agent,
        ...turnFor(ticket, { work: "land", version: 1 }, roleBrief),
      });
      return { _tag: "issued", process, reference } as const;
    });
    const answered = ({
      process,
      reference,
    }: {
      process: typeof Process.Name.Type;
      reference: string;
    }) =>
      Stream.runCollect(ledger.read(InboxLedger.streamOf(process), Revision.make(0))).pipe(
        Effect.map((rows) =>
          rows.flatMap(({ body }) => {
            const ended = Option.getOrUndefined(Ended(body))?.message.data.result;
            if (!ended) return [];
            if ("error" in ended) return ended.error.reference === reference ? ["refused"] : [];
            const { value } = ended;
            return value.reference === reference
              ? [[value.outcome, value.reason].filter(Boolean).join(" ")]
              : [];
          }),
        ),
        Effect.repeat({
          until: (all) => all.length > 0,
          schedule: Schedule.spaced("200 millis"),
        }),
        Effect.map(([outcome]) => ({ _tag: "ended", outcome: outcome! }) as const),
      );
    const send = Effect.fnUntraced(function* (to: Parameters<typeof answered>[0]) {
      const { reference } = to;
      const { services } = yield* host.agents!;
      // The project itself lets a message out only for the step that sends it, with the people behind that step.
      yield* Process.send(to.process, { _tag: "prompt", data: { reference } }).pipe(
        Effect.provideContext(services),
      );
      return yield* answered(to);
    });
    return Context.make(
      Talk,
      Talk.of({
        contract: talk,
        call: (input) =>
          Effect.suspend(
            (): Effect.Effect<
              typeof talk.answer.Type,
              unknown,
              Ledger | Repository | Digest.Digest
            > => (input._tag === "issue" ? issue(input) : send(input)),
          ).pipe(
            Effect.provideService(Ledger, ledger),
            Effect.provideContext(git),
            Effect.provide(Digest.layerWebCrypto),
            Effect.catch((cause) => Effect.succeed({ _tag: "failed", why: whyOf(cause) } as const)),
          ),
      }),
    );
  }, Effect.provide(NodeServices.layer)),
};
/** Its kind, and never its text. */
const whyOf = (cause: unknown) => {
  if (typeof cause === "string") return cause;
  const { _tag, reason, cause: inner } = Object(cause);
  const deep = Redacted.isRedacted(inner) ? Object(Redacted.value(inner)) : {};
  return (
    [_tag, reason?._tag ?? reason, deep._tag, deep.reason]
      .filter((part) => typeof part === "string")
      .join(" ") || "unknown"
  );
};

const rehearsal: ProjectPrograms<ProjectPlace> = {
  ...programs,
  hosts: [...programs.hosts, talkHost],
};
runCommand(
  process.argv.slice(2),
  rehearsal,
  { builds: buildProcess, agents: agentsProcess },
  { build: cancelBuild },
);
