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
import { Array as Arr, Context, Data, Effect, Predicate, Result } from "effect";

import { AdmissionRefused } from "../Errors.ts";
import type { Transaction } from "../Ledger.ts";
import type { AnyAdmission, Incoming, LedgerAdmission, Prefix } from "../LedgerAdmission.ts";
import * as Checks from "./checks.ts";

/** One admission as a provider keeps it: its name, the key of its tag, and the service its layer gave, whose `admit` is called on it, so a method keeps its `this`. */
export interface Rule {
  readonly name: string;
  readonly service: LedgerAdmission;
}

/**
 * Reads each admission from the layer's context, in order. A tag whose key is no text dies here, showing what it got, and a tag given twice, naming its key.
 *
 * @category constructors
 */
export const hold = <const A extends ReadonlyArray<AnyAdmission>>(
  admissions: A,
): Effect.Effect<ReadonlyArray<Rule>, never, A[number]["Identifier"]> =>
  Effect.gen(function* () {
    // Each key is read once, and every check and every name uses that one read: a tag made past the types may carry a key that is no text, or one that is
    // another value each time it is read, and either would name no admission in a refusal or a defect.
    const keys: ReadonlyArray<unknown> = admissions.map((tag) => tag.key);
    const odd = keys.findIndex((key) => !Predicate.isString(key));

    if (odd !== -1) {
      return yield* Effect.die(
        new Error(`an admission's key must be text: got ${Checks.shown(keys[odd])}`),
      );
    }

    const names = keys.filter(Predicate.isString);
    const twice = names.find((key, at, all) => all.indexOf(key) !== at);

    if (twice !== undefined) {
      return yield* Effect.die(new Error(`the admission ${JSON.stringify(twice)} is given twice`));
    }

    const context = yield* Effect.context<A[number]["Identifier"]>();

    return Arr.zip(admissions, names).map(([tag, name]) => ({
      name,
      service: Context.getUnsafe(context, tag),
    }));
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

/** A handle a provider made over its draft, how it ends that handle, and whether its own ledger was called while the handle was open. */
export interface Opened {
  readonly tx: Transaction;
  readonly prefix: Prefix;
  readonly close: () => void;
  readonly called: () => boolean;
}

/** What an admission's answer says: let the entry in, refuse it, or no answer at all. */
type Verdict = "in" | AdmissionRefused | "none";

/**
 * What the admission `name` answered, read as a caller from JavaScript may have written it. Each part is read once, and the refusal is made from that one read,
 * inside the same guard: a getter or a Proxy that throws, or that answers text once and something else after, is no answer. A Promise is let go here, so a
 * rejection of it is heard and does not end the process.
 */
const verdict = (name: string, answer: unknown): Verdict => {
  const read = Result.try((): Verdict => {
    if (Predicate.isPromiseLike(answer)) {
      answer.then(undefined, () => undefined);

      return "none";
    }

    if (!Result.isResult(answer)) {
      return "none";
    }

    if (Result.isSuccess(answer)) {
      return "in";
    }

    const reason = answer.failure;

    return Predicate.isString(reason) ? new AdmissionRefused({ admission: name, reason }) : "none";
  });

  return Result.isSuccess(read) ? read.success : "none";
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

        throw new Error(
          `an admission may not append to the stream it admits, ${JSON.stringify(admitted)}`,
        );
      }

      return opened.tx.append(stream, id, entry);
    },
  };

  const close = () => {
    state.open = false;
    opened.close();
  };

  const prefix: Prefix = (stream) => {
    guard("prefix");
    return opened.prefix(stream);
  };

  return { tx, prefix, close, misused: () => state.misused, called: opened.called };
};

/** The defect of an admission that broke, naming it. */
const broke = (name: string, what: string, cause?: unknown): Broke =>
  new Broke({ defect: new Error(`the admission ${JSON.stringify(name)} ${what}`, { cause }) });

/**
 * Step 11: each admission in order, each with a handle `open` makes for it and closes after. The first refusal answers `AdmissionRefused` with the admission's
 * name and reason, and no later admission runs. A throw, a Promise, an Effect, any other answer that is no `Result` of text, an append to the stream being
 * admitted, or a call of the provider's own ledger while its handle was open answers `Broke` naming the admission. The provider keeps its draft only on success.
 *
 * @category constructors
 */
export const run = (
  rules: ReadonlyArray<Rule>,
  checked: Checks.Checked,
  open: () => Opened,
): Result.Result<void, AdmissionRefused | Broke> => {
  for (const each of rules) {
    const handle = guarded(open(), checked.stream);
    const answered = Result.try(() =>
      each.service.admit(incoming(checked), handle.tx, handle.prefix),
    );

    handle.close();

    if (handle.called()) {
      return Result.fail(
        broke(each.name, "called the ledger it runs in: an admission uses the handle it is given"),
      );
    }

    if (handle.misused()) {
      return Result.fail(
        broke(each.name, `appended to the stream it admits, ${JSON.stringify(checked.stream)}`),
      );
    }

    if (Result.isFailure(answered)) {
      return Result.fail(
        broke(
          each.name,
          "threw: an admission refuses by its answer, and throws nothing",
          answered.failure,
        ),
      );
    }

    const read = verdict(each.name, answered.success);

    if (read === "none") {
      return Result.fail(
        broke(
          each.name,
          "answered no Result: admit is synchronous and answers Result.void or Result.fail(reason)",
        ),
      );
    }

    if (read !== "in") {
      return Result.fail(read);
    }
  }

  return Result.void;
};
