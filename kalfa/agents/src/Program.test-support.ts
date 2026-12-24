import { createHash, generateKeyPairSync, sign } from "node:crypto";

import {
  AgentId,
  AgentName,
  Change,
  HumanId,
  KeyId,
  Membership,
  ProjectId,
  Signed,
  type Signer,
} from "@kalfa/identity";
import * as MembershipLedger from "@kalfa/identity/ledger";
import { Ledger, RemoteLedger, Revision } from "@kalfa/ledger";
import * as Memory from "@kalfa/ledger/memory";
import { Process } from "@kalfa/program";
import { JournalLedger } from "@kalfa/program/ledger";
import { SupervisorMemory } from "@kalfa/program/memory";
import { Context, Effect, Layer, Option, Schedule, Schema, Stream } from "effect";
import { WebCrypto } from "effect/crypto";

import { make, type makeTurns, supervise, Turns, operation } from "./program.ts";

const part = Schema.String.check(Schema.isPattern(/^[a-z0-9][a-z0-9_-]{0,30}$/u));
export const inputs = {
  human: part,
  name: part,
  id: AgentId,
  n: Schema.Int.check(Schema.isBetween({ minimum: 1, maximum: 100000 })),
  text: Schema.String,
};
export const runs = { arbitrary: { runs: 12 } };

const signer = (): Signer<never, never> => {
  const pair = generateKeyPairSync("ed25519");
  const bytes = pair.publicKey.export({ format: "der", type: "spki" });
  return {
    key: KeyId.make("ed25519:" + bytes.subarray(-32).toString("base64url")),
    sign: (bytes) => Effect.sync(() => sign(null, bytes, pair.privateKey)),
  };
};
export const first = signer();
export const second = signer();
const invite = signer();
const sheet = signer();
const otherSheet = signer();

const shas = new Map(
  ["SHA-1", "SHA-256", "SHA-384", "SHA-512"].map((sha) => [sha, sha.replace("-", "")]),
);
const digest: typeof crypto.subtle.digest = (algorithm, data) => {
  const sha = shas.get((typeof algorithm === "string" ? algorithm : algorithm.name).toUpperCase());
  if (sha === undefined) return crypto.subtle.digest(algorithm, data);
  const bytes = ArrayBuffer.isView(data)
    ? new Uint8Array(data.buffer, data.byteOffset, data.byteLength)
    : new Uint8Array(data);
  return Promise.resolve(Uint8Array.from(createHash(sha).update(bytes).digest()).buffer);
};
/** The real one with some of its members swapped. Its own methods still run on the real one. */
const but = <T extends object>(real: T, swapped: Partial<T>): T =>
  new Proxy(real, {
    get: (_, name) => {
      if (Object.hasOwn(swapped, name)) return Reflect.get(swapped, name);
      const value: unknown = Reflect.get(real, name);
      return typeof value === "function" ? value.bind(real) : value;
    },
  });
/** Node answers a hash from another thread, after a time no law can count. Here a SHA is computed in
 * the call, so all of a worker's work is on the event loop and `idle` can see the end of it. */
const hashing = WebCrypto.layer(but(crypto, { subtle: but(crypto.subtle, { digest }) }));

const members = Membership.layer.pipe(Layer.provide(MembershipLedger.layer));
/** Everything a start needs, over the given shared book. */
export const servicesOver = <E>(book: Layer.Layer<Ledger | RemoteLedger, E>) =>
  Layer.mergeAll(
    Layer.succeed(
      Turns,
      Turns.of({
        contract: operation,
        call: () => Effect.die("unexpected turn"),
        retire: () => Effect.void,
      }),
    ),
    members,
    JournalLedger.layer(),
    SupervisorMemory.layer,
    Process.layerMemory(),
  ).pipe(Layer.provideMerge(book), Layer.provideMerge(hashing));
export const services = servicesOver(Memory.layer());

export const membership = (book: RemoteLedger["Service"]) =>
  Layer.build(Layer.fresh(members).pipe(Layer.provide(Layer.succeed(RemoteLedger, book)))).pipe(
    Effect.map(Context.get(Membership)),
  );

export const rows = (stream: string) =>
  Effect.flatMap(Ledger, (book) => Stream.runCollect(book.read(stream, Revision.make(0))));
export const changes = rows(MembershipLedger.STREAM);
export const view = Effect.flatMap(Membership, (service) =>
  service.view.pipe(Effect.map(Option.getOrThrow)),
);
export const program = supervise(Schedule.spaced("1 second"));
type Home = Parameters<typeof make>[0]["home"];
/** What a project gives a summon: whose start it is, and the room of each agent. */
export const homeOf = (caller: Home["caller"], room: Home["room"] = roomed): Home => ({
  caller,
  root: Process.Id.make(caller.pid),
  room,
  free: () => true,
});
const roomed: Home["room"] = (agent) => Effect.succeed("room-of-" + agent);
export const root = { name: "root", pid: Process.Pid.make("6f1d8a52-9f0c-4e1b-8a53-1c1f7f2f9a01") };
const top = homeOf(root);
export const calls = (who = first, home = top) =>
  make({ signer: who, error: Schema.Never, program, home });

type Project = Parameters<typeof makeTurns>[1]["project"];
type Ask = Parameters<Project["admit"]>[0];
type Report = Parameters<Project["record"]>[0];
/** A project that keeps what it was asked and told. A law swaps one part to lose or hold a reply. */
export const project = (allowed = () => true) => {
  const asks: Ask[] = [];
  const reports: Report[] = [];
  const parts: {
    decide: Project["admit"];
    before: Project["record"];
    after: Project["record"];
    changed: () => Effect.Effect<void>;
  } = {
    decide: () => Effect.sync(() => ({ _tag: allowed() ? "yes" : "no" })),
    before: () => Effect.void,
    after: () => Effect.void,
    changed: () => Effect.never,
  };
  const host: Project = {
    admit: (ask) =>
      Effect.suspend(() => {
        asks.push(ask);
        return parts.decide(ask);
      }),
    changed: () => Effect.suspend(() => parts.changed()),
    record: (report) =>
      Effect.gen(function* () {
        yield* parts.before(report);
        reports.push(report);
        yield* parts.after(report);
      }),
  };
  /** What the project shows for one turn: each different ending, and the newest cost. */
  const shown = (reference: string) => {
    const own = reports.filter((r) => r.reference === reference);
    const ends = own.filter((r) => r._tag !== "cost" && r._tag !== "unknown");
    const costs = own.filter((r) => r._tag === "cost").sort((a, b) => b.count - a.count);
    return {
      ends: [...new Set(ends.map((r) => (r._tag === "ended" ? r.reason : r._tag)))],
      cost: costs[0]?.cost,
      seen: costs[0]?.seen,
      counts: costs.map((r) => r.count),
    };
  };
  return { asks, reports, parts, host, shown };
};

export const setup = Effect.fnUntraced(function* (draw: {
  human: string;
  name: string;
  n: number;
  text: string;
}) {
  const process = yield* Process;
  const members = yield* Membership;
  const book = yield* Ledger;
  const project = ProjectId.make("p" + draw.n);
  const human = HumanId.make(draw.human);
  const name = AgentName.make(draw.name);
  const request = {
    project,
    name,
    harness: "first",
    model: { typed: draw.text, resolved: "resolved:" + draw.text },
    effort: { typed: null, resolved: null },
  };
  yield* members.submit(
    yield* Signed.make(
      Change.Created.make({
        project,
        human,
        device: first.key,
        sheet: sheet.key,
      }),
      first,
    ),
  );
  const other = HumanId.make("b" + human);
  const addOther = Effect.gen(function* () {
    yield* members.submit(
      yield* Signed.make(
        Change.Invited.make({
          project,
          human: other,
          invite: invite.key,
          brings: { _tag: "newHuman" },
        }),
        first,
      ),
    );
    yield* members.submit(
      yield* Signed.accept({ project, kind: "human", sheet: otherSheet.key }, second, invite),
    );
    yield* members.submit(
      yield* Signed.make(
        Change.Granted.make({
          project,
          kind: "human",
          key: second.key,
          invite: invite.key,
        }),
        first,
      ),
    );
  });
  const address = Process.Name.make(human + "/" + name);
  return { process, members, book, human, other, request, address, addOther, ...calls() };
});
