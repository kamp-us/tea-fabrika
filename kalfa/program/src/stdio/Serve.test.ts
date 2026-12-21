import * as NodeSocketServer from "@effect/platform-node/NodeSocketServer";
import { expect, it } from "@effect/vitest";
import {
  Context,
  Effect,
  FileSystem,
  Layer,
  Path,
  Queue,
  Redacted,
  Stdio,
  Stream,
  Tracer,
} from "effect";
import { NetAddress } from "effect/net";
import { type Socket, SocketServer } from "effect/socket";
import { vi } from "vitest";

import * as ProgramMcp from "../mcp/index.ts";
import { draws, host, refused, review, taken } from "../mcp/Server.test-support.ts";
import { open } from "./index.ts";
import { pipe } from "./relay.ts";
import { bytes, call, initialize, list, peer, ready, text } from "./Serve.test-support.ts";

vi.mock("@effect/platform-node/NodeSocketServer", () => ({ make: vi.fn() }));
const files = Layer.merge(
  Path.layer,
  FileSystem.layerNoop({ makeTempDirectoryScoped: () => Effect.succeed("/tmp/test") }),
);
const listen = Effect.fnUntraced(function* (server: ProgramMcp.Server) {
  const incoming = yield* Queue.unbounded<Socket.Socket>();
  vi.mocked(NodeSocketServer.make).mockImplementationOnce(({ path, allowHalfOpen }) => {
    expect(allowHalfOpen).toBe(true);
    return Effect.succeed(
      SocketServer.SocketServer.of({
        address: NetAddress.unixPathAddress(path!),
        run: (handler) =>
          Stream.fromQueue(incoming).pipe(
            Stream.runForEach((s) => Effect.forkScoped(handler(s))),
            Effect.andThen(Effect.never),
            Effect.scoped,
          ),
      }),
    );
  });
  const launch = yield* open(server, { version: "1" }).pipe(Effect.provide(files));
  const raw = Redacted.value(launch);
  const token = raw.env.find((v) => v.name === "KALFA_MCP_TOKEN")!.value;
  expect(JSON.stringify(launch)).not.toContain(token);
  expect(raw.args).toHaveLength(1);
  expect(raw.args.join(" ")).not.toContain(token);
  const connect = Effect.gen(function* () {
    const link = yield* peer;
    yield* Queue.offer(incoming, link.socket);
    yield* link.acquired;
    return link;
  });
  return { connect, token };
});

it.effect.prop(
  "S3 only one complete token admits a connection, even under contention",
  { draw: draws },
  ({ draw }) =>
    Effect.gen(function* () {
      let built = 0;
      const server = {
        name: draw.name,
        registrations: Layer.syncContext(() => {
          built++;
          return Context.empty();
        }),
      };
      const { connect, token } = yield* listen(server);
      const frame = token + "\n";
      const reject = Effect.fnUntraced(function* (attempt: string) {
        const link = yield* connect;
        yield* link.give(bytes(attempt));
        yield* link.eof;
        yield* link.closed;
        expect(link.writes).toEqual([]);
        expect(link.state.readers).toBe(1);
      });
      for (const bad of [
        "",
        token.slice(0, draw.line % token.length),
        token,
        token + "\r\n",
        "x" + frame.slice(1),
      ])
        yield* reject(bad);
      expect(built).toBe(0);
      const contenders = yield* Effect.all([connect, connect]);
      yield* Effect.forEach(contenders, (c) => c.give(bytes(frame)), { concurrency: "unbounded" });
      yield* Effect.raceAll(contenders.map((c) => Effect.raceFirst(c.closed, c.read)));
      yield* reject(frame);
      for (const c of contenders) yield* c.eof;
      for (const c of contenders) yield* c.closed;
      expect(contenders.flatMap((c) => c.writes)).toHaveLength(1);
      yield* reject(frame);
      expect(built).toBe(1);
      for (let cut = 0; cut < frame.length; cut++) {
        const other = yield* listen(server);
        expect(other.token).not.toEqual(token);
        const link = yield* other.connect;
        yield* link.give(bytes(other.token.slice(0, cut)));
        yield* link.give(
          bytes(other.token.slice(cut) + "\n" + initialize.slice(0, 3)),
          bytes(initialize.slice(3)),
        );
        yield* link.eof;
        yield* link.closed;
        expect(link.writes).toHaveLength(2);
        expect(JSON.parse(text(link.writes[1]!))).toMatchObject({
          id: 1,
          result: { serverInfo: { name: draw.name } },
        });
      }
    }).pipe(Effect.scoped),
  { arbitrary: { runs: 3 } },
);

it.effect.prop(
  "S4 isolated equal names check every call and drain the last reply",
  { draw: draws },
  ({ draw }) =>
    Effect.gen(function* () {
      const logs: Tracer.NativeSpan[] = [];
      const tracer = Tracer.make({
        span: (opts) => {
          const span = new Tracer.NativeSpan(opts);
          logs.push(span);
          return span;
        },
      });
      const setup = Effect.fnUntraced(function* (name: string, line: number) {
        const target = host({ ...draw, name, line });
        const bound = yield* ProgramMcp.server(review("review"), target.caller);
        const session = yield* listen(bound);
        const link = yield* session.connect;
        yield* link.give(bytes(session.token + "\n" + initialize));
        const opening = logs.findLast((s) => s.name === "program.mcp.open")!;
        const child = yield* peer;
        yield* child.give(yield* link.read);
        yield* child.eof;
        yield* pipe(child.socket, Redacted.make(session.token)).pipe(
          Effect.provide(Stdio.layerTest({})),
          Effect.scoped,
        );
        const relay = logs.findLast((s) => s.name === "program.mcp.pipe");
        expect(relay?.links).toMatchObject([
          {
            span: {
              _tag: "ExternalSpan",
              spanId: opening.spanId,
              traceId: opening.traceId,
              sampled: opening.sampled,
            },
            attributes: {},
          },
        ]);
        yield* link.reply(1, { serverInfo: { name: "review", version: "1" } });
        yield* link.give(bytes(ready + list));
        yield* link.reply(2, {
          tools: expect.arrayContaining([
            expect.objectContaining({ name: "read" }),
            expect.objectContaining({ name: "note" }),
          ]),
        });
        return { link, target, line };
      });
      const a = yield* setup(draw.name, draw.line).pipe(Effect.withTracer(tracer));
      const b = yield* setup(draw.name + "b", draw.line + 1).pipe(Effect.withTracer(tracer));
      for (const { link, target, line } of [a, b]) {
        const args = { data: { line: String(line) } };
        const ask = Effect.fnUntraced(function* (
          id: number,
          name: string,
          input: object,
          expected: unknown,
        ) {
          yield* link.give(
            bytes(call(id, name, input, { sender: "forged", to: "other", callId: draw.text })),
          );
          yield* link.reply(id, { structuredContent: expected });
        });
        yield* ask(3, "note", args, taken);
        expect(target.calls.at(-1)).toEqual([
          "send",
          target.target,
          target.sender,
          { _tag: "note", data: { line } },
          { callId: draw.text },
        ]);
        yield* ask(4, "note", { ...args, sender: "forged" }, refused("bad_input"));
        yield* ask(5, "note", { data: { line: false } }, refused("bad_input"));
        target.state.send = false;
        yield* ask(6, "note", args, refused("not_allowed"));
        target.state.live = false;
        yield* ask(7, "read", {}, refused("no_process"));
        target.state.live = true;
        yield* link.give(bytes(call(8, "read", {})));
        yield* link.eof;
        yield* link.closed;
        yield* link.reply(8, { structuredContent: { ...taken, output: { count: String(line) } } });
      }
      const spans = logs.filter((s) => s.name.startsWith("program.mcp."));
      expect(spans.filter((s) => s.name === "program.mcp.call")).toHaveLength(12);
      for (const span of spans) expect([...span.attributes]).toEqual([]);
    }).pipe(Effect.scoped),
  { arbitrary: { runs: 5 } },
);

it.effect.prop(
  "S7 failed bind, failed output and cancellation close each reader once",
  { draw: draws },
  ({ draw }) =>
    Effect.gen(function* () {
      const service = yield* ProgramMcp.server(review("review"), host(draw).caller);
      const error = new SocketServer.SocketServerError({
        reason: new SocketServer.SocketServerOpenError({ cause: draw.text }),
      });
      vi.mocked(NodeSocketServer.make).mockReturnValueOnce(Effect.fail(error));
      expect(yield* open(service, { version: "1" }).pipe(Effect.provide(files), Effect.flip)).toBe(
        error,
      );
      const sockets = yield* Effect.gen(function* () {
        const one = yield* listen(service);
        const two = yield* listen(service);
        const before = yield* one.connect;
        const after = yield* one.connect;
        yield* after.give(bytes(one.token + "\n"));
        yield* after.read;
        const broken = yield* two.connect;
        yield* broken.give(bytes(two.token + "\n"));
        yield* broken.read;
        broken.state.fail = true;
        yield* broken.give(bytes(initialize));
        yield* broken.closed;
        return [before, after, broken];
      }).pipe(Effect.scoped);
      for (const s of sockets) {
        yield* s.closed;
        expect(s.state.readers).toBe(1);
      }
    }).pipe(Effect.scoped),
  { arbitrary: { runs: 4 } },
);
