import {
  AdmissionRefused,
  BadRow,
  child,
  type EmptyTypes,
  type Entry,
  EntryId,
  EntryName,
  Failure,
  IdReused,
  type RemoteLedger,
  Revision,
} from "@kalfa/ledger";
import {
  Cause,
  type Duration,
  Effect,
  ErrorReporter,
  Exit,
  Option,
  Queue,
  Schema,
  Stream,
} from "effect";
import { Base64Url } from "effect/encoding";

import { LiveNameAdmission } from "../InboxLedger.ts";
import { ProgramUnavailable } from "../JournalLedger.ts";
import { addressed, forReader } from "./addressed.ts";
import { deliverEncoded } from "./delivery.ts";
import { fateOf } from "./facts.ts";
import { inboxOf, processesOf, readFacts, unavailable } from "./ledgerFacts.ts";
import type { CallOptions, Inputs } from "./registry.ts";
import { type Name, NoProcess } from "./schemas.ts";
import { Link } from "./timers.ts";

/** How long a reader goes with no wake before it reads again, and how long a send to a down name waits for its policy's answer. */
interface Settings {
  readonly recheck: Duration.Duration;
  readonly answer: Duration.Duration;
}

/** Whether a value is JSON as it is, by Effect's own `Schema.Json`. */
const isJson = Schema.is(Schema.Json);

const encoder = new TextEncoder();

/** The longest entry name: the part of a sender's name one `child` carries. */
const NAME_LIMIT = 209;

/**
 * The first candidate id of a send: outside a program the caller's id exactly, which must be an entry id; inside one, `send:<base64url of the sender's
 * name>:<key>`, since a key is unique within one process only. A long name is carried in parts, each a `child`, which hashes what does not fit.
 */
const entryIdOf = (options: CallOptions): Effect.Effect<EntryId> => {
  if (!Schema.is(EntryId)(options.id)) {
    return Effect.die(
      new Error(`a send's id must be a Ledger entry id, and ${JSON.stringify(options.id)} is not`),
    );
  }

  const key = EntryId.make(options.id);

  if (options.caller === undefined) {
    return Effect.succeed(key);
  }

  return Effect.succeed(scopedId("send", options.caller.name, key));
};

/** Keep long, arbitrary scope text in unambiguous chunks, using the Ledger's own length bound. */
export const scopedId = (kind: string, scope: string, key: EntryId) => {
  const sender = Base64Url.encode(encoder.encode(scope));
  let id = key;

  for (let end = sender.length; end > 0; end -= NAME_LIMIT) {
    id = child(EntryName.make(sender.slice(Math.max(0, end - NAME_LIMIT), end)), id);
  }

  return child(EntryName.make(kind), id);
};

/** Waits for the stream to grow past `after`, or for `recheck` to pass, whichever comes first. */
const waitOrRecheck = (
  ledger: RemoteLedger["Service"],
  stream: string,
  after: Revision,
  recheck: Duration.Duration,
) => Effect.asVoid(Effect.timeoutOption(ledger.wait(stream, after), recheck));

const isFailure = Schema.is(Failure);

const isRefused = Schema.is(AdmissionRefused);

const isReused = Schema.is(IdReused);

const isBadRow = Schema.is(BadRow);

/**
 * `Process.send` on the Ledger: the message must be JSON. It folds the target's facts: a gone name fails `NoProcess`, a down one waits on its
 * facts stream for its policy's answer, up to `answer`, and a live or owed one gets one append to its inbox. Program's admission folds the
 * same facts inside the append, so an end between the read and the append fails `NoProcess` too, and a `down` answer there waits again.
 * Nothing is appended when it fails. A Ledger failure dies with `ProgramUnavailable`, so a step that sends restarts and sends again.
 */
export const sendOn =
  (ledger: RemoteLedger["Service"], settings: Settings) =>
  (name: Name, message: unknown, options: CallOptions): Effect.Effect<void, NoProcess> =>
    Effect.gen(function* () {
      if (!isJson(message)) {
        return yield* Effect.die(
          new Error(
            `a message sent on the ledger must be JSON: the message to ${name} has a value with no JSON form`,
          ),
        );
      }

      const original = yield* entryIdOf(options);
      let id = original;
      let type = "message";
      const facts = processesOf(name);
      const inbox = inboxOf(name);
      const noProcess = new NoProcess({ process: name });

      /** Waits on a down name's facts stream past `head` for its policy's answer: the fate once it is not down. */
      const answered = (head: Revision) =>
        Effect.gen(function* () {
          let after = head;

          for (;;) {
            yield* unavailable(waitOrRecheck(ledger, facts, after, settings.recheck));

            const read = yield* readFacts(ledger, name);
            const fate = fateOf(read.facts);

            if (fate._tag !== "down") {
              return fate;
            }

            after = read.head;
          }
        });

      /**
       * The name's fate once it is not down, or none when no answer came within `answer`. The bound starts at the first read that finds the
       * name down, so a slow read of a live name never counts against it.
       */
      const settled = Effect.gen(function* () {
        const read = yield* readFacts(ledger, name);
        const fate = fateOf(read.facts);

        if (fate._tag !== "down") {
          return Option.some(fate);
        }

        return yield* Effect.timeoutOption(answered(read.head), settings.answer);
      }).pipe(Effect.orDie);

      for (;;) {
        const fate = yield* settled;

        if (Option.isNone(fate) || fate.value._tag === "gone") {
          return yield* Effect.fail(noProcess);
        }

        const answer = yield* ledger.append(inbox, id, { type, body: message }).pipe(
          Effect.as("kept" as const),
          Effect.catch((error) => {
            if (isRefused(error) && error.admission === LiveNameAdmission.key) {
              return Effect.succeed(
                error.reason === "down" ? ("down" as const) : ("gone" as const),
              );
            }

            if (isReused(error)) return Effect.succeed("occupied" as const);

            return Effect.die(isFailure(error) ? new ProgramUnavailable({ reason: error }) : error);
          }),
        );

        if (answer === "occupied") {
          // Keep the caller's exact id unless it already belongs to a signal
          // or another displaced send. The entry type retains the original key
          // so equal bodies from two such calls cannot be mistaken for a retry.
          const previous = yield* unavailable(
            ledger.read(inbox, Revision.make(0)).pipe(
              Stream.filter((e) => e.id === id),
              Stream.runHead,
            ),
          ).pipe(Effect.orDie);
          const held = Option.getOrUndefined(previous)?.type;
          if (
            held === type ||
            !(
              held?.startsWith("down:") ||
              held?.startsWith("exit:") ||
              held?.startsWith("message:") ||
              (held === "message" && id !== original)
            )
          ) {
            return yield* Effect.die(
              new Error(`the send ${original} to ${inbox} was sent before with another message`),
            );
          }
          id = child(EntryName.make("message"), id);
          type = "message:" + original;
          continue;
        }
        if (answer === "kept") {
          return;
        }

        if (answer === "gone") {
          return yield* Effect.fail(noProcess);
        }
      }
    });
/** The writer's span, from an entry's trace slot as Telemetry's stamp writes it: missing or malformed is no link. */
const linkOf = (entry: Entry): Link | undefined => {
  const trace = entry.metadata["trace"];

  return Schema.is(Link)(trace) && trace.traceId !== "" && trace.spanId !== ""
    ? { traceId: trace.traceId, spanId: trace.spanId }
    : undefined;
};

/**
 * An inbox entry as the encoded delivery a life takes: its body, under its entry id, with its metadata whole and the writer's span. A host that
 * reads the inbox itself, a runner that sleeps, asks for the entry's revision too, which the journal keeps with the message.
 */
export const deliveryOf = (entry: Entry, options?: { readonly inbox: true }) =>
  deliverEncoded(entry.type === "addressed" ? addressed(entry.body).message : entry.body, {
    id: entry.id,
    metadata: entry.metadata,
    link: linkOf(entry),
    ...(options === undefined ? {} : { inbox: entry.revision }),
  });

/**
 * The input of a process on the Ledger: one pull-only stream of the place's own messages in its mailbox, first, and the entries of its inbox
 * stream, in order, each handed in as an encoded delivery under its entry id with its metadata whole. It reads the inbox only when asked: it
 * reads the next entry past its cursor, keeping only those placed after this start's first `started` fact, else waits for the stream to grow,
 * or `recheck` to pass, and reads again. The cursor moves only past foreign entries or when an entry is handed out, so a mailbox message that wins the race loses no
 * entry. An `Unreachable` or `StorageFailed` read or wait is reported as `ProgramUnavailable` and tried again after `recheck`; a `BadRow`
 * never heals, so it fails the input with it. The input ends when the mailbox ends, entries left unread.
 */
export const readerOn =
  (ledger: RemoteLedger["Service"], settings: Settings): Inputs =>
  (name, mailbox, since, resume, id) => {
    const stream = inboxOf(name);
    let cursor = Revision.make(0);
    let initialized = false;
    let found: Entry | undefined;

    /** A failed read or wait: `BadRow` fails the input; any other is reported, and the reader goes on after `recheck`. */
    const failed = (failure: Failure) =>
      isBadRow(failure)
        ? Effect.fail(new ProgramUnavailable({ reason: failure }))
        : Effect.andThen(
            ErrorReporter.report(Cause.fail(new ProgramUnavailable({ reason: failure }))),
            Effect.sleep(settings.recheck),
          );

    /** Reads the next entry past the cursor for this start into `found`, skipping those placed before it. */
    const scan = (first: number | undefined) =>
      Effect.gen(function* () {
        let skipped = cursor;
        const head = yield* ledger.read(stream, cursor).pipe(
          Stream.filter((entry) => {
            if ((first !== undefined && entry.position <= first) || !forReader(entry, id)) {
              skipped = entry.revision;

              return false;
            }

            return true;
          }),
          Stream.runHead,
        );

        cursor = skipped;
        found = Option.getOrUndefined(head);
      });

    /** The next entry to hand out: one found before, else one read now, else one read after a wake or a recheck. */
    const next: Effect.Effect<Entry, ProgramUnavailable> = Effect.gen(function* () {
      const first = Option.getOrUndefined(yield* since);
      if (!initialized && resume !== undefined) {
        cursor = Revision.make(resume());
        initialized = true;
      }

      for (;;) {
        if (found !== undefined) {
          return found;
        }

        const read = yield* Effect.exit(scan(first));

        if (Exit.isFailure(read)) {
          yield* failedOf(read.cause);

          continue;
        }

        if (found !== undefined) {
          return found;
        }

        const woke = yield* Effect.exit(waitOrRecheck(ledger, stream, cursor, settings.recheck));

        if (Exit.isFailure(woke)) {
          yield* failedOf(woke.cause);
        }
      }
    });

    /** What a failed read or wait does, by its `Cause`: a Ledger failure as `failed` says, anything else as it is. */
    const failedOf = (cause: Cause.Cause<Failure | EmptyTypes>) =>
      Option.match(Cause.findErrorOption(cause), {
        onNone: () => Effect.die(Cause.squash(cause)),
        onSome: (error) => (isFailure(error) ? failed(error) : Effect.die(error)),
      });

    const pull = Effect.gen(function* () {
      for (;;) {
        const queued = yield* Queue.poll(mailbox);

        if (Option.isSome(queued)) {
          return [queued.value] as const;
        }

        const winner = yield* Effect.raceFirst(
          Effect.as(Queue.peek(mailbox), "mailbox" as const),
          Effect.as(next, "inbox" as const),
        );
        const entry = found;

        if (winner === "inbox" && entry !== undefined) {
          found = undefined;
          cursor = entry.revision;

          return [deliveryOf(entry, resume === undefined ? undefined : { inbox: true })] as const;
        }
      }
    });

    return Stream.fromPull(Effect.succeed(pull));
  };
