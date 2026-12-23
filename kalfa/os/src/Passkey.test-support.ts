// A project with the rules its installed Ledger has, two people's laptops on real connections, and a browser made of
// the page's own calls. A law can lose any reply, and can act between any two Ledger calls.
import { expect } from "@effect/vitest";
import { Change, type HumanId, type Presence, Signed } from "@kalfa/identity";
import { type Entry, type Ledger, Revision } from "@kalfa/ledger";
import {
  Arbitrary,
  Clock,
  Deferred,
  type Duration,
  Effect,
  Exit,
  Fiber,
  Queue,
  Schema,
  type Scope,
  Stream,
} from "effect";
import { TestClock } from "effect/testing";

import {
  challengeOf,
  grace,
  passkey,
  type Passkey,
  policies,
  wait,
} from "./Approval.test-support.ts";
import type { Pages } from "./Approval.ts";
import { Reply, type Operation } from "./ApprovalWire.ts";
import { connect } from "./Connection.ts";
import { projectHost, type ProjectHost } from "./Gateway.ts";
import { membership } from "./MiniMember.ts";
import { delivery } from "./node.test-support.ts";
import { type PageOptions, withPage } from "./Passkey.ts";
import { passkeyPrompt } from "./PasskeyPrompt.ts";
import type { Personal } from "./Preparation.ts";
import { laptop } from "./Project.test-support.ts";
import { type ConnectionFailed, failed } from "./ProjectFile.ts";
import { wire } from "./Routing.test-support.ts";
import { id } from "./Send.test-support.ts";
import { type Fixture, interrupted, plainLedger } from "./SignedChange.test-support.ts";
import { draws, fixture } from "./Tree.test-support.ts";

/** What becomes of one question: lost on its way there or back, or this computer stops at that moment. */
export type Fault =
  | "lose the question"
  | "lose the reply"
  | "stop at the question"
  | "stop at the reply";
const Kept = Schema.Struct({ signed: Schema.Struct({ body: Schema.String }) });
type Draw = Parameters<typeof fixture>[0];

interface Opening {
  readonly raw: Ledger["Service"];
  readonly register: ProjectHost["register"];
  /** The host with no page, and the host with one. */
  readonly base?: ProjectHost;
  readonly page: (options: PageOptions) => ReturnType<typeof withPage>;
}
const plain = Effect.fnUntraced(function* (
  f: Fixture,
): Effect.fn.Return<Opening, unknown, Scope.Scope> {
  const raw = yield* plainLedger(f);
  const base = yield* projectHost(raw, { project: f.project, place: f.computer }, id(), []);
  return { raw, register: base.register, base, page: (options) => withPage(base, options) };
});

export const house = Effect.fnUntraced(function* (
  draw: Draw,
  options: {
    readonly policy?: Presence.Policy;
    readonly page?: false;
    readonly mayAdd?: PageOptions["mayAdd"];
    readonly name?: string;
    readonly wait?: Duration.Duration;
    /** The people of a project that a law made already. */
    readonly fixture?: Fixture;
    /** Opens the project another way than in memory. */
    readonly open?: (f: Fixture) => ReturnType<typeof plain>;
  } = {},
) {
  const f = options.fixture ?? (yield* fixture(draw));
  const clock = yield* Clock.Clock;
  const { raw, register: join, base, page } = yield* options.open?.(f) ?? plain(f);
  // A law may act just before any call of the project's Ledger.
  const { calls, ledger } = interrupted(raw);
  const members = yield* membership(raw);
  const submit = (change: Change.Change, signer = f.device) =>
    Signed.make(change, signer).pipe(Effect.flatMap((signed) => members.submit(signed)));
  const policy = options.policy ?? policies[0]!;
  const start: Effect.Effect<
    { readonly host: ProjectHost; pages: Pages | undefined },
    never,
    Scope.Scope
  > =
    options.page === false && base
      ? Effect.succeed({ host: base, pages: undefined })
      : page({
          policy,
          name: options.name ?? "tracker",
          ledger,
          wait: options.wait ?? wait,
          grace,
          ...(options.mayAdd ? { mayAdd: options.mayAdd } : {}),
        });
  const project = { now: yield* start };
  const computer = Effect.fnUntraced(function* (human: HumanId, device: typeof f.device) {
    const own = yield* laptop(human);
    const prepared = yield* own.home.prepare(f.project, human, device);
    yield* join(prepared);
    return { human, device, ledger: own.ledger, home: own.home as Personal, prepared };
  });
  type Computer = Effect.Success<ReturnType<typeof computer>>;
  const mine = yield* computer(f.member, f.other);
  const theirs = yield* computer(f.owner, f.device);
  const open = Effect.fnUntraced(function* (from: Computer) {
    const socket = yield* wire(project.now.host);
    return yield* connect(socket, from.prepared, yield* from.home.signer(from.prepared));
  });
  const replies: Reply[] = [];
  /** One question on a connection of its own, as `MiniPasskey.ts` asks it. */
  const reach = (
    from: Computer,
    op: Operation,
    sends: (reply: unknown) => unknown = (reply) => reply,
  ): Effect.Effect<Reply, ConnectionFailed> =>
    open(from).pipe(
      // A question takes a real moment, as on a network, so a law that hurries its clock always fails.
      Effect.tap(() => Effect.promise(() => new Promise((resume) => setImmediate(resume)))),
      Effect.flatMap((link) => link.exchange(op)),
      Effect.flatMap((outcome) =>
        outcome._tag === "failed"
          ? Effect.fail(failed(outcome.reason === "unavailable" ? "storage" : "access")())
          : Schema.decodeUnknownEffect(Reply)(sends(outcome)).pipe(
              Effect.mapError(failed("trust")),
            ),
      ),
      Effect.tap((reply) => Effect.sync(() => replies.push(reply))),
      Effect.scoped,
      Effect.catchIf(
        (error) => error._tag !== "ConnectionFailed",
        (error) => Effect.die(error),
      ),
    );
  const ask = (from: Computer, op: Operation) => Effect.orDie(reach(from, op));
  /** One run of the prompt on a laptop. `fault` sees each question's number and says what becomes of it. */
  const session = (
    from: Computer,
    how: {
      /** Yes, unless a law says more. Nothing where kalfa can't tell. */
      readonly trusted?: Effect.Effect<boolean> | undefined;
      readonly fault?: (n: number) => Fault | undefined;
      /** Runs with each line, as it is said. */
      readonly heard?: (line: string) => Effect.Effect<unknown>;
      readonly opener?: (link: string) => Effect.Effect<boolean>;
      /** What this project's program sends in place of a reply. */
      readonly sends?: (reply: unknown) => unknown;
      /** Runs between an answer of the project and the moment the prompt hears it. */
      readonly slow?: (op: Operation) => Effect.Effect<unknown>;
      /** The address in this laptop's saved connection file. */
      readonly address?: string;
    } = {},
  ) => {
    const said: string[] = [];
    const opened: string[] = [];
    const asked: Operation[] = [];
    const prompt = passkeyPrompt({
      ask: (op) =>
        // The connection has limits of its own, on the law's clock.
        Effect.suspend((): Effect.Effect<Reply, ConnectionFailed> => {
          asked.push(op);
          const fault = how.fault?.(asked.length - 1);
          const lost = fault?.startsWith("stop")
            ? Effect.die(new Error("stopped"))
            : Effect.fail(failed("temporary")());
          if (fault?.endsWith("question")) return lost;
          const reply = Effect.tap(reach(from, op, how.sends), () => how.slow?.(op) ?? Effect.void);
          return fault ? Effect.andThen(reply, lost) : reply;
        }).pipe(Effect.provideService(Clock.Clock, clock)),
      say: (line) =>
        Effect.suspend(() => {
          said.push(line);
          return Effect.asVoid(how.heard?.(line) ?? Effect.void);
        }),
      open: (link) =>
        Effect.suspend(() => {
          opened.push(link);
          return how.opener?.(link) ?? Effect.succeed(true);
        }),
      project: f.project,
      address: Effect.succeed(how.address ?? policy.origin.replace("https:", "wss:") + "/"),
      device: from.device,
      ledger: from.ledger,
      trusted: "trusted" in how ? how.trusted : Effect.succeed(true),
    });
    return { prompt, said, opened, asked };
  };
  const claim = Effect.fnUntraced(function* (link: string) {
    const { pages } = project.now;
    if (!pages) return expect.fail("no page");
    const shown = yield* pages.claim(link.split("#")[1] ?? "");
    if (shown._tag !== "view") return expect.fail("no view: " + shown._tag);
    return { ...shown, pages };
  });
  /** The page's side of adding a passkey, up to the code a person reads there. */
  const register = Effect.fnUntraced(function* (link: string, key: Passkey = passkey()) {
    const { view, tab, pages } = yield* claim(link);
    if (view.kind !== "add") return expect.fail("not the page that adds");
    const end = yield* pages.answer(tab, key.register(view.challenge, policy));
    if (end._tag !== "done") return expect.fail("not registered: " + end._tag);
    return { key, code: end.told.page.code ?? "", view, tab };
  });
  const isPasskey = ({ body }: Entry) =>
    String(Schema.is(Kept)(body) && body.signed.body).includes('"kind":"passkey"');
  const saved = Effect.map(
    Stream.runCollect(raw.read("identity/membership", Revision.make(0))),
    (rows) => rows.filter(isPasskey),
  ).pipe(Effect.orDie);
  return {
    f,
    raw,
    calls,
    submit,
    policy,
    project,
    restart: Effect.map(start, (next) => {
      project.now = next;
    }),
    computer,
    mine,
    theirs,
    open,
    ask,
    reach,
    replies,
    session,
    claim,
    register,
    saved,
    isPasskey,
    checks: Stream.runCollect(raw.read("os/passkey-checks", Revision.make(0))),
  };
});
export type House = Effect.Success<ReturnType<typeof house>>;

/**
 * Runs a prompt's step, and `browser` for each link as it opens. Time moves only while the prompt itself sleeps, and
 * only as far as it sleeps: a question on its way is real work, and it must never meet a clock that jumped.
 */
export const drive = Effect.fnUntraced(function* <A, E>(
  running: Effect.Effect<A, E>,
  opened: readonly string[] = [],
  browser: (link: string) => Effect.Effect<unknown> = () => Effect.void,
  seconds = 900,
) {
  const clock = yield* Clock.Clock;
  const asleep = yield* Queue.unbounded<Duration.Duration>();
  const sleep = Effect.fnUntraced(function* (duration: Duration.Duration) {
    // The clock knows of the sleep before the law hears of it.
    const sleeping = yield* Effect.forkChild(clock.sleep(duration), { startImmediately: true });
    yield* Queue.offer(asleep, duration);
    yield* Fiber.join(sleeping);
  });
  const own: Clock.Clock = Object.create(clock, { sleep: { value: sleep } });
  const fiber = yield* Effect.forkChild(Effect.provideService(running, Clock.Clock, own));
  let seen = opened.length;
  const start = yield* Clock.currentTimeMillis;
  for (;;) {
    const next = yield* Effect.raceFirst(
      Effect.as(Fiber.await(fiber), undefined),
      Queue.take(asleep),
    );
    if (next === undefined) return yield* Fiber.join(fiber);
    for (; seen < opened.length; seen++) yield* browser(opened[seen]!);
    if ((yield* Clock.currentTimeMillis) - start > seconds * 1000)
      return expect.fail("the prompt never came back");
    yield* TestClock.adjust(next);
  }
});

const int = (maximum: number) =>
  Arbitrary.schema(Schema.Int.check(Schema.isBetween({ minimum: 0, maximum })));
export const encode = Schema.encodeSync(Signed.Json);
export const request = delivery("r1");
export const granted = (
  h: House,
  key: Pick<Passkey, "granted">,
  signer = h.mine.device,
  project = h.f.project,
) => Signed.make(key.granted(project), signer).pipe(Effect.map(encode));
/** A page opened on this laptop, answered by a browser, with its code. */
export const proposed = Effect.fnUntraced(function* (h: House, from = h.mine, local = request) {
  const page = yield* h.ask(from, { _tag: "addPasskey", request: local });
  if (page._tag !== "addPage") return expect.fail("no page: " + page._tag);
  return { page, ...(yield* h.register(page.link)) };
});
export const count = (h: House, n: number, why?: string) =>
  Effect.map(h.saved, (rows) => expect(rows, why).toHaveLength(n));

/** When a computer is removed, and by which key. */
export const removals = {
  draw: Arbitrary.all(draws),
  // Before the page, while it is open, before the code, and before each Ledger call that saves the grant.
  at: Arbitrary.schema(Schema.Literals(["page", "register", "code", "save", "save", "save"])),
  call: int(14),
  other: int(14),
  how: Arbitrary.schema(Schema.Literals(["computer", "device"])),
};
type Removal = {
  readonly at: "page" | "register" | "code" | "save";
  readonly call: number;
  readonly other: number;
  readonly how: "computer" | "device";
};
/** Whenever a removal comes, a grant is taken only from a current computer's own key. */
export const ownKey = Effect.fnUntraced(function* (h: House, { at, call, other, how }: Removal) {
  const { mine, f } = h;
  const own = yield* f.key("second");
  yield* h.submit(
    Change.Granted.make({ project: f.project, kind: "human", key: own.key }),
    f.other,
  );
  const second = yield* h.computer(f.member, own);
  const key = how === "computer" ? mine.prepared.key : mine.device.key;
  const remove = h
    .submit(Change.Revoked.make({ project: f.project, key }), own)
    .pipe(Effect.orDie, Effect.asVoid);
  const noise = h
    .submit(
      Change.Granted.make({
        project: f.project,
        kind: "command",
        key: (yield* f.key("noise")).key,
      }),
      own,
    )
    .pipe(Effect.orDie, Effect.asVoid);
  if (at === "page") yield* remove;
  const page = yield* h.ask(mine, { _tag: "addPasskey", request }).pipe(Effect.exit);
  if (at === "page") {
    expect(Exit.isSuccess(page) && page.value._tag === "addPage").toBe(false);
    return yield* count(h, 0);
  }
  const { code, key: fresh } = yield* proposed(h);
  const link = yield* h.open(mine);
  if (at === "register") yield* remove;
  yield* link.exchange({ _tag: "newPasskey", request, code });
  if (at === "code") yield* remove;
  // The same person's other computer may not send this one's grant, nor this one the other's.
  for (const [from, signer] of [
    [mine, own],
    [second, mine.device],
    // The page was opened from the first computer, so only that one may finish.
    [second, own],
  ] as const) {
    yield* h
      .ask(from, { _tag: "grantPasskey", signed: yield* granted(h, fresh, signer) })
      .pipe(Effect.exit);
    yield* count(h, 0, "another computer's key");
  }
  const signed = yield* granted(h, fresh);
  let removed = at !== "save";
  if (at === "save") {
    const from = h.calls.count;
    let moved = false;
    h.calls.before = (n) =>
      Effect.suspend(() => {
        if (!moved && n - from >= other) {
          moved = true;
          // Somebody else's change moves the head, so the save has to read and decide again.
          return noise;
        }
        if (removed || n - from < call) return Effect.void;
        removed = true;
        return remove;
      });
  }
  yield* link.exchange({ _tag: "grantPasskey", signed }).pipe(Effect.exit);
  h.calls.before = () => Effect.void;
  const types = (yield* Stream.runCollect(h.raw.read("identity/membership", Revision.make(0)))).map(
    (row) => (h.isPasskey(row) ? "passkey" : row.type),
  );
  // Saved only if it came first.
  const first = types.indexOf("passkey");
  if (!removed) expect(first).toBeGreaterThan(0);
  if (first >= 0 && removed) expect(first).toBeLessThan(types.indexOf("revoked"));
  expect(types.filter((type) => type === "passkey").length).toBeLessThanOrEqual(1);
});

export const cannotAsk = "can't tell if it was saved · this computer is no longer in the project";
/** When a computer leaves while its check is open, and by which key. */
export const leavings = {
  draw: Arbitrary.all(draws),
  // While the link is unopened, while the page is open, before each Ledger call of the answer, and after the row.
  at: Arbitrary.schema(Schema.Literals(["link", "page", "save", "save", "save", "after"])),
  call: int(3),
  // By a change of its own, or by `remove` from the person's other laptop.
  how: Arbitrary.schema(Schema.Literals(["computer", "device", "remove", "remove"])),
};
type Leaving = {
  readonly at: "link" | "page" | "save" | "after";
  readonly call: number;
  readonly how: "computer" | "device" | "remove";
};
/** Whenever its computer leaves, a check is saved only before that, however good the person's passkey is. */
export const stillIn = Effect.fnUntraced(function* (h: House, { at, call, how }: Leaving) {
  const { mine, f } = h;
  const own = yield* f.key("second");
  yield* h.submit(
    Change.Granted.make({ project: f.project, kind: "human", key: own.key }),
    f.other,
  );
  const key = passkey();
  yield* h.submit(key.granted(f.project), own);
  // The rows that were there when the computer left. None may come after.
  let before: number | undefined;
  const revoked = (key: Parameters<typeof Change.Revoked.make>[0]["key"]) =>
    Change.Revoked.make({ project: f.project, key });
  const second = yield* h.open(yield* h.computer(f.member, own));
  const remove = Effect.gen(function* () {
    const listed = yield* second.exchange({ _tag: "computers" });
    const row =
      listed._tag === "computers" &&
      listed.computers.find(({ human, here }) => human === f.member && !here);
    if (!row || !row.removal) return expect.fail("no computer to remove");
    const signed = encode(yield* Signed.make(revoked(row.removal.key), own));
    expect(
      yield* second.exchange({ _tag: "removeComputer", number: row.number, revoked: signed }),
    ).toEqual({ _tag: "computerRemoval", result: "removed" });
  });
  const change = revoked(how === "computer" ? mine.prepared.key : mine.device.key);
  const leave = Effect.gen(function* () {
    if (how === "remove") yield* remove;
    else yield* h.submit(change, own);
    before = (yield* h.checks).length;
  }).pipe(Effect.orDie);
  // The laptop's own prompt sleeps until the page has its end, whatever clock the law runs on.
  const link = yield* Deferred.make<string>();
  const ended = yield* Deferred.make<void>();
  const laptop = h.session(mine, {
    opener: (url) => Effect.as(Deferred.succeed(link, url), true),
  });
  const clock: Clock.Clock = Object.create(yield* Clock.Clock, {
    sleep: { value: () => Deferred.await(ended) },
  });
  const prompt = yield* Effect.forkChild(
    Effect.provideService(laptop.prompt.check, Clock.Clock, clock),
  );
  const url = yield* Deferred.await(link);
  if (at === "link") yield* leave;
  const { view, tab, pages } = yield* h.claim(url);
  if (view.kind !== "approve") return expect.fail("not an approval");
  if (at === "page") yield* leave;
  if (at === "save") {
    const from = h.calls.count;
    h.calls.before = (n) =>
      Effect.suspend(() => (before === undefined && n - from >= call ? leave : Effect.void));
  }
  const end = yield* pages.answer(
    tab,
    key.approve(challengeOf(view.stream, view.id, view.body), h.policy),
  );
  h.calls.before = () => Effect.void;
  if (at === "after") yield* leave;
  const rows = yield* h.checks;
  expect(rows, "a row after the computer left").toHaveLength(before ?? 1);
  const left = {
    title: "Not approved",
    lines: ["This computer is no longer in the project. You can close this page."],
  };
  expect(end).toMatchObject({
    _tag: "done",
    told: { page: rows.length ? { title: "Approved" } : left },
  });
  yield* Deferred.succeed(ended, undefined);
  yield* Fiber.join(prompt);
  // A computer that left is refused every question, so it can't hear how the page ended, and must not guess.
  expect(laptop.said.at(-1)).toBe(
    before === undefined ? "approved · your passkey works" : cannotAsk,
  );
});
