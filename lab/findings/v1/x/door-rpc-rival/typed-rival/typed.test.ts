/** The rival with its types kept (`./Machine.ts`): the judge, and upstream's typed client with no group by hand. */
import { Effect, Layer, Schema, Scope } from "effect";
import * as FetchHttpClient from "effect/http/FetchHttpClient";
import { RpcClient, RpcSerialization } from "effect/rpc";
import { expect, it } from "vitest";

import { play } from "../../../study/reservations/client/run.ts";
import { startChecks } from "../../../study/reservations/tester/checks.ts";
import { folder, open } from "../../../test/kit.ts";
import { door } from "../door.ts";
import { MessageId, serve } from "../serve.ts";
import { contract } from "./contract.ts";
import * as Machine from "./Machine.ts";
import { reservations } from "./reservations.ts";

const app = door(reservations, reservations.declaration.questions);
startChecks("the typed rival", app);
it("the client's script", async () => expect((await play(app)).first).toBe(null));

it("upstream's client over the machine's own contract is typed, and a slip is an error to the compiler", async () => {
  const copy = await open(folder(), reservations, reservations.layer);
  const group = contract(reservations);
  const handler = await copy.run(
    Scope.provide(serve(reservations, group as never, copy.p), copy.scope),
  );
  const claim = (who: string) => ({ room: "oak", hour: 9, who });
  const work = Effect.gen(function* () {
    const calls = yield* RpcClient.make(group);
    const first = yield* calls.claim(claim("ann"), { headers: { [MessageId]: "a" } });
    const by: string = yield* calls.claim(claim("bob")).pipe(
      Effect.as("nobody"),
      Effect.catchTag("Taken", (taken) => Effect.succeed(taken.by)),
      Effect.catchTag("StepRefused", (no) => Effect.succeed(no.reason)),
    );
    const holder: string | null = yield* calls["read:holder"]({ room: "oak", hour: 9 });
    // @ts-expect-error a name that is not there
    const none = calls.clam;
    // @ts-expect-error a payload that does not fit
    const bad = yield* Effect.exit(calls["read:holder"]({ room: "oak" }));
    // @ts-expect-error a failure that `cancel` does not declare
    const wrong = calls.cancel(claim("ann")).pipe(Effect.catchTag("Taken", () => Effect.void));
    // @ts-expect-error an answer of another type
    const text: string = first.hour;
    return [first, by, holder, none, bad._tag, typeof wrong, text];
  }).pipe(
    Effect.scoped,
    Effect.provide(
      RpcClient.layerProtocolHttp({ url: "http://door/" }).pipe(
        Layer.provide([FetchHttpClient.layer, RpcSerialization.layerJson]),
      ),
    ),
    Effect.provideService(FetchHttpClient.Fetch, (url, init) => handler(new Request(url, init))),
  );
  expect((await Effect.runPromise(work)).slice(0, 3)).toEqual([claim("ann"), "ann", "ann"]);
});

it("an argument that is not declared, or declared with another type, is an error where the question is written", () => {
  const M = Machine.model({ n: Schema.Int });
  const said = [
    // @ts-expect-error `read` wants an argument and none is declared
    M.output(Schema.Int, ({ n }, { by }: { readonly by: number }) => n + by),
    // @ts-expect-error declared as text, read as a number
    M.output(Schema.Int, ({ n }, { by }) => n + by, Schema.Struct({ by: Schema.String })),
    M.output(Schema.Int, ({ n }, { by }) => n + by, Schema.Struct({ by: Schema.Int })),
    M.output(Schema.Int, ({ n }) => n),
  ];
  expect(said.map(({ argument }) => argument !== undefined)).toEqual([false, true, true, false]);
});

it("counterexample: a library's question that wants an argument and does not say so compiles, and dies when asked", async () => {
  const M = Machine.model({ n: Schema.Int });
  const library: Machine.Use = {
    key: "marks",
    slice: Schema.Array(Schema.String),
    init: () => ["a"],
    outputs: { mark: { schema: Schema.String, read: (model, { at }) => model.marks[at] } },
  };
  const program = Machine.make("p", {
    model: M.fields,
    init: () => ({ n: 1 }),
    inputs: {},
    outputs: { n: M.output(Schema.Int, ({ n }) => n) },
    uses: [library],
  });
  const group = contract(program);
  // It is served, and neither the typed contract nor the compiler knows of it.
  const known: ReadonlyArray<"read:n"> = [...group.requests.values()].map((rpc) => rpc._tag);
  expect(known).toEqual(["read:n", "read:mark"]);
  const served = await door(program, program.declaration.questions)(folder());
  expect(await served.read("n")).toEqual({ ok: 1 });
  expect(await served.read("mark", { at: 0 })).toMatchObject({ failed: { tag: "Refused" } });
  expect(await served.read("mark")).toMatchObject({ failed: { data: [{ _tag: "Die" }] } });
});
