// Who is behind a prompt, asked over the project's real socket and answered from its own rows (ticket 4422). Two people are in the
// project: ada, whose agent `scout` is, and noor. The rows are the real ones, written the way the project writes them.
import { expect, it } from "@effect/vitest";
import { NoSession } from "@kalfa/agents";
import type * as Mac from "@kalfa/agents/mac";
import type * as Agent from "@kalfa/agents/program";
import { Repository } from "@kalfa/git/Repository";
import {
  AgentId,
  AgentName,
  Change,
  HumanId,
  Membership,
  Sender,
  Signed,
  type Signer,
} from "@kalfa/identity";
import * as Identity from "@kalfa/identity/ledger";
import { EntryId, LedgerMiddleware, RemoteLedger } from "@kalfa/ledger";
import * as Memory from "@kalfa/ledger/memory";
import { Tree } from "@kalfa/os";
import { listen } from "@kalfa/os/socket";
import * as Permissions from "@kalfa/permissions/ledger";
import { Process, Program } from "@kalfa/program";
import { runsFor } from "@kalfa/quality/vitest";
import { Arbitrary, Effect, Layer, Result, Schema } from "effect";
import { Digest } from "effect/crypto";
import { SocketServer } from "effect/socket";

import { sockets } from "./AgentsCalls.ts";
import { world as host } from "./AgentsHost.test-support.ts";
import { serveAgents } from "./AgentsSocket.ts";
import { key, place, project } from "./CI.test-support.ts";
import { sources } from "./SessionFiles.test-support.ts";

const [ada, noor] = [HumanId.make("ada"), HumanId.make("noor")];
const uuid = () => crypto.randomUUID();
const processId = () => Process.Id.make(uuid());
const again = expect.objectContaining({ _tag: "AgentsUnavailable" });
const no = Result.fail(new NoSession());
type Person = Signer<never, never>;

const world = Effect.gen(function* () {
  const h = yield* host();
  const { ledger, files } = h;
  const members = yield* h.on(
    Membership.make.pipe(
      Effect.provide(Identity.layer),
      Effect.provideService(RemoteLedger, ledger),
    ),
  );
  const submit = (change: Change.Change, by: Person) =>
    Effect.flatMap(Signed.make(change, by), members.submit);
  const device = { ada: yield* key("ada"), noor: yield* key("noor") };
  const sheet = yield* key("sheet");
  yield* submit(
    Change.Created.make({ project, human: ada, device: device.ada.key, sheet: sheet.key }),
    device.ada,
  );
  const link = yield* key("link");
  yield* submit(
    Change.Invited.make({ project, human: noor, invite: link.key, brings: { _tag: "newHuman" } }),
    device.ada,
  );
  const own = yield* key("noor-sheet");
  yield* members.submit(
    yield* Signed.accept({ project, kind: "human", sheet: own.key }, device.noor, link),
  );
  yield* submit(
    Change.Granted.make({ project, key: device.noor.key, kind: "human", invite: link.key }),
    device.ada,
  );
  const signIn = Effect.fnUntraced(function* (human: HumanId, by: Person) {
    const command = yield* key(human + "-command");
    yield* submit(Change.Granted.make({ project, key: command.key, kind: "command" }), by);
    return Sender.cases.command.make({ key: command.key, actsFor: human });
  });
  const senders = { ada: yield* signIn(ada, device.ada), noor: yield* signIn(noor, device.noor) };
  const joined = Effect.fnUntraced(function* (name: string) {
    const agent = { id: AgentId.make(name + "-1"), name: AgentName.make(name) };
    yield* submit(Change.Joined.make({ project, agent }), device.ada);
    return Sender.cases.agent.make({ ...agent, actsFor: ada });
  });
  const [scout, kite] = [yield* joined("scout"), yield* joined("kite")];
  const stamp = yield* LedgerMiddleware.stamp(Identity.Stamp).pipe(
    Effect.provide(Identity.stamp),
    Effect.provideService(Identity.Senders, Effect.succeed([senders.ada])),
  );
  const write = (stream: string, type: string, body: Schema.Json) =>
    ledger.append(
      stream,
      EntryId.make(uuid()),
      stamp({ type, body, metadata: { tree: { project, sentAt: 1 } } }),
    );
  const room = (parent: string, name: string, access: "own" | "inherited") => {
    const id = name + "-room";
    const entry = { kind: "room", id, name };
    return Effect.as(write(Tree.stream, "changed", { _tag: "added", parent, entry, access }), id);
  };
  const right = (type: "Write" | "Delete", where: string, who: HumanId) =>
    write(Permissions.STREAM, type, {
      object: "room:" + where,
      relation: "user",
      subject: "human:" + who,
    });
  const agents = yield* room(yield* room("users", ada, "own"), "agents", "inherited");
  const scouts = yield* room(agents, scout.name, "own");
  const team = yield* room("public", "team", "own");
  for (const at of [scouts, team]) yield* right("Write", at, ada);
  /** The agent's saved start. */
  const start = processId();
  const none = { typed: null, resolved: null };
  const args = { project, name: scout.name, harness: "first", model: none, effort: none };
  yield* ledger.append("agents/requests", EntryId.make(scout.id), {
    type: "requested",
    body: { ...args, human: ada, agent: scout.id },
  });
  yield* ledger.append("agents/summons", EntryId.make(scout.id), {
    type: "summoned",
    body: { agent: scout.id, name: ada + "/" + scout.name, id: start, pid: uuid() },
  });
  yield* h.up(start);
  /** Stands in for the agents process, which gives each prompt its name. */
  const issued: Agent.Origin[] = [];
  yield* serveAgents(
    {
      call: () => Effect.die("not asked"),
      retire: () => Effect.die("not asked"),
      issue: ({ origin }) =>
        Effect.sync(() => {
          issued.push(origin);
          return { reference: uuid() };
        }),
      mention: () => Effect.die("not asked"),
      reply: () => Effect.die("not asked"),
      resume: () => Effect.die("not asked"),
    },
    () => Effect.void,
  ).pipe(Effect.provideServiceEffect(SocketServer.SocketServer, listen(h.folder, sockets.agents)));

  const { git, commits } = yield* sources;
  const origin = (starter: HumanId, more: Partial<Agent.Origin["work"]> = {}): Agent.Origin => ({
    start,
    work: { starter, room: team, agent: scout.id, role: "reviewer", job: "t7", ...more },
    caller: "signed",
  });
  /** A step asks for a prompt, as every step has to. */
  const prompt = (of: Agent.Origin) => {
    const step = Program.make("plan", {
      args: {},
      inputs: {},
      events: {},
      outputs: {},
      startup: { actions: [] },
      needs: [],
    });
    const request = [step.name, "a".repeat(64), Program.DeliveryId.make(uuid()), {}] as const;
    const code = { commit: commits[0], edits: false, roleBrief: null };
    return files.ask([...request], of, { _tag: "prompt", text: "work" }, code, h.issue).pipe(
      h.on,
      Effect.provideService(Repository, git),
      Effect.provide(Digest.layerWebCrypto),
      Effect.map(({ reference }) => reference),
    );
  };
  /** The turn's saved request, as `PaidTurns` saves it for the step. */
  const paid = (
    reference: string,
    given: readonly [Sender, ...Sender[]],
    more: { job?: string; room?: string; agent?: Sender } = {},
  ) =>
    ledger.append("os/turns", EntryId.make(reference), {
      type: "job",
      body: Schema.decodeUnknownSync(Schema.Json)({
        _tag: "job",
        reference,
        agent: scout,
        work: "work",
        reservation: 1,
        about: "brief 1",
        project,
        computer: place,
        room: team,
        step: { name: "step", id: uuid(), program: "plan", version: "a".repeat(64) },
        job: h.job,
        budget: { key: h.job, person: given[0].actsFor },
        send: "send-" + reference,
        senders: given,
        payer: ada,
        person: given[0].actsFor,
        ...more,
      }),
    });
  const allowed = (
    reference: string | null,
    of: Agent.Origin,
    action: Mac.Ask["action"] = "turn",
  ) => Effect.result(h.ask.allowed({ origin: of, reference, action }));
  return {
    ...h,
    senders,
    scout,
    kite,
    scouts,
    team,
    right,
    start,
    origin,
    prompt,
    paid,
    allowed,
    issued,
  };
});
const live = Layer.merge(Memory.layer(), Digest.layerWebCrypto);
const depth = { arbitrary: { runs: runsFor({ fast: 3, full: 6 }) } };

it.live(
  "Q1 the row of a prompt is there once it was issued: a reference nobody issued and one of another agent are a no, and a row nobody can read is asked again",
  () =>
    Effect.gen(function* () {
      const w = yield* world;
      const origin = w.origin(ada);
      const reference = yield* w.prompt(origin);
      expect(w.issued).toEqual([origin]);
      const delivery = Program.DeliveryId.make("d1");
      const look = (of: string, agent = w.scout.id) =>
        Effect.result(w.ask.lookup({ agent, delivery, reference: of, _tag: "prompt" }));
      const mine = { agent: w.scout.id, delivery, reference, _tag: "prompt" };
      expect(yield* look(reference)).toEqual(Result.succeed({ ...mine, ...origin }));
      expect(yield* look(uuid())).toEqual(no);
      expect(yield* look(reference, w.kite.id)).toEqual(no);
      const odd = uuid();
      yield* w.ledger.append("session-files/" + project, EntryId.make("prompt:" + odd), {
        type: "prompt",
        body: { _tag: "prompt", reference: odd },
      });
      expect(yield* look(odd)).toEqual(Result.fail(again));
      // Nor does it count as a no for who may.
      yield* w.paid(odd, [w.senders.ada]);
      expect(yield* w.allowed(odd, origin)).toEqual(Result.fail(again));
    }).pipe(Effect.scoped, Effect.provide(live)),
);

it.live.prop(
  "Q2 the people behind a prompt are those the project saved with its turn, in that order, whatever the asker says, and a turn that does not fit the prompt is a no",
  { first: Arbitrary.schema(Schema.Literals(["ada", "noor"])) },
  ({ first }) =>
    Effect.gen(function* () {
      const w = yield* world;
      const other = first === "ada" ? "noor" : "ada";
      for (const at of [w.scouts, w.team]) yield* w.right("Write", at, noor);
      const [one, two] = [w.senders[first], w.senders[other]];
      const origin = w.origin(one.actsFor);
      const reference = yield* w.prompt(origin);
      // Issued, and nobody asked for its turn yet.
      expect(yield* w.allowed(reference, origin)).toEqual(no);
      yield* w.paid(reference, [one, two]);
      const all = { project, owner: ada, senders: [one, two], harness: "first", up: true };
      expect(yield* w.allowed(reference, origin)).toEqual(Result.succeed(all));
      const changed: Record<string, Agent.Origin> = {
        "the other person asked": w.origin(two.actsFor),
        "another room": w.origin(one.actsFor, { room: "public" }),
        "another role": w.origin(one.actsFor, { role: "planner" }),
        "another job": w.origin(one.actsFor, { job: "t8" }),
        "another agent": w.origin(one.actsFor, { agent: w.kite.id }),
        "another start": { ...origin, start: processId() },
        "another caller": { ...origin, caller: "forged" },
      };
      for (const [why, said] of Object.entries(changed))
        expect(yield* w.allowed(reference, said), why).toEqual(no);
      expect(yield* w.allowed(uuid(), origin)).toEqual(no);
      for (const [why, more] of Object.entries({
        "a turn of another job": { job: uuid() },
        "a turn in another room": { room: "public" },
        "a turn of another agent": { agent: w.kite },
      })) {
        const next = yield* w.prompt(origin);
        yield* w.paid(next, [one, two], more);
        expect(yield* w.allowed(next, origin), why).toEqual(no);
      }
      // The prompt says that the second person asked for it, and the turn says who did.
      const wrong = w.origin(two.actsFor, { job: "t9" });
      const next = yield* w.prompt(wrong);
      yield* w.paid(next, [one, two]);
      expect(yield* w.allowed(next, wrong)).toEqual(no);
      yield* w.ledger.append("os/turns", EntryId.make(uuid()), { type: "job", body: {} });
      expect(yield* w.allowed(reference, origin)).toEqual(Result.fail(again));
    }).pipe(Effect.scoped, Effect.provide(live)),
  depth,
);

it.live(
  "Q3 a turn of somebody else's agent needs the right on the job's room and on the agent's own room, at every ask, and the owner needs nothing more",
  () =>
    Effect.gen(function* () {
      const w = yield* world;
      const ask = Effect.fnUntraced(function* (...given: readonly [Sender, ...Sender[]]) {
        const origin = w.origin(given[0].actsFor, { job: "job-" + uuid() });
        const reference = yield* w.prompt(origin);
        yield* w.paid(reference, given);
        return Effect.map(w.allowed(reference, origin), Result.isSuccess);
      });
      const { senders } = w;
      const [own, guest, both] = [
        yield* ask(senders.ada),
        yield* ask(senders.noor),
        yield* ask(senders.ada, senders.noor),
      ];
      const may = Effect.all([own, guest, both]);
      expect(yield* may).toEqual([true, false, false]);
      yield* w.right("Write", w.team, noor);
      expect(yield* may, "the job's room alone").toEqual([true, false, false]);
      yield* w.right("Write", w.scouts, noor);
      expect(yield* may, "both rooms").toEqual([true, true, true]);
      yield* w.right("Delete", w.team, noor);
      expect(yield* may, "the agent's room alone").toEqual([true, false, false]);
      yield* w.right("Write", w.team, noor);
      expect(yield* may, "both rooms again").toEqual([true, true, true]);
      yield* w.right("Delete", w.scouts, noor);
      expect(yield* may, "taken away").toEqual([true, false, false]);
    }).pipe(Effect.scoped, Effect.provide(live)),
);

it.live(
  "Q4 before a request has its name the project answers for the agent and its owner alone",
  () =>
    Effect.gen(function* () {
      const w = yield* world;
      const origin = w.origin(noor);
      expect(yield* w.allowed(null, origin, "accept")).toEqual(
        Result.succeed({ project, owner: ada, senders: [], harness: "first", up: true }),
      );
      expect(yield* w.allowed(null, origin, "start")).toEqual(no);
      expect(yield* w.allowed(null, w.origin(noor, { agent: w.kite.id }), "accept")).toEqual(no);
    }).pipe(Effect.scoped, Effect.provide(live)),
);
