/** Loads the scripts of a project's packs against the rooms that this kalfa installs. Nothing here reads what a project saved. */
import { importPath } from "@kalfa/fabsh";
import { HumanId, type ProjectId } from "@kalfa/identity";
import { type Access, browse, type Directory, RoomDoor, TreeRefused } from "@kalfa/kernel";
import { Position } from "@kalfa/ledger";
import type { Process } from "@kalfa/program";
import { Array as Arr, Effect, Equal, Result, Schema } from "effect";

import { installed, type mount } from "./Pack.ts";
import { type Listing, Read } from "./Read.ts";
import { prepareWithInterpreter } from "./Script.ts";
import type { LoadScript, Plan, Script, Unloaded } from "./StartFile.ts";
import { Tree } from "./Tree.ts";
import { strict } from "./TreeLedger.ts";

type Place = {
  readonly project: ProjectId;
  readonly computer: typeof Process.Place.Type;
};
const refuse = (reason: TreeRefused["reason"]) => Effect.fail(new TreeRefused({ reason }));
/** Every room, since each installed room is this kalfa's own. */
const all = RoomDoor.of({ check: () => Result.void });
/**
 * The project tree as this kalfa installs it. It says whether a script is the one that this kalfa has, and nothing of who may use it: the
 * prompt and the script's runner ask that of the project's own tree. The reader and the position are fixed, so a job that saved a read
 * finds the same one after any restart.
 */
export const installedTree = (rooms: Directory, { project, computer }: Place) => {
  const list = Effect.fnUntraced(function* (target: string | Read) {
    const { room, ...shown } = yield* browse(rooms, target).pipe(
      Effect.provideService(RoomDoor, all),
    );
    const route = rooms.route(room);
    if (!Arr.isArrayNonEmpty(route)) return yield* refuse("unavailable");
    const read: Read = {
      project,
      computer,
      room,
      route,
      readers: [{ _tag: "human", id: HumanId.make("project") }],
      since: Position.make(1),
    };
    if (typeof target !== "string" && !Equal.equals(read, target)) return yield* refuse("ended");
    return { read, ...shown } satisfies typeof Listing.Type;
  });
  return Tree.of({
    open: list,
    resume: (saved) =>
      Schema.decodeUnknownEffect(
        Read,
        strict,
      )(saved).pipe(
        Effect.catch(() => refuse("invalid")),
        Effect.flatMap(list),
      ),
    check: (room: string, _action: Access) =>
      rooms.rooms.has(room) ? Effect.void : refuse("denied"),
  });
};

const because = (why: Unloaded) => Effect.fail(why);
/** What loading a project's scripts takes from its host. */
export interface ScriptHost extends Place {
  /** The runner of every script, with its version. */
  readonly interpreter: Parameters<typeof prepareWithInterpreter>[0];
}
/**
 * Loads the scripts of these packs one by one, or says why this kalfa cannot. The answer comes from the installed programs alone: no start
 * file, no job and nothing saved changes it.
 */
export const scriptsOf = (
  packs: readonly ReturnType<typeof mount>[],
  host: ScriptHost,
): LoadScript => {
  const loaded = new Map<string, Result.Result<Plan, Unloaded>>();
  return (script, { entries, scripts, tree, unloaded }) => {
    const provided = Effect.provideService(Tree, installedTree(tree, host));
    const check = Effect.fnUntraced(function* (
      { path, room, version, reading }: Script,
      above: readonly string[],
    ): Effect.fn.Return<Plan, Unloaded> {
      // The next two and `borrows` go away with ticket 4561: a job would then depend on what a start file names, or on a running process.
      for (const line of reading.normalized)
        if (line._tag === "requirement")
          return yield* because({ _tag: "role", role: line.actor.text });
      const around = [path, ...above];
      const home = path.split("/", 3).join("/") + "/";
      for (const line of reading.normalized) {
        if (line._tag !== "import") continue;
        const { room, name } = line;
        const from = importPath({ path, revision: version }, room.text) ?? room.text;
        const program = `${from}/${name.text}`;
        if (entries.has(program) && program.startsWith(home)) continue;
        if (unloaded.has(program)) return yield* because({ _tag: "calls", program });
        const called = scripts.get(program);
        if (!called || !program.startsWith(home))
          return yield* because({ _tag: "missing", program });
        if (around.includes(program)) return yield* because({ _tag: "circle", program });
        const answer = yield* Effect.result(load(called, around));
        if (Result.isFailure(answer)) return yield* because({ _tag: "calls", program });
      }
      const pack = packs.find((one) => installed(one)?.has(room))!;
      const cut = path.lastIndexOf("/");
      const plan = yield* prepareWithInterpreter(host.interpreter)(
        pack,
        path.slice(0, cut),
        path.slice(cut + 1),
      ).pipe(
        provided,
        Effect.mapError((cause): Unloaded => {
          // Only the check of the script's own text has words for its author.
          if (!("explanation" in cause)) return { _tag: "code" };
          const line = reading.source.slice(0, cause.range.start).split("\n").length;
          return { _tag: "fault", line, problem: cause.explanation };
        }),
      );
      for (const use of plan.uses) {
        if (!("need" in use) || use.choice._tag !== "outstanding") continue;
        const { operation } = use.need.contract;
        for (const { declaration } of entries.values())
          if (declaration.provides?.some((offer) => offer.operation === operation))
            return yield* because({ _tag: "borrows", operation });
      }
      return plan;
    });
    const load = (file: Script, above: readonly string[]): Effect.Effect<Plan, Unloaded> =>
      Effect.suspend(() => {
        const known = loaded.get(file.path);
        if (known) return Effect.fromResult(known);
        return Effect.result(check(file, above)).pipe(
          Effect.tap((answer) => Effect.sync(() => loaded.set(file.path, answer))),
          Effect.flatMap(Effect.fromResult),
        );
      });
    return load(script, []);
  };
};
