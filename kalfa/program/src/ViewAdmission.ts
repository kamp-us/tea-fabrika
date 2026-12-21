/**
 * The inbox admission: the Ledger admission that checks each append to `inbox/<process name>` against the inputs of the program that name runs.
 *
 * **Details**
 *
 * A process's messages wait on its inbox, and a message its program cannot read would end the process as a defect. So the check sits at the
 * door, inside the Ledger's append: the name's program is the newest `started` fact on `processes/<process name>`, and the entry's body must
 * decode with that program's inputs codec. Timers deliver their own messages, so the inbox refuses both `timeout` bodies and ids starting
 * with `timer:`. With no writer rule, every other stream passes. Nothing here imports the Ledger at run time: an app hands `admissions(programs)` to its Ledger
 * as it hands any other.
 */
import type { LedgerAdmission } from "@kalfa/ledger";
import { Context, Effect, Layer, Option, Result, Schema } from "effect";

import { Addressed, control, decode } from "./internal/addressed.ts";
import { history, liveName, LiveNameAdmission } from "./internal/admission.ts";
import type { Starting } from "./internal/facts.ts";
import { type Parts, runnableOf } from "./internal/parts.ts";
import { INBOX } from "./internal/streams.ts";
import { Timeout } from "./internal/timers.ts";
import type { Any } from "./Program.ts";

/**
 * Checks every entry on `inbox/<process name>` against the inputs of the program that name runs. Other streams pass.
 *
 * @category services
 */
export class InboxAdmission extends Context.Service<
  InboxAdmission,
  LedgerAdmission.LedgerAdmission
>()("@kalfa/program/view/InboxAdmission") {}

/** The application's writer rule for streams outside the inbox.
 * @category services
 */
export class WriterAdmission extends Context.Service<
  WriterAdmission,
  LedgerAdmission.LedgerAdmission
>()("@kalfa/program/view/WriterAdmission") {}

interface Options {
  readonly resolve?: (holder: Starting) => Any | undefined;
  readonly writer: (entry: LedgerAdmission.Incoming, down: boolean) => Result.Result<void, string>;
}

const isTimeout = Schema.is(Timeout);
const readAddress = Schema.decodeUnknownOption(Addressed, { onExcessProperty: "error" });
/** The admission's rule over the programs, by name. */
const admitOver =
  (
    programs: ReadonlyMap<string, Parts>,
    read: ReturnType<typeof history>,
    options?: Options,
  ): LedgerAdmission.Admit =>
  (entry, tx, prefix) => {
    if (!entry.stream.startsWith(INBOX)) {
      return Result.void;
    }

    if (entry.id.startsWith("timer:")) {
      return Result.fail("only a timer can use an id starting with timer:");
    }

    const name = entry.stream.slice(INBOX.length);

    const { program, unreadable, life } = read(name, tx, prefix);
    if (unreadable) return Result.fail(`the facts of ${name} do not read`);
    if (program === undefined) return Result.fail(`no program runs under ${name}`);
    const picked = options?.resolve && life.holder ? options.resolve(life.holder) : undefined;
    const parts =
      options?.resolve && life.holder ? picked && runnableOf(picked).parts : programs.get(program);

    if (parts === undefined || parts.name !== program) {
      return Result.fail(`${program} is not among the view's programs`);
    }

    const addressed =
      entry.type === "addressed" ? Option.getOrUndefined(readAddress(entry.body)) : undefined;
    if (entry.type === "addressed" && (!addressed || addressed.to.name !== name))
      return Result.fail("invalid address");
    const body = addressed ? addressed.message : entry.body;
    const message = decode(parts, body);

    if (Option.isNone(message)) {
      return Result.fail(`the message does not fit ${program}'s inputs`);
    }

    if (addressed && (control(message.value) || control(body)))
      return Result.fail("controls cannot be addressed");
    return isTimeout(message.value)
      ? Result.fail("a timeout comes only from the process's own timers")
      : options
        ? options.writer(entry, control(message.value) || control(body))
        : Result.void;
  };

/** The programs by name. Two different programs of one name die, naming the name; one program listed twice is one. */
const byName = (programs: ReadonlyArray<Any>): Effect.Effect<ReadonlyMap<string, Parts>> =>
  Effect.suspend(() => {
    const named = new Map<string, Parts>();

    for (const program of programs) {
      const { parts } = runnableOf(program);
      const taken = named.get(parts.name);

      if (taken !== undefined && taken !== parts) {
        return Effect.die(new Error(`two different programs are named ${parts.name}`));
      }

      named.set(parts.name, parts);
    }

    return Effect.succeed(named);
  });

interface ViewOnly {
  readonly list: readonly [typeof InboxAdmission];
  readonly layer: Layer.Layer<InboxAdmission>;
}

interface WithWriter {
  readonly list: readonly [typeof WriterAdmission, typeof LiveNameAdmission, typeof InboxAdmission];
  readonly layer: Layer.Layer<WriterAdmission | LiveNameAdmission | InboxAdmission>;
}

/**
 * Check the listed programs' inputs. With a writer rule, check liveness too and ask the app about
 * each entry. For an inbox, ask after decoding so the app can recognize a monitor's down message.
 *
 * @category layers
 */
export function admissions(programs: ReadonlyArray<Any>): ViewOnly;
export function admissions(programs: ReadonlyArray<Any>, options: Options): WithWriter;
export function admissions(programs: ReadonlyArray<Any>, options?: Options): ViewOnly | WithWriter {
  if (!options)
    return {
      list: [InboxAdmission],
      layer: Layer.effect(
        InboxAdmission,
        Effect.map(byName(programs), (named) =>
          InboxAdmission.of({ admit: admitOver(named, history("view")) }),
        ),
      ),
    };
  return {
    list: [WriterAdmission, LiveNameAdmission, InboxAdmission],
    layer: Layer.effectContext(
      Effect.map(byName(options.resolve ? [] : programs), (named) => {
        const read = history("live");
        return Context.make(
          WriterAdmission,
          WriterAdmission.of({
            admit: (entry) =>
              entry.stream.startsWith(INBOX) ? Result.void : options.writer(entry, false),
          }),
        ).pipe(
          Context.add(LiveNameAdmission, liveName(read)),
          Context.add(
            InboxAdmission,
            InboxAdmission.of({ admit: admitOver(named, read, options) }),
          ),
        );
      }),
    ),
  };
}
