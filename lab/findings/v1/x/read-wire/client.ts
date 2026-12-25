/** Opens the program on one wiring behind one door, and speaks to it with upstream's typed client over JSON text. */
import { Cause, Effect, Exit, Layer, Scope } from "effect";
import * as FetchHttpClient from "effect/http/FetchHttpClient";
import { RpcClient, RpcSerialization } from "effect/rpc";

import { open } from "../../test/kit.ts";
import { contract, serve as asItIs } from "../door-rpc/serve.ts";
import { type Wiring, wirings } from "./program.ts";

export type Serve = typeof asItIs;

export const group = contract(wirings.checked.P.declaration);
const typed = RpcClient.make(group);
export type Client = Effect.Success<typeof typed>;

export const start = async (dir: string, wiring: Wiring, serve: Serve = asItIs, listen = true) => {
  const { P, live } = wirings[wiring];
  const copy = await open(dir, P, live);
  const handler = await copy.run(Scope.provide(serve(contract(P.declaration), copy.p), copy.scope));
  /** Every body that left the door, as text: what a stranger can read, whatever the client makes of it. */
  const sent: Array<string> = [];
  const fetch = async (url: any, init: any) => {
    const response = await handler(new Request(url, init));
    if (!listen) return response;
    sent.push(await response.clone().text());
    return response;
  };
  const wire = RpcClient.layerProtocolHttp({ url: "http://door/" }).pipe(
    Layer.provide([FetchHttpClient.layer, RpcSerialization.layerJson]),
  );
  const call = <A, E>(use: (client: Client) => Effect.Effect<A, E, any>) =>
    Effect.runPromise(
      Effect.exit(Effect.flatMap(typed, use)).pipe(
        Effect.scoped,
        Effect.provide(wire),
        Effect.provideService(FetchHttpClient.Fetch, fetch as never),
      ) as Effect.Effect<Exit.Exit<A, E>>,
    );
  return { ...copy, handler, sent, call };
};

/** How a call ended, in a form a table can hold. */
export const told = (exit: Exit.Exit<unknown, unknown>): unknown => {
  if (Exit.isSuccess(exit)) return { answer: exit.value };
  const [reason] = exit.cause.reasons;
  if (reason?._tag === "Fail")
    return {
      fails: reason.error instanceof Error ? reason.error.constructor.name : "?",
      ...(reason.error as object),
    };
  const bug = Cause.squash(exit.cause);
  return { dies: bug instanceof Error ? bug.message : bug };
};
