/**
 * `passkey` and `passkey check`, on the person's side. The running `kalfa up` and a command of its own both use this.
 * It asks the project what is true each time, so no lost reply or crash can leave a wrong "finished" behind.
 */
import { Change, type Device, type HumanId, type ProjectId, Signed } from "@kalfa/identity";
import { EntryId, type Ledger, Revision } from "@kalfa/ledger";
import { Program } from "@kalfa/program";
import { Clock, Effect, Result, Schema, Semaphore, Stream } from "effect";
import { SecureRandom } from "effect/crypto";

import type { Operation, Reply } from "./ApprovalWire.ts";
import { check as checking, endings, terminal, visible } from "./ApprovalWords.ts";
import { pageLink } from "./Opener.ts";
import { type ConnectionFailed, failed, storage } from "./ProjectFile.ts";

export interface Prompting {
  readonly ask: (op: Operation) => Effect.Effect<Reply, ConnectionFailed>;
  readonly say: (line: string) => Effect.Effect<void>;
  /** The address in this laptop's saved connection file, which each question goes to. */
  readonly address: Effect.Effect<string, ConnectionFailed>;
  /** Opens the person's browser, and says whether it could. */
  readonly open: (link: string) => Effect.Effect<boolean>;
  readonly project: ProjectId;
  /** This computer's own key of kind human, the only one that may sign the grant. */
  readonly device: Device["Service"];
  /** This computer's own Ledger. It keeps a signed grant until the project answers. */
  readonly ledger: Ledger["Service"];
  /** Whether this computer's browser trusts the page. Nothing where kalfa can't tell, and then the browser decides. */
  readonly trusted: Effect.Effect<boolean> | undefined;
}
interface PasskeyPrompt {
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
export const away = ({ reason }: ConnectionFailed) =>
  reason === "temporary" || reason === "storage";
const unknown = endings(true, 0).unknown.line;

type Of<T extends Reply["_tag"]> = Extract<Reply, { readonly _tag: T }>;

export const passkeyPrompt = (options: Prompting): PasskeyPrompt => {
  const { open, project, device, ledger } = options;
  // Much of a line comes from the project, so each is marked here, where none can be forgotten.
  const say = (line: string) => options.say(visible(line));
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
  /** Only the parsed link of an approval page goes on from here, to the screen or to the browser. */
  const checked = Effect.fnUntraced(function* <T extends { readonly link: string }>(page: T) {
    const link = pageLink(page.link, yield* options.address);
    if (link !== undefined) return { ...page, link };
    yield* say(terminal.badLink);
    return undefined;
  });
  const show = Effect.fnUntraced(function* (link: string) {
    if (opened.has(link)) return false;
    opened.add(link);
    return yield* open(link);
  });
  const distrusted = Effect.map(options.trusted ?? Effect.succeed(true), (trusted) => !trusted);
  let warned = options.trusted !== undefined;
  /** Where kalfa can't look, the person is told so once, before their browser opens the page. */
  const warn = Effect.suspend(() => {
    if (warned) return Effect.void;
    warned = true;
    return say(terminal.cannotTell);
  });

  /** Set while setup lacks something, so a person who leaves is told. */
  let unfinished = false;
  /** The request whose page is open, or whose code the prompt waits for. */
  let adding: Program.DeliveryId | undefined;
  /** Set while the person was told that nobody can tell, so the watch does not say it a second time. */
  let unsure = false;
  /** One step at a time ends the wait for a code. So what a typed code does is said whole, whatever the watch hears. */
  const alone = Semaphore.makeUnsafe(1).withPermit;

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
    if (yield* distrusted) return yield* say(terminal.nextTrust);
    yield* warn;
    yield* say(terminal.nextPasskey);
  });
  const add = Effect.gen(function* () {
    unsure = false;
    const mine = yield* ask({ _tag: "passkeys" });
    if (mine._tag !== "passkeys") return yield* say(terminal.noPage);
    if (!holds(mine) && (yield* resume)) return void (adding = undefined);
    if (mine.may._tag === "no") {
      adding = undefined;
      return yield* cannot({ ...mine, may: mine.may });
    }
    if (yield* distrusted) return yield* say(terminal.trustFirst);
    adding ??= yield* fresh;
    const page = yield* ask({ _tag: "addPasskey", request: adding });
    if (page._tag === "addPage") {
      const good = yield* checked(page);
      if (!good) return void (adding = undefined);
      yield* warn;
      return yield* say(
        (yield* show(good.link)) ? terminal.addOpening(good.link) : terminal.addOpen(good.link),
      );
    }
    adding = undefined;
    if (page._tag === "cannotAdd") yield* cannot(page);
  });
  // The project keeps an open page in memory, so one it no longer knows can't be answered.
  const closed = endings(false, 0).closed.line;
  /** Says how the wait for a code ended. A grant that was sent decides, and not what became of its page. */
  const end = Effect.fnUntraced(function* (now: Reply) {
    if (!(yield* resume)) yield* say(now._tag === "over" ? now.line : closed);
    adding = undefined;
  });
  const code = Effect.fnUntraced(function* (typed: string) {
    const request = adding;
    if (!request) return yield* say(terminal.addFirst);
    unsure = false;
    const plain = typed.toUpperCase().replace(/[^A-Z0-9]/gu, "");
    const reply = yield* ask({
      _tag: "newPasskey",
      request,
      code: plain.slice(0, 3) + "-" + plain.slice(3),
    });
    if (reply._tag === "waiting") return yield* say(terminal.addFirst);
    if (reply._tag === "wrongCode") return yield* say(terminal.wrongCode);
    if (reply._tag !== "registered") return yield* end(reply);
    const { key, passkey } = reply;
    const signed = yield* Signed.make(
      Change.Granted.make({ project, kind: "passkey", key, passkey }),
      device,
    ).pipe(Effect.map(text), Effect.mapError(storage));
    // Saved first: after a stop, the same text is sent again and never a second grant.
    const id = yield* append({ _tag: "signed", text: signed });
    if (!(yield* send(id, signed))) yield* say(closed);
    adding = undefined;
  });
  const watch = Effect.gen(function* () {
    const request = adding;
    while (request && adding === request) {
      const now = yield* Effect.result(ask({ _tag: "lookPasskey", request }));
      if (Result.isSuccess(now) && now.success._tag === "waiting") {
        yield* Effect.sleep("1 second");
        continue;
      }
      return yield* alone(
        // The typed code, or another watch, may have ended the wait by now.
        Effect.suspend(() =>
          adding !== request ? Effect.void : told(Effect.flatMap(Effect.fromResult(now), end)),
        ),
      );
    }
  });

  /** Each failure has a line. A laptop that is refused can't ask any more, so it says no more than that. */
  const told = (running: Effect.Effect<void, ConnectionFailed>) =>
    running.pipe(
      Effect.catchTag("ConnectionFailed", (error) => {
        if (away(error)) {
          const again = unsure;
          unsure = adding !== undefined;
          return again && unsure ? Effect.void : say(unknown);
        }
        if (error.reason === "trust") return say(terminal.tooOld);
        if (error.reason !== "access") return Effect.fail(error);
        adding = undefined;
        return say(terminal.cannotAsk);
      }),
    );

  const check = Effect.gen(function* () {
    if (yield* distrusted) return yield* say(terminal.nextTrust);
    const open = (yield* notes).find(([, note]) => note._tag === "unsure");
    const request = open?.[1]._tag === "unsure" ? open[1].request : yield* fresh;
    const started = yield* Clock.currentTimeMillis;
    const finish = Effect.fnUntraced(function* ({ line, unknown }: Omit<Of<"over">, "_tag">) {
      yield* say(line);
      if (unknown && !open) yield* append({ _tag: "unsure", request });
      if (!unknown && open) yield* settle(open[0]);
    });
    const wait = Effect.gen(function* () {
      for (;;) {
        const page = yield* ask({ _tag: "checkPasskey", request });
        if (page._tag === "over") return yield* finish(page);
        if (page._tag === "noPasskey") return yield* say(terminal.noPasskey);
        if (page._tag !== "checkPage") return yield* say(terminal.noPage);
        const good = yield* checked(page);
        if (!good) return;
        yield* say(checking.asking(good.name));
        const shown = yield* show(good.link);
        yield* say((shown ? terminal.opening : terminal.open)(good.link, good.code));
        for (const at of good.added) yield* say(terminal.uses(at));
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
  return {
    // An older project, or a computer that is out, has no setup step to offer.
    setup: alone(
      Effect.catchTag(setup, "ConnectionFailed", (error) =>
        error.reason === "trust" || error.reason === "access" ? Effect.void : Effect.fail(error),
      ),
    ),
    add: alone(told(add)),
    asking: () => adding !== undefined,
    code: (typed) => alone(told(code(typed))),
    watch,
    check: told(check),
    leave: Effect.suspend(() => (unfinished ? say(terminal.stopping) : Effect.void)),
  };
};
