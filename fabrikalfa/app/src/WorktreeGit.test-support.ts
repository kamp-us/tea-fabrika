// Says when this computer's Git is too old for a law that works in an agent's worktree here. The worktree of a real container has the Git of
// its image, so a law that opens one there needs none of this.
import type * as Worktree from "@kalfa/git/Worktree";
import { Context, Deferred, Duration, Effect } from "effect";

/**
 * The oldest Git that opens a worktree or takes from it, as `@kalfa/git/Worktree` says in words: the first with `--attr-source`. Each script that
 * needs it passes that option.
 */
const NEEDS = { major: 2, minor: 41 };
const SHORT: Worktree.Limit = { bytes: 10_000, time: Duration.seconds(10) };

/** This computer cannot run the law. Its message holds nothing of the project. */
export class Unfit extends Error {}
/** Ends the law, and says why. */
export class Ending extends Context.Service<Ending, Deferred.Deferred<never>>()(
  "@kampus/fabrikalfa/test/Ending",
) {}
/** Runs a law, and ends it at once when this computer cannot run it. The project only logs a fault of its agent's side and waits, so nobody would hear of it. */
export const orUnfit = <A, E, R>(law: Effect.Effect<A, E, R>) =>
  Effect.gen(function* () {
    const ending = yield* Deferred.make<never>();
    return yield* Effect.raceFirst(
      Effect.provideService(law, Ending, ending),
      Deferred.await(ending),
    );
  });

/** Gives a way to run programs on this computer that first asks for the newer Git, where a program needs it. */
export const fitting = Effect.map(
  Ending,
  (ending) =>
    <E>(read: Worktree.Read<E>): Worktree.Read<E> => {
      /** Asks the Git that this command would find, which is not the one of the test's own `PATH`. */
      const newEnough = Effect.fnUntraced(function* ([program, ...args]: Parameters<
        typeof read
      >[0]) {
        const ask = "command -v git && git version";
        const out = yield* read(
          [program, ...args.slice(0, args.indexOf("-c") + 1), ask],
          SHORT,
        ).pipe(Effect.orElseSucceed(() => new Uint8Array()));
        const [at, found] = new TextDecoder().decode(out).split("\n");
        const [, version, major, minor] = /^git version ((\d+)\.(\d+).*)/.exec(found ?? "") ?? [];
        if (
          Number(major) > NEEDS.major ||
          (Number(major) === NEEDS.major && Number(minor) >= NEEDS.minor)
        )
          return;
        const why = new Unfit(
          `this law works in an agent's worktree on this computer, which needs Git ${NEEDS.major}.${NEEDS.minor} or newer, and found ${version === undefined ? "no Git that answers" : `Git ${version} at ${at}`}. It looks in ${args.find((arg) => arg.startsWith("PATH="))}`,
        );
        yield* Deferred.die(ending, why);
        return yield* Effect.die(why);
      });
      return (args, ...rest) =>
        args.some((arg) => arg.includes("--attr-source="))
          ? Effect.andThen(newEnough(args), read(args, ...rest))
          : read(args, ...rest);
    },
);
