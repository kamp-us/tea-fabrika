/**
 * A question about CI's builds as a value, whose answer and error have their own types.
 *
 * **Details**
 *
 * A `Read` is answered from a value of `Slots`, so CI answers it from the facts it folded and a caller answers it from any fold with `answer`. Only its own
 * constructors make one.
 */
import { Option, Result } from "effect";
import type { Build, BuildId } from "./Build.ts";
import { NoSuchBuild } from "./Errors.ts";
import type { Slots } from "./Slots.ts";

/**
 * A question about CI's builds, answered from a fold of its facts. Only its own constructors make one.
 *
 * @category models
 */
export class Read<out A, out E> {
  // The function is a `#` member, so no object made by hand can match a `Read`: only the constructors below make one.
  readonly #answer: (slots: Slots) => Result.Result<A, E>;

  private constructor(answer: (slots: Slots) => Result.Result<A, E>) {
    this.#answer = answer;
  }

  /** The answer from this fold of CI's facts. */
  answer(slots: Slots): Result.Result<A, E> {
    return this.#answer(slots);
  }

  /** Where one build stands: waiting, running, passed or failed. A build that is not on record is `NoSuchBuild`. */
  static build(id: BuildId): Read<Build, NoSuchBuild> {
    return new Read((slots) =>
      Option.match(slots.build(id), {
        onNone: () => Result.fail(new NoSuchBuild({ build: id })),
        onSome: Result.succeed,
      }),
    );
  }
}
