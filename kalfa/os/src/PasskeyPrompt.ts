/**
 * `passkey` and `passkey check`, on the person's side. The running `kalfa up` and a command of its own both use this.
 * It asks the project what is true each time, so no lost reply or crash can leave a wrong "finished" behind.
 */
import { Change, type Device, type HumanId, type ProjectId, Signed } from "@kalfa/identity";
import { EntryId, type Ledger, Revision } from "@kalfa/ledger";
import { Program } from "@kalfa/program";
import { Clock, Effect, Schema, Stream } from "effect";
import { SecureRandom } from "effect/crypto";

import type { Operation, Reply } from "./ApprovalWire.ts";
import { check as checking, endings, terminal } from "./ApprovalWords.ts";
import { type ConnectionFailed, failed, storage } from "./ProjectFile.ts";

export interface Prompting {
  readonly ask: (op: Operation) => Effect.Effect<Reply, ConnectionFailed>;
  readonly say: (line: string) => Effect.Effect<void>;
  /** Opens the person's browser, and says whether it could. */
  readonly open: (link: string) => Effect.Effect<boolean>;
  readonly project: ProjectId;
  /** This computer's own key of kind human, the only one that may sign the grant. */
  readonly device: Device["Service"];
  /** This computer's own Ledger. It keeps a signed grant until the project answers. */
  readonly ledger: Ledger["Service"];
  /** Whether this computer's browser trusts the page, where that can be told. */
  readonly trusted?: Effect.Effect<boolean>;
}
export interface PasskeyPrompt {
  /** Says what setup still needs, or that it is finished. Silent where there is no page. */
  readonly setup: Effect.Effect<void, ConnectionFailed>;
  readonly add: Effect.Effect<void, ConnectionFailed>;
  /** True while the prompt waits for the page's code. */
  readonly asking: () => boolean;
  readonly code: (typed: string) => Effect.Effect<void, ConnectionFailed>;
  /** Waits while a page to add a passkey is open. If it ends without one, it says how. */
  readonly watch: Effect.Effect<void, ConnectionFailed>;
  readonly check: Effect.Effect<void, ConnectionFailed>;
  /** What to say to a person who stops before setup is finished. */
  readonly leave: Effect.Effect<void>;
}

const stream = "os/passkey";
/** What this computer must still ask about: a grant it signed, or a check whose end nobody could tell. */
const Note = Schema.TaggedUnion({
  signed: { text: Schema.String },
  unsure: { request: Program.DeliveryId },
});
type Note = typeof Note.Type;
const Row = Schema.Union([
  ...Object.values(Note.cases),
  Schema.TaggedStruct("settled", { of: EntryId }),
]);
const read = Schema.decodeUnknownEffect(Row);
const text = Schema.encodeSync(Signed.Json);

/** The connection dropped, or a Ledger did not answer. Nobody can tell yet what the project saved. */
const away = ({ reason }: ConnectionFailed) => reason === "temporary" || reason === "storage";
const unknown = endings(true, 0).unknown.line;

type Of<T extends Reply["_tag"]> = Extract<Reply, { readonly _tag: T }>;

export const passkeyPrompt = (options: Prompting): PasskeyPrompt => {
  const { say, open, project, device, ledger } = options;
  /** A lost reply is asked for again: every question gives the same answer twice. */
  const ask = Effect.fnUntraced(function* (op: Operation) {
    for (let tries = 0; ; tries++) {
      const answer = yield* Effect.result(options.ask(op));
      if (answer._tag === "Success" && answer.success._tag !== "busy") return answer.success;
      const error = answer._tag === "Success" ? failed("temporary")() : answer.failure;
      if (!away(error) || tries === 30) return yield* error;
      yield* Effect.sleep("1 second");
    }
  });
  const fresh = Effect.sync(() => Program.DeliveryId.make(SecureRandom.uuidV4Unsafe()));
  const append = (body: typeof Row.Type) =>
    Effect.sync(() => EntryId.make(SecureRandom.uuidV4Unsafe())).pipe(
      Effect.tap((id) => ledger.append(stream, id, { type: body._tag, body })),
      Effect.mapError(storage),
    );
  const notes = Effect.gen(function* () {
    const rows = yield* Stream.runCollect(ledger.read(stream, Revision.make(0)));
    const open = new Map<EntryId, Note>();
    for (const row of rows) {
      const body = yield* read(row.body);
      if (body._tag === "settled") open.delete(body.of);
      else open.set(row.id, body);
    }
    return Array.from(open);
  }).pipe(Effect.mapError(storage));
  const settle = (of: EntryId) => append({ _tag: "settled", of });

  /** The link is opened by itself once. After that it is only printed. */
  const opened = new Set<string>();
  const show = Effect.fnUntraced(function* (link: string) {
    if (opened.has(link)) return false;
    opened.add(link);
    return yield* open(link);
  });
  const distrusted = Effect.map(options.trusted ?? Effect.succeed(true), (trusted) => !trusted);

  /** Set while setup lacks something, so a person who leaves is told. */
  let unfinished = false;
  /** The request whose page is open, or whose code the prompt waits for. */
  let adding: Program.DeliveryId | undefined;

  const complete = Effect.gen(function* () {
    unfinished = yield* distrusted;
    yield* say(unfinished ? terminal.nextTrust : terminal.finished);
  });
  const added = Effect.fnUntraced(function* (human: HumanId, at: number) {
    yield* say(terminal.added(human, at));
    yield* say(terminal.keep);
    yield* complete;
  });
  const cannot = ({ name, may, keys }: Pick<Of<"cannotAdd">, "name" | "may" | "keys">) => {
    if (may.reason === "notMember") return say(terminal.notMember);
    const now = keys.filter((key) => key.in);
    return now.length
      ? Effect.forEach(now, ({ added }) => say(terminal.already(name, added)), { discard: true })
      : say(terminal.removed);
  };
  /** Sends a signed grant until the project answers. True once the person knows how it ended. */
  const send = Effect.fnUntraced(function* (id: EntryId, signed: string) {
    const reply = yield* ask({ _tag: "grantPasskey", signed });
    yield* settle(id);
    if (reply._tag === "granted") yield* added(reply.human, reply.added);
    else if (reply._tag === "cannotAdd") yield* cannot(reply);
    else return false;
    return true;
  });
  /** A grant that was signed before a stop. The project may hold it already. */
  const resume = Effect.gen(function* () {
    for (const [id, note] of yield* notes)
      if (note._tag === "signed" && (yield* send(id, note.text))) return true;
    return false;
  });

  /** Whether the project holds this person's passkey. Then a grant that is still kept here has nothing left to do. */
  const holds = ({ keys }: Of<"passkeys">) => keys.some((key) => key.in);

  const setup = Effect.gen(function* () {
    const mine = yield* ask({ _tag: "passkeys" });
    if (mine._tag !== "passkeys") return;
    if (holds(mine)) return yield* complete;
    if (yield* resume) return;
    // Nothing here can finish setup, so nothing is asked for at every start.
    if (mine.may._tag === "no") return yield* cannot({ ...mine, may: mine.may });
    unfinished = true;
    yield* say((yield* distrusted) ? terminal.nextTrust : terminal.nextPasskey);
  });
  const add = Effect.gen(function* () {
    const mine = yield* ask({ _tag: "passkeys" });
    if (mine._tag !== "passkeys") return yield* say(terminal.noPage);
    if (!holds(mine) && (yield* resume)) return;
    if (mine.may._tag === "no") return yield* cannot({ ...mine, may: mine.may });
    if (yield* distrusted) return yield* say(terminal.trustFirst);
    adding ??= yield* fresh;
    const page = yield* ask({ _tag: "addPasskey", request: adding });
    if (page._tag === "addPage")
      return yield* say(
        (yield* show(page.link)) ? terminal.addOpening(page.link) : terminal.addOpen(page.link),
      );
    adding = undefined;
    if (page._tag === "cannotAdd") yield* cannot(page);
  });
  /** Ends the wait for a code, once. The watch and a typed code may both see the same end. */
  const end = (request: Program.DeliveryId, line: string) =>
    Effect.suspend(() => {
      if (adding !== request) return Effect.void;
      adding = undefined;
      return say(line);
    });
  // The project keeps an open page in memory, so one it no longer knows can't be answered.
  const closed = endings(false, 0).closed.line;
  const code = Effect.fnUntraced(function* (typed: string) {
    const request = adding;
    if (!request) return yield* say(terminal.addFirst);
    const plain = typed.toUpperCase().replace(/[^A-Z0-9]/gu, "");
    const reply = yield* ask({
      _tag: "newPasskey",
      request,
      code: plain.slice(0, 3) + "-" + plain.slice(3),
    });
    if (reply._tag === "waiting") return yield* say(terminal.addFirst);
    if (reply._tag === "wrongCode") return yield* say(terminal.wrongCode);
    if (reply._tag === "over") return yield* end(request, reply.line);
    if (reply._tag !== "registered") return yield* end(request, closed);
    const { key, passkey } = reply;
    const signed = yield* Signed.make(
      Change.Granted.make({ project, kind: "passkey", key, passkey }),
      device,
    ).pipe(Effect.map(text), Effect.mapError(storage));
    // Saved first: after a stop, the same text is sent again and never a second grant.
    const id = yield* append({ _tag: "signed", text: signed });
    if (yield* send(id, signed)) adding = undefined;
    else yield* end(request, closed);
  });
  const watch = Effect.gen(function* () {
    const request = adding;
    while (request && adding === request) {
      const now = yield* ask({ _tag: "lookPasskey", request });
      if (now._tag === "over") return yield* end(request, now.line);
      if (now._tag !== "waiting") return yield* end(request, closed);
      yield* Effect.sleep("1 second");
    }
  });

  const check = Effect.gen(function* () {
    const unsure = (yield* notes).find(([, note]) => note._tag === "unsure");
    const request = unsure?.[1]._tag === "unsure" ? unsure[1].request : yield* fresh;
    const started = yield* Clock.currentTimeMillis;
    const finish = Effect.fnUntraced(function* ({ line, unknown }: Omit<Of<"over">, "_tag">) {
      yield* say(line);
      if (unknown && !unsure) yield* append({ _tag: "unsure", request });
      if (!unknown && unsure) yield* settle(unsure[0]);
    });
    const wait = Effect.gen(function* () {
      for (;;) {
        const page = yield* ask({ _tag: "checkPasskey", request });
        if (page._tag === "over") return yield* finish(page);
        if (page._tag === "noPasskey") return yield* say(terminal.noPasskey);
        if (page._tag !== "checkPage") return yield* say(terminal.noPage);
        yield* say(checking.asking(page.name));
        const shown = yield* show(page.link);
        yield* say((shown ? terminal.opening : terminal.open)(page.link, page.code));
        for (const at of page.added) yield* say(terminal.uses(at));
        let now: Reply;
        do {
          yield* Effect.sleep("1 second");
          now = yield* ask({ _tag: "lookPasskey", request });
        } while (now._tag === "waiting");
        if (now._tag === "over") return yield* finish(now);
        // The project restarted and forgot the page. Ask again, unless nobody could still be there to answer.
        if ((yield* Clock.currentTimeMillis) >= page.until)
          return yield* finish({
            line: endings(true, page.until - started).expired.line,
          });
      }
    });
    yield* wait.pipe(Effect.catchIf(away, () => finish({ line: unknown, unknown: true })));
  });
  const told = (running: Effect.Effect<void, ConnectionFailed>, gone: string) =>
    running.pipe(
      Effect.catchTag("ConnectionFailed", (error) => {
        if (away(error)) return say(unknown);
        if (error.reason === "trust") return say(terminal.tooOld);
        return error.reason === "access" ? say(gone) : Effect.fail(error);
      }),
    );
  const out = terminal.notMember;
  return {
    // An older project, or a computer that is out, has no setup step to offer.
    setup: Effect.catchTag(setup, "ConnectionFailed", (error) =>
      error.reason === "trust" || error.reason === "access" ? Effect.void : Effect.fail(error),
    ),
    add: told(add, out),
    asking: () => adding !== undefined,
    code: (typed) => told(code(typed), out),
    watch: told(watch, out),
    check: told(check, checking.notMember.line),
    leave: Effect.suspend(() => (unfinished ? say(terminal.stopping) : Effect.void)),
  };
};
