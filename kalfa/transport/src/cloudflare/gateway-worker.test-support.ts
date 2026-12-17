// The Worker the laws of `serve` (G1 to G12, slice 2 of ticket 2067) run against on real workerd: one plain Durable Object class, as an app
// writes it, that mounts the fixture app of `gateway-fixture.test-support.ts` on `serve` through the product's `Hibernation` Layer and passes
// its own `ws` to the gateway's slots. Three sockets reach one object, told apart by the path the client connects to, `/<object>/<role>`:
// `main` is accepted by the gateway's `upgrade` (its options ride in the query as JSON), `stranger` is accepted by the class itself and so is
// no gateway socket (raw platform tags may ride in the query as JSON, after its role), and `log` is the sink the gateway's reports are sent to,
// because after a sleep a slot has no other way to reach the client. A plain request to `push` runs `gateway.push` from `fetch`, outside any
// socket event (ticket 3223), and answers how it ended. Bundled by Alchemy as an async Worker (ticket 3222) and run by workerd.
import type * as cf from "@cloudflare/workers-types";
import { DurableObject } from "cloudflare:workers";
import { Cause, Effect, Layer, ManagedRuntime, Option, Schema } from "effect";

import { Format } from "../index.ts";
import { Tag } from "./Connection.ts";
import { fixtureGateway, REAL_SCRIPT } from "./gateway-fixture.test-support.ts";
import { ReportText } from "./gateway-wire.test-support.ts";
import type { Report } from "./gateway-wire.test-support.ts";
import { Gateway } from "./Gateway.ts";
import { Hibernation } from "./Hibernation.ts";
import { route } from "./platform-wire.test-support.ts";
import {
  LoosePushedText,
  Pushed,
  PushOutcome,
  RawTagsText,
  TargetText,
} from "./push-wire.test-support.ts";

// The platform globals the Worker uses, typed by the platform.
declare const WebSocketPair: typeof cf.WebSocketPair;
declare const Response: typeof cf.Response;

interface Env {
  readonly GATES: cf.DurableObjectNamespace;
}

/** The options a client gave `upgrade`, as the JSON in the query says; none when the query has none. */
const OptionsText = Schema.fromJsonString(
  Schema.Struct({
    traceFrames: Schema.optionalKey(Schema.Boolean),
    tags: Schema.optionalKey(Schema.Array(Tag)),
  }),
);

const encodeReport = Schema.encodeSync(ReportText);

const decodeOptions = Schema.decodeUnknownSync(OptionsText);

const decodeTarget = Schema.decodeUnknownSync(TargetText);

const decodeValue = Schema.decodeUnknownSync(LoosePushedText);

const decodeTags = Schema.decodeUnknownSync(RawTagsText);

/** A query parameter the route needs; a request without it is no law's. */
const required = (query: URLSearchParams, name: string): string => {
  const value = query.get(name);

  if (value === null) {
    throw new Error(`the route needs ${name}`);
  }

  return value;
};

export class GatewayGate extends DurableObject<Env> {
  // The gateway's reports go to every `log` socket the object holds, which is how a later wake reaches the client.
  readonly report = (made: typeof Report.Type): Effect.Effect<void> =>
    Effect.sync(() => {
      const text = encodeReport(made);

      for (const sink of this.ctx.getWebSockets("log")) {
        sink.send(text);
      }
    });

  // Built on the first event of each wake; the platform drops it when the object sleeps.
  readonly gateway = ManagedRuntime.make(
    fixtureGateway(this.report, REAL_SCRIPT).pipe(
      Layer.provide(Format.layerJsonRpc),
      Layer.provide(Hibernation.layer(this.ctx)),
    ),
  );

  isLog(ws: cf.WebSocket): boolean {
    return this.ctx.getTags(ws).includes("log");
  }

  override async fetch(request: cf.Request): Promise<cf.Response> {
    const found = route(request.url);

    if (Option.isNone(found)) {
      throw new Error("the Worker sends only routes the object can read");
    }

    const query = new URL(request.url, "http://probe.invalid").searchParams;

    if (found.value.role === "main") {
      const options = query.get("options");

      return this.gateway.runPromise(
        Gateway.use((gateway) =>
          gateway.upgrade(options === null ? undefined : decodeOptions(options)),
        ),
      );
    }

    if (found.value.role === "push") {
      const to = decodeTarget(required(query, "to"));
      const value = decodeValue(required(query, "value"));

      const outcome = await this.gateway.runPromise(
        Gateway.use((gateway) => gateway.push(to, Pushed, value)).pipe(
          Effect.match({
            onSuccess: (): typeof PushOutcome.Type => "ok",
            onFailure: (error) => error.reason,
          }),
        ),
      );

      return new Response(outcome);
    }

    const tags = query.get("tags");
    const pair = new WebSocketPair();
    this.ctx.acceptWebSocket(pair[1], [
      found.value.role,
      ...(tags === null ? [] : decodeTags(tags)),
    ]);

    return new Response(null, { status: 101, webSocket: pair[0] });
  }

  override async webSocketMessage(ws: cf.WebSocket, message: string | ArrayBuffer): Promise<void> {
    if (!this.isLog(ws)) {
      await this.gateway.runPromise(
        Gateway.use((gateway) => gateway.webSocketMessage(ws, message)),
      );
    }
  }

  override async webSocketClose(
    ws: cf.WebSocket,
    code: number,
    reason: string,
    wasClean: boolean,
  ): Promise<void> {
    if (!this.isLog(ws)) {
      await this.gateway.runPromise(
        Gateway.use((gateway) => gateway.webSocketClose(ws, code, reason, wasClean)),
      );
    }
  }

  override async webSocketError(ws: cf.WebSocket, error: unknown): Promise<void> {
    if (!this.isLog(ws)) {
      await this.gateway.runPromise(Gateway.use((gateway) => gateway.webSocketError(ws, error)));
    }
  }
}

// oxlint-disable-next-line import/no-default-export -- edge: workerd loads a Worker by its default export (0058)
export default {
  // `/<object>/<role>`: the first segment names the object, so each run has an object of its own.
  async fetch(request: cf.Request, env: Env): Promise<cf.Response> {
    const found = route(request.url);

    // A path that names no object and role is no gate's: say so, which is also how the readiness request is answered.
    if (Option.isNone(found)) {
      return new Response("no such route", { status: 404 });
    }

    try {
      return await env.GATES.getByName(found.value.object).fetch(request);
    } catch (error) {
      return new Response(Cause.pretty(Cause.die(error)), { status: 500 });
    }
  },
};
