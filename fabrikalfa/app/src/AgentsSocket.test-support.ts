// What the laws of the project's two private sockets share: every call by name, and a wire in memory that can break in the ways a real one
// does. Both ends use the adapter that a Unix socket gets, over a pair of Node streams, so nothing here opens a port or a file.
import { duplexPair, type Duplex } from "node:stream";

import * as NodeSocket from "@effect/platform-node/NodeSocket";
import { Arbitrary, type Cause, Effect, Fiber, Queue, type Schema } from "effect";
import { NetAddress } from "effect/net";
import { Socket, SocketServer } from "effect/socket";
import { TestClock } from "effect/testing";

import { AgentsCalls, ProjectCalls } from "./AgentsCalls.ts";
import { askAgents, askProject, serveAgents, serveProject } from "./AgentsSocket.ts";

/** Each call that crosses, the side that answers it, and whether that side can say a final no. Written out from the plan. */
export const calls = [
  { side: "project", name: "admit", no: false },
  { side: "project", name: "changed", no: false },
  { side: "project", name: "record", no: false },
  { side: "project", name: "lookup", no: true },
  { side: "project", name: "allowed", no: true },
  { side: "project", name: "summoned", no: false },
  { side: "project", name: "refuse", no: false },
  { side: "project", name: "files", no: false },
  { side: "project", name: "send", no: false },
  { side: "agents", name: "call", no: false },
  { side: "agents", name: "retire", no: false },
  { side: "agents", name: "issue", no: true },
  { side: "agents", name: "resume", no: true },
  { side: "agents", name: "home", no: true },
  { side: "agents", name: "read", no: true },
  { side: "agents", name: "outcome", no: true },
  { side: "agents", name: "said", no: true },
] as const;
export type Call = (typeof calls)[number];
export type Side = Call["side"];
type Name = Call["name"];

const schemas = ({ side, name }: Call) => {
  const requests: ReadonlyMap<string, { payloadSchema: unknown; successSchema: unknown }> = (
    side === "project" ? ProjectCalls : AgentsCalls
  ).requests;
  const { payloadSchema, successSchema } = requests.get(name)!;
  return {
    input: Arbitrary.schema(payloadSchema as Schema.Codec<unknown>),
    answer: Arbitrary.schema(successSchema as Schema.Codec<unknown>),
  };
};
/** An input and an answer for every call. */
export const every = Object.fromEntries(
  calls.map((call) => [call.name, Arbitrary.all(schemas(call))]),
) as { readonly [N in Name]: Arbitrary.Arbitrary<{ input: unknown; answer: unknown }> };

type Handle = (name: Name, input: unknown) => Effect.Effect<unknown, unknown>;
/** Serves one side, with one function behind all of its calls. */
export const serve = (
  side: Side,
  handle: Handle,
  failure: (cause: Cause.Cause<unknown>) => Effect.Effect<void> = () => Effect.void,
) => {
  const all: any = Object.fromEntries(
    calls
      .filter((call) => call.side === side)
      .map(({ name }) => [name, (input: unknown) => handle(name, input)]),
  );
  return side === "project" ? serveProject(all, failure) : serveAgents(all, failure);
};
const unasked = () => Effect.die("not asked");
/** The calls about a session that is there, for a side that a law asks none of them. */
export const noSessions = { home: unasked, read: unasked, outcome: unasked, said: unasked };
/** The asking end of one side, by the call's name. */
export const ask = (side: Side, other: Effect.Effect<void> = Effect.void) =>
  Effect.gen(function* () {
    const all: any = side === "project" ? yield* askProject(other) : yield* askAgents(other);
    return (name: Name, input: unknown): Effect.Effect<unknown, { readonly _tag: string }> =>
      all[name](input);
  });

/** Lets every stream and every fiber that has something to do go on. */
export const settle = Effect.promise(async () => {
  for (let i = 0; i < 20; i++) await new Promise((go) => setImmediate(go));
});
/** Lets this many seconds go by, one at a time, so that a wire can keep up with them. */
export const pass = (seconds: number) =>
  Effect.andThen(TestClock.adjust("1 second"), settle).pipe(Effect.repeat({ times: seconds - 1 }));
/** Asks until something else than "ask again" comes back, a second apart. */
export const until = <A>(asking: Effect.Effect<A, { readonly _tag: string }>) =>
  Effect.gen(function* () {
    let open = yield* Effect.forkChild(Effect.result(asking));
    for (let i = 0; i < 20; i++) {
      yield* settle;
      if (open.pollUnsafe()) {
        const got = yield* Fiber.join(open);
        if (got._tag === "Success" || got.failure._tag !== "AgentsUnavailable") return got;
        open = yield* Effect.forkChild(Effect.result(asking));
      }
      yield* pass(1);
    }
    return yield* Effect.die("still no answer");
  });

/** What the wire does with one line: gives it on as it is unless a law says otherwise. */
type Carry = (line: string, on: (text: string) => void, cut: () => void) => void;
const plain: Carry = (line, on) => on(line);

/** A wire between one asking end and one answering end. It can be down, cut, silent, or change what passes. */
export const wire = Effect.gen(function* () {
  const waiting = yield* Queue.unbounded<Duplex>();
  let serving = 0;
  let cutNow = () => {};
  const state = {
    up: true,
    asked: plain,
    answered: plain,
    /** Every line that went to the asking end. */
    answers: [] as string[],
    links: 0,
    cut: () => cutNow(),
  };
  const relay = (from: Duplex, to: Duplex, carry: () => Carry, cut: () => void) => {
    let text = "";
    from.setEncoding("utf8");
    from.on("data", (part: string) => {
      text += part;
      for (let end = text.indexOf("\n"); end >= 0; end = text.indexOf("\n")) {
        const line = text.slice(0, end + 1);
        text = text.slice(end + 1);
        carry()(line, (out) => void to.write(out), cut);
      }
    });
    from.on("end", cut);
  };
  const client = yield* NodeSocket.fromDuplex(
    Effect.suspend(() => {
      if (!state.up || serving === 0)
        return Effect.fail(
          new Socket.SocketError({
            reason: new Socket.SocketOpenError({ kind: "Unknown", cause: new Error("down") }),
          }),
        );
      const [near, a] = duplexPair();
      const [b, far] = duplexPair();
      const ends = [near, a, b, far];
      for (const end of ends) end.on("error", () => {});
      let whole = true;
      const cut = () => {
        if (!whole) return;
        whole = false;
        // What was written before still arrives, as on a real socket.
        a.end();
        b.end();
        setImmediate(() => ends.forEach((end) => end.destroy()));
      };
      relay(a, b, () => state.asked, cut);
      relay(
        b,
        a,
        () => (line, on, stop) => {
          state.answers.push(line);
          state.answered(line, on, stop);
        },
        cut,
      );
      cutNow = cut;
      state.links++;
      Queue.offerUnsafe(waiting, far);
      return Effect.acquireRelease(Effect.succeed(near), () => Effect.sync(cut));
    }),
  );
  const server = SocketServer.SocketServer.of({
    address: NetAddress.unixPathAddress("memory"),
    run: (handler) =>
      Effect.gen(function* () {
        serving++;
        yield* Effect.addFinalizer(() =>
          Effect.sync(() => {
            serving--;
            cutNow();
          }),
        );
        return yield* Queue.take(waiting).pipe(
          Effect.flatMap((far) =>
            NodeSocket.fromDuplex(Effect.succeed(far), { disableReconnects: true }).pipe(
              Effect.flatMap(handler),
              Effect.ignoreCause,
              Effect.forkScoped,
            ),
          ),
          Effect.forever,
        );
      }).pipe(Effect.scoped),
  });
  return Object.assign(state, {
    client: Effect.provideService(Socket.Socket, client),
    server: Effect.provideService(SocketServer.SocketServer, server),
  });
});

/** One input and one answer for each call, the same in every process that asks for this name. */
export const sample = (seed: string) =>
  Effect.map(
    Effect.orDie(Arbitrary.sampleEffect(Arbitrary.all(every), { count: 1, seed })),
    ([one]) => one!,
  );
