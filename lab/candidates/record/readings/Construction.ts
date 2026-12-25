/**
 * The other reading of "where does a program say what it uses": it has no `uses` list. Its states, commands and
 * libraries are made while the program is put together, as a `Ref` is made inside a `Layer`, and `has` hands each to
 * the program and gives it back. The kernel gets the same list, so a clash, a rename and dropped data are found before
 * the first step as before.
 *
 * The price is in `test/readings.test.ts`: the compiler no longer knows the names, so a state from outside is a defect
 * at its first use. A page cannot import a state that lives in here, and asks by an input.
 */
import { Context, Effect } from "effect";
import type { Command } from "../program/index.ts";
import { Program } from "../program/index.ts";
import type { State } from "../state/index.ts";

class Parts extends Context.Service<Parts, Array<Program.Use>>()("lab/Construction/Parts") {}

/** Makes this part the program's own. */
export const has = <const Part extends Program.Use>(part: Part): Effect.Effect<Part, never, Parts> => Effect.map(Parts, (parts) => (parts.push(part), part));

type AnyStep = State.Read<string> | State.Write<string> | Command.Request<string>;

/** `build` makes the parts and returns the handlers. It runs once, now, and cannot wait. */
export const implement = <P extends Program.Any>(
  program: P,
  build: Effect.Effect<{ readonly [K in keyof P["inputs"]]: (payload: P["inputs"][K]["Type"]) => Effect.Effect<Program.Said<Program.EventOf<P>>, P["error"]["Type"], AnyStep> }, never, Parts>,
  options?: { readonly retired?: ReadonlyArray<string>; readonly renamed?: { readonly [old: string]: string } },
): Program.Implementation<P, string, unknown> => {
  const uses: Array<Program.Use> = [];
  const handlers = Effect.runSync(Effect.provideService(build, Parts, uses));
  return Program.implement(program as Program.Any, { ...options, uses, handlers } as never) as never;
};
