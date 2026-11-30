/**
 * Step 11 of an append, for every provider: the admissions, in the app's order, on the log as it is without the entry.
 *
 * **Details**
 *
 * A provider's layer reads its list once with `hold`, and each append calls `run` between `decide` and its keep, with an `open` that makes a handle over its
 * own draft. `run` hands each admission its own copy of the entry and its own handle, which works only while that `admit` runs and refuses an append to the
 * stream being admitted. The draft and its undo stay the provider's: it keeps the draft only when `run` succeeds. Pure but for the admissions' own code, and
 * it never throws.
 */
import { Context, Data, Effect, Predicate, Result } from "effect";
import { AdmissionRefused } from "../Errors.ts";
import type { Transaction } from "../Ledger.ts";
import type { Admit, AnyAdmission, Incoming } from "../LedgerAdmission.ts";
import * as Checks from "./checks.ts";

/** One admission as a provider holds it: its name, the key of its tag, and its rule. */
export interface Held {
  readonly name: string;
  readonly admit: Admit;
}

/**
 * Reads each admission from the layer's context, in order. A tag given twice dies here, naming its key.
 *
 * @category constructors
 */
export const hold = <const A extends ReadonlyArray<AnyAdmission>>(
  admissions: A,
): Effect.Effect<ReadonlyArray<Held>, never, A[number]["Identifier"]> =>
  Effect.gen(function* () {
    const twice = admissions.map((tag) => tag.key).find((key, at, all) => all.indexOf(key) !== at);

    if (twice !== undefined) {
      return yield* Effect.die(new Error(`the admission ${JSON.stringify(twice)} is given twice`));
    }

    const context = yield* Effect.context<A[number]["Identifier"]>();

    return admissions.map((tag) => ({ name: tag.key, admit: Context.getUnsafe(context, tag).admit }));
  });

/**
 * The entry an admission sees, read back from the checked text: a new copy for each admission, so none can change what is kept or what the next one sees.
 *
 * @category constructors
 */
export const incoming = (checked: Checks.Checked): Incoming => ({
  stream: checked.stream,
  id: checked.id,
  type: checked.type,
  body: Checks.parsed(checked.body),
  metadata: Checks.parsedMetadata(checked.metadata),
});

/**
 * An admission that broke: it threw, answered no `Result`, or appended to the stream it admits. The provider dies with `defect`, which names the admission.
 *
 * @category models
 */
export class Broke extends Data.TaggedClass("Broke")<{ readonly defect: Error }> {}

/** A handle a provider made over its draft, and how it ends that handle. */
export interface Opened {
  readonly tx: Transaction;
  readonly close: () => void;
}

/**
 * What an admission answered, read as a caller from JavaScript may have written it: let in, refused with a reason, or no answer at all. A Promise is let go
 * here, so a rejection of it is heard and does not end the process. Reading the answer may throw, from a getter or a Proxy: that answer is no answer either.
 */
const verdict = (answer: unknown): Result.Result<Result.Result<void, string>, "none"> => {
  const read = Result.try(() => {
    if (Predicate.isPromiseLike(answer)) {
      // oxlint-disable-next-line fabrika/no-promises -- edge: an admission answered a Promise past its types, and this is the only way to hear its rejection.
      answer.then(undefined, () => undefined);

      return Result.fail("none" as const);
    }

    if (!Result.isResult(answer)) {
      return Result.fail("none" as const);
    }

    if (Result.isSuccess(answer)) {
      return Result.succeed(Result.void);
    }

    return Predicate.isString(answer.failure)
      ? Result.succeed(Result.fail(answer.failure))
      : Result.fail("none" as const);
  });

  return Result.isSuccess(read) ? read.success : Result.fail("none");
};

/**
 * The handle one admission gets: the provider's, which works only until its `admit` returned, and which refuses an append to the stream being admitted. It
 * says through `misused` whether the admission tried that, which breaks it whatever it then answered.
 */
const guarded = (opened: Opened, admitted: string) => {
  const state: { open: boolean; misused: boolean } = { open: true, misused: false };

  const guard = (call: string) => {
    if (!state.open) {
      throw new Error(`${call} was called after its admission's admit returned`);
    }
  };

  const tx: Transaction = {
    read: (stream, after, options) => {
      guard("read");

      return opened.tx.read(stream, after, options);
    },
    get: (stream, id) => {
      guard("get");

      return opened.tx.get(stream, id);
    },
    head: (stream) => {
      guard("head");

      return opened.tx.head(stream);
    },
    append: (stream, id, entry) => {
      guard("append");

      if (stream === admitted) {
        state.misused = true;

        throw new Error(`an admission may not append to the stream it admits, ${JSON.stringify(admitted)}`);
      }

      return opened.tx.append(stream, id, entry);
    },
  };

  const close = () => {
    state.open = false;
    opened.close();
  };

  return { tx, close, misused: () => state.misused };
};

/** The defect of an admission that broke, naming it. */
const broke = (name: string, what: string, cause?: unknown): Broke =>
  new Broke({ defect: new Error(`the admission ${JSON.stringify(name)} ${what}`, { cause }) });

/**
 * Step 11: each admission in order, each with a handle `open` makes for it and closes after. The first refusal answers `AdmissionRefused` with the admission's
 * name and reason, and no later admission runs. A throw, a Promise, an Effect, any other answer that is no `Result` of text, or an append to the stream being
 * admitted answers `Broke` naming the admission. The provider keeps its draft only on success.
 *
 * @category constructors
 */
export const run = (
  held: ReadonlyArray<Held>,
  checked: Checks.Checked,
  open: () => Opened,
): Result.Result<void, AdmissionRefused | Broke> => {
  for (const each of held) {
    const handle = guarded(open(), checked.stream);
    const answered = Result.try(() => each.admit(incoming(checked), handle.tx));

    handle.close();

    if (handle.misused()) {
      return Result.fail(broke(each.name, `appended to the stream it admits, ${JSON.stringify(checked.stream)}`));
    }

    if (Result.isFailure(answered)) {
      return Result.fail(
        broke(each.name, "threw: an admission refuses by its answer, and throws nothing", answered.failure),
      );
    }

    const read = verdict(answered.success);

    if (Result.isFailure(read)) {
      return Result.fail(
        broke(each.name, "answered no Result: admit is synchronous and answers Result.void or Result.fail(reason)"),
      );
    }

    if (Result.isFailure(read.success)) {
      return Result.fail(new AdmissionRefused({ admission: each.name, reason: read.success.failure }));
    }
  }

  return Result.void;
};
