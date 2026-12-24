// The typed programs of `types.ts`, run. They compile with no silencing.
import { it } from "@effect/vitest";
import { Effect } from "effect";

import { implementGiven } from "../lib.ts";
import { both, go, one, outputs, run } from "./kit.ts";
import { c1given, c1yield, c2given, c2yield, c5yield, c7given, c7today } from "./types.ts";
import * as T from "./types.ts";

it.effect("typed programs", () =>
  Effect.gen(function* () {
    const say = (name: string, out: { exits: Array<string>; shown: Array<unknown> }) => console.log(`Y ${name} | ${out.exits.join(" / ")} | ${JSON.stringify(out.shown)}`);
    const lives = [[go(1), go(2)], [go(3)]];
    for (const [name, made] of Object.entries({ c2given, c2yield, c5yield, c7today, c7given, c8: T.c8 })) say(name, yield* run(made, lives));
    for (const [name, made] of Object.entries({ c1given, c1yield })) say(name, yield* run(made, lives));
    say("tool in setup with an init", yield* run(both(Effect.void, () => Effect.void).given, lives));
    // `given` with a tool in setup and an init of any kind: setup runs in the init, where no tool may run.
    const init = implementGiven(one, T.c1, { inputs: { go: () => Effect.void }, outputs, init: () => Effect.void });
    say("c1 plus an init, given", yield* run(init, lives));
    // `yield` with `setup` where `mine` was meant.
    let setups = 0;
    const setup = Effect.sync(() => ({ k: ++setups }));
    const { Program } = yield* Effect.promise(() => import("@kalfa/program"));
    yield* run(Program.implement(one, { inputs: { go: () => Effect.asVoid(setup) }, outputs }), lives);
    console.log(`Y setup where mine was meant | setups ${setups} for 3 messages in 2 lives`);
  }),
);
