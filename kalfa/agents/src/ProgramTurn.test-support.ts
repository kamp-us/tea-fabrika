import { createHash } from "node:crypto";
import { getActiveResourcesInfo } from "node:process";

import { expect } from "@effect/vitest";
import { Ledger, StorageFailed } from "@kalfa/ledger";
import { type Process, Program } from "@kalfa/program";
import { ProcessLedger } from "@kalfa/program/ledger";
import { Cause, Deferred, Effect, Layer, Option, Redacted, Schema, Scope, Stream } from "effect";
import { McpProtocol, McpTest } from "effect/ai";
import { TestClock } from "effect/testing";

import { Agents, NoSession, SessionId, type Open, type Permissions } from "./index.ts";
import { memory, read, zero } from "./Ledger.test-support.ts";
import { AgentsUnavailable } from "./ledger.ts";
import { layer, options, type peer } from "./Peer.test-support.ts";
import { type inputs, program, project, rows, setup } from "./Program.test-support.ts";
import {
  makeTurns,
  Turns,
  type PrivateRequest,
  type Reply,
  type Work,
  type TurnOperation,
} from "./program.ts";
import type { Prompt } from "./program/turn.ts";

type Draw = { [K in keyof typeof inputs]: (typeof inputs)[K]["Type"] };
type Key = typeof Work.Type;
type Host = Parameters<typeof makeTurns<ReturnType<typeof target>, string>>[1];
const note = Schema.Struct({ line: Schema.String }).annotate({
  actions: [],
  description: "Record a line.",
});
const target = (valid: boolean) =>
  Program.make("review", {
    args: {},
    inputs: { note, second: valid ? note : Schema.String.annotate({ actions: [] }) },
    events: {},
    outputs: { count: Schema.Int },
    startup: { actions: [] },
    needs: [],
  });

/** Node answers a hash from another thread, after a time no law can count. Here it is computed in
 * the call, so all of a worker's work is on the event loop and `idle` can see the end of it. */
crypto.subtle.digest = (algorithm, data) =>
  Promise.resolve(
    Uint8Array.from(
      createHash(
        (typeof algorithm === "string" ? algorithm : algorithm.name).replace("-", "").toLowerCase(),
      )
        .update(data as Uint8Array)
        .digest(),
    ).buffer,
  );

let waiting = 0;
/** Resolves once the event loop has nothing left that was put off, so whatever can happen without
 * the clock has happened, however busy the machine is. */
export const idle = Effect.promise(
  () =>
    new Promise<void>((done) => {
      waiting++;
      const look = () => {
        // Each other wait like this one has one call put off, and that is no work.
        const others = waiting - 1;
        if (getActiveResourcesInfo().filter((r) => r === "Immediate").length > others) {
          setImmediate(look);
          return;
        }
        waiting--;
        done();
      };
      setImmediate(look);
    }),
);

/** Fail with a name instead of running until the test's own limit. */
export const reach = Effect.fnUntraced(function* (what: string, ready: () => boolean) {
  for (let i = 0; !ready(); i++) {
    if (i > 400) return expect.fail("never reached: " + what);
    if (i > 0) yield* TestClock.adjust("1 second");
    yield* idle;
  }
});

export const client = (server: Parameters<Parameters<typeof makeTurns>[1]["transport"]>[0]) =>
  McpTest.makeClient(server.registrations, {
    name: server.name,
    protocols: [McpProtocol.v2025_11_25],
  }).pipe(Effect.orDie);

export const until = (ready: () => boolean) =>
  Effect.gen(function* () {
    while (!ready()) yield* Effect.yieldNow;
  });
export const all = (book: Ledger["Service"]) =>
  Stream.runCollect(book.streams("")).pipe(
    Effect.flatMap((names) =>
      Effect.forEach(names, (name) => Stream.runCollect(book.read(name, zero))),
    ),
    Effect.map((groups) => groups.flat()),
  );

export const fixture = Effect.fnUntraced(function* (
  draw: Draw,
  p: ReturnType<typeof peer>,
  valid = true,
) {
  const { human, other, book, request, process, address, summon, stop, kill } = yield* setup(draw);
  const agent = draw.id;
  const args = { ...request, model: { typed: null, resolved: null } };
  const local = yield* memory();
  const work = {
    starter: other,
    agent,
    room: "room/:" + draw.n,
    role: "role|/",
    job: "job|/" + draw.n,
  };
  const caller = "private-caller-" + draw.n;
  const text = "prompt-" + draw.n + ":" + draw.text;
  const { folder, permissions, servers } = options(draw.n);
  const prompts = () => p.calls.filter((c) => c.method === "session/prompt");
  const grants = {
    access: true,
    reopen: true,
    call: true,
    admit: true,
    read: true,
    config: true,
    start: true,
    answers: true,
  };
  const messages: unknown[] = [];
  const clients: Effect.Success<ReturnType<typeof McpTest.makeClient>>[] = [];
  const released: number[] = [];
  const calls: TurnOperation[] = [];
  const heard: (typeof Prompt.answer.Type)["result"][] = [];
  const replies: Reply[] = [];
  const errors: Cause.Cause<unknown>[] = [];
  const access: {
    work?: Key;
    caller?: string;
    delivery?: Program.DeliveryId;
    rule: Permissions;
    folder: string;
    servers: Open["servers"];
  } = { rule: permissions, folder, servers };
  const identity = new Map<string, Key>();
  const starts = new Map<string, typeof Process.Id.Type>();
  const cut = { attached: false, consume: false, lookup: false, admitted: false, reply: false };
  const outage = new StorageFailed({ cause: Redacted.make("private-" + draw.n) });
  const injected = Ledger.of({
    ...local,
    append: (name, id, row, options) => {
      if (
        (row.type === "attached" || row.type === "admitted" || row.type === "reply") &&
        cut[row.type]
      ) {
        cut[row.type] = false;
        return Effect.fail(outage);
      }
      return local.append(name, id, row, options);
    },
  });
  const paid = project(() => grants.start);
  const callbacks: Host = {
    lookup: (input) =>
      Effect.gen(function* () {
        const work = identity.get(input.reference);
        // The original inbox remains available before the new pid is ready.
        const start = starts.get(input.reference);
        if (cut.lookup) {
          cut.lookup = false;
          return yield* new AgentsUnavailable({ reason: outage });
        }
        if (!work || !start || !grants.access) return yield* new NoSession();
        return {
          ...input,
          delivery: access.delivery ?? input.delivery,
          start,
          caller: access.caller ?? caller,
          work,
        };
      }),
    authorize: (origin, action) =>
      Effect.suspend(() => {
        if (
          !grants.access ||
          (action === "reopen" && !grants.reopen) ||
          (action === "set" && !grants.config)
        )
          return new NoSession();
        return Effect.succeed(access.work ?? origin.work);
      }),
    open: () => ({
      folder: access.folder,
      permissions: access.rule,
      declaration: target(valid),
      caller: {
        sender: agent,
        check: (_, action) =>
          Effect.sync(() => (action._tag === "read" ? grants.read : grants.call)),
        send: (from, message, trace) =>
          Effect.suspend(() => {
            if (!grants.admit) return Effect.fail("not_allowed" as const);
            messages.push([from, message, trace]);
            return Effect.void;
          }),
        read: () => Effect.succeed({ count: draw.n }),
      },
    }),
    transport: (server) =>
      Effect.gen(function* () {
        clients.push(yield* client(server));
        const index = clients.length - 1;
        yield* Effect.addFinalizer(() => Effect.sync(() => released.push(index)));
        return access.servers;
      }),
    send: (receipt, message) =>
      Effect.gen(function* () {
        replies.push(receipt);
        if (!grants.answers) return false;
        const live = yield* process.whereis(address);
        if (Option.isNone(live) || live.value.id !== receipt.start) return false;
        const json = Schema.decodeUnknownSync(Schema.Json)(message);
        expect(ProcessLedger.acceptsInput([program], "agent", json)).toBe(false);
        expect(ProcessLedger.acceptsInput([program], "agent", json, true)).toBe(true);
        return yield* Effect.isSuccess(process.send(address, message, { id: receipt.token.id }));
      }),
    failure: (cause) =>
      Effect.sync(() => {
        errors.push(cause);
      }),
    project: paid.host,
  };
  const connect = (
    privateBook = injected,
    changes: Partial<Host> = {},
    using?: Agents["Service"],
  ) =>
    makeTurns(privateBook, { ...callbacks, ...changes }).pipe(
      Effect.provideService(Agents, using ?? agents),
    );
  const core = yield* Layer.build(layer({ first: p.row }));
  const agents = yield* Effect.provide(Agents, core);
  // Closing this scope leaves the book to the workers a law starts itself.
  const born = yield* Scope.fork(yield* Scope.Scope);
  const host = yield* connect().pipe(Scope.provide(born));
  const observe = (provider: Turns["Service"]) =>
    Turns.of({
      ...provider,
      call: (input) =>
        Effect.suspend(() => {
          calls.push(input);
          if (input._tag === "consume" && cut.consume) {
            cut.consume = false;
            cut.lookup = true;
          }
          return provider.call(input).pipe(
            Effect.tap((taken) =>
              Effect.sync(() => {
                if (taken && input._tag === "consume") heard.push(input.answer.result);
              }),
            ),
          );
        }),
    });
  // A restart gives the same live process a new worker, and sends it the calls the old one lost.
  const route = { to: host.provider, moved: Deferred.makeUnsafe<void>() };
  const provider = observe({
    ...host.provider,
    call: (input) =>
      Effect.suspend(() =>
        Effect.raceFirst(
          route.to.call(input),
          Effect.andThen(
            Deferred.await(route.moved),
            Effect.suspend(() => route.to.call(input)),
          ),
        ),
      ),
    retire: (id, how) => Effect.suspend(() => route.to.retire(id, how)),
  });
  const started = yield* summon(args, agent).pipe(Effect.provideService(Turns, provider));
  const start = started.id;
  const history = rows("journal/" + address + "#" + start);
  const origin = { work, start, caller };
  const issue = Effect.fnUntraced(function* (request: PrivateRequest, key = work, id = start) {
    const data = yield* host.issue({ ...origin, work: key, start: id }, request);
    identity.set(data.reference, key);
    starts.set(data.reference, id);
    return { _tag: request._tag, data };
  });
  const prompt = { _tag: "prompt", text } as const;
  const send = Effect.fnUntraced(function* (
    request: PrivateRequest = prompt,
    key = work,
    id = start,
  ) {
    const message = yield* issue(request, key, id);
    yield* process.send(address, message, { id: message.data.reference });
    return message.data.reference;
  });
  const state = (reference: string) => host.state(reference).pipe(Effect.map((s) => s._tag));
  const session = Effect.gen(function* () {
    const [name] = yield* Stream.runCollect(local.streams("session/"));
    if (!name) return expect.fail("session missing");
    const id = SessionId.make(name.slice("session/".length));
    return { id, rows: yield* read(local, id), value: yield* agents.session(id) };
  });
  const wake = (
    service = host.provider,
    ...messages: Program.Delivery<{ _tag: "prompt"; data: { reference: string } }>[]
  ) =>
    Stream.fromIterable(messages).pipe(
      program({ ...args, human, agent }),
      Stream.runDrain,
      Effect.provideService(Turns, observe(service)),
    );
  const end = (kind: "stop" | "kill") =>
    (kind === "stop" ? stop : kill)(agent).pipe(Effect.provideService(Turns, provider));
  return {
    paid,
    callbacks,
    route,
    born,
    heard,
    outage,
    cut,
    close: agents.close,
    host,
    work,
    access,
    origin,
    book,
    local,
    process,
    address,
    grants,
    history,
    prompts,
    prompt,
    calls,
    replies,
    errors,
    messages,
    clients,
    released,
    send,
    state,
    session,
    connect,
    wake,
    end,
    issue,
    identity,
    summon: (agent: Key["agent"]) =>
      summon(args, agent).pipe(Effect.provideService(Turns, provider)),
  };
});
