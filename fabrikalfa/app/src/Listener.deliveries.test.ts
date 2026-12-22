// RL4, RL7 and RL8 of ticket 3520: what codehost describes of a webhook delivery, read by the listener's pack and told through its rules, and
// the replies of the receiver over `hearing` when nothing is sent. No project file and no process here; RL1 to RL3, RL5, RL6 and RL9 run on a real one, in `Listener.deliveries.integration.test.ts`.
import { expect, expectTypeOf, it } from "@effect/vitest";
import { RepositoryPath } from "@kalfa/codehost";
import { describe, events } from "@kalfa/codehost/github/webhook";
import * as listener from "@kalfa/fabrika/listener";
import { verify } from "@kalfa/github/Webhook";
import { BadRow, Ledger, StorageFailed, Unreachable } from "@kalfa/ledger";
import * as Memory from "@kalfa/ledger/memory";
import { SendDoor } from "@kalfa/os";
import type { openWith, ProjectHost } from "@kalfa/os/node";
import { Process, Program } from "@kalfa/program";
import { runsFor } from "@kalfa/quality/vitest";
import { Context, DateTime, Duration, Effect, Layer, Option, Redacted, Schema } from "effect";

import { canonical, sha256 } from "./Listener.test-support.ts";
import { hearing, type installListener } from "./Listener.ts";
import {
  answer,
  between,
  bytesOf,
  delivered,
  headersOf,
  logged,
  macLayer,
  options,
  pick,
  scene,
  type Scene,
  SECRET,
  SEED,
  sentOf,
  sign,
} from "./Webhook.test-support.ts";
import { receive } from "./Webhook.ts";

const run = { arbitrary: { runs: runsFor({ fast: 50, full: 300 }), seed: SEED } };
const strict = { onExcessProperty: "error" } as const;
const codec = Schema.toCodecJson(listener.Delivered);
const plain = (value: unknown): unknown => JSON.parse(JSON.stringify(value));

/** The details past `sentOf`'s that let codehost tell what an answer shows, in each word GitHub has for them. */
const details = ({ number, sha, marker }: Scene, repository: string, word: number) => {
  const of = <A>(words: ReadonlyArray<A>) => words[word % words.length]!;
  const user = { id: 7, login: marker };
  const repo = { id: 1, full_name: repository };
  const [draft, state, merged_at] = of([
    [true, "open", null],
    [false, "open", null],
    [false, "closed", null],
    [false, "closed", "2026-01-01T00:00:00Z"],
  ] as const);
  return {
    pull_request: {
      changes: { title: { from: "old" } },
      pull_request: {
        number,
        draft,
        state,
        merged_at,
        title: marker,
        body: null,
        user,
        merge_commit_sha: merged_at === null ? null : sha,
        head: { ref: "topic", sha, repo },
        base: { ref: "main", repo },
      },
    },
    pull_request_review: {
      review: { state: of(["approved", "changes_requested"]), user, commit_id: sha },
    },
    check_run: {
      check_run: {
        ...of([
          { status: "queued", conclusion: null },
          { status: "completed", conclusion: "success" },
          { status: "completed", conclusion: "failure" },
          { status: "completed", conclusion: "skipped" },
        ]),
        head_sha: sha,
        name: marker,
      },
    },
    status: { state: of(["pending", "success", "failure", "error"]), context: marker },
  } satisfies Readonly<Record<string, Schema.JsonObject>>;
};

// RL4. Plants: rename `shows` in the pack's `Delivered`; give codehost's `Described` a key the pack does not have.
it.effect.prop(
  "RL4 whatever codehost describes of a delivery, the listener's pack reads whole: no key refused, none lost, and each word the same",
  {
    world: scene,
    word: between(0, 100),
    sender: pick(["account", "ghost", "nobody"] as const),
  },
  ({ world, word, sender }) =>
    Effect.gen(function* () {
      const repository = RepositoryPath.RepositoryPath.make(world.repository);
      const senders = {
        account: { sender: { id: 7, login: world.marker, type: "User" } },
        ghost: { sender: null },
        nobody: { sender: "none" },
      };
      const full = new Map<string, Schema.JsonObject>(
        Object.entries(details(world, repository, word)),
      );
      for (const { event, body } of sentOf(world, repository)) {
        for (const detail of [{}, full.get(event) ?? {}]) {
          const bytes = bytesOf({ ...body, ...detail, ...senders[sender] });
          const delivery = yield* verify(
            Redacted.make(SECRET),
            { headers: headersOf(event, world.id, yield* sign(bytes)), body: bytes },
            events,
          );
          const described = Option.getOrUndefined(yield* describe(repository, delivery, bytes));
          expect(described === undefined, `${event} touches something`).toBe(
            event === "repository_ruleset",
          );
          if (described === undefined) continue;
          if (full.has(event) && Object.keys(detail).length > 0)
            expect(described.shows, `${event}: shows something`).toBeDefined();
          expect("account" in described, `${event} by ${sender}`).toBe(sender !== "nobody");
          const message = yield* Schema.encodeUnknownEffect(codec, strict)(described);
          const read = yield* Schema.decodeUnknownEffect(codec, strict)(plain(message));
          expect(plain(read), event).toEqual(plain(described));
        }
      }
    }).pipe(Effect.provide(macLayer)),
  run,
);

// ---- RL7

/** What a pull request's delivery may say happened that changes no title, commit or state: GitHub sends the whole pull request with each. */
const QUIET: ReadonlyArray<Schema.JsonObject> = [
  { action: "labeled", label: { name: "bug" } },
  { action: "unlabeled" },
  { action: "assigned" },
  { action: "review_requested" },
  { action: "locked" },
  { action: "edited", changes: { body: { from: "" } } },
  { action: "edited" },
  { action: "a word GitHub adds later" },
  {},
];
const at = (millis: number) => DateTime.makeUnsafe(millis);

// RL7. Plants: ignore the action; take an `edited` that does not name the title.
it.effect.prop(
  "RL7 property: a delivery that changed nothing of a change request is never named for the title someone edited: before that edit it changes nothing, after it the change names nobody, and with no such delivery the editor is named",
  { world: scene, word: between(0, 3), quiet: pick(QUIET) },
  ({ world, word, quiet }) =>
    Effect.gen(function* () {
      const { number, marker } = world;
      const repository = RepositoryPath.RepositoryPath.make(world.repository);
      const { pull_request: held } = details(world, repository, word).pull_request;
      const pull = { ...held, title: marker + " new" };
      const told = Effect.fnUntraced(function* (id: string, sender: number, body: object) {
        const bytes = bytesOf({
          repository: { id: 1, full_name: repository },
          sender: { id: sender, login: "account" + sender, type: "User" },
          pull_request: pull,
          ...body,
        });
        const delivery = yield* verify(
          Redacted.make(SECRET),
          { headers: headersOf("pull_request", id, yield* sign(bytes)), body: bytes },
          events,
        );
        const found = yield* Option.match(yield* describe(repository, delivery, bytes), {
          onNone: () => Effect.die("a change request is touched"),
          onSome: Effect.succeed,
        });
        return {
          found,
          message: yield* Schema.encodeUnknownEffect(
            codec,
            strict,
          )(found).pipe(Effect.flatMap(Schema.decodeUnknownEffect(codec, strict))),
        };
      });
      const edit = yield* told("edit", 11, {
        action: "edited",
        changes: { title: { from: marker + " old" } },
      });
      const label = yield* told("label", 666, quiet);
      // The host's answer holds the fields the edit shows, whatever its state's word is.
      const answerOf = (title: string) => ({ value: { ...edit.found.shows, number, title } });

      const orders = [[edit], [label, edit], [edit, label]];
      for (const [n, deliveries] of orders.entries()) {
        const named: Array<unknown> = [];
        let open: listener.ReadId | undefined;
        const ports: listener.Ports<never> = {
          arm: () => Effect.succeed(Process.Ref.make("r")),
          disarm: () => Effect.void,
          redeliver: Effect.void,
          read: (read) => Effect.sync(() => void (open = read)),
          readAll: () => Effect.die(new Error("one watch asks alone")),
          emit: (event) =>
            Effect.sync(() => {
              if (event._tag === "answered") named.push(event.account);
            }),
        };
        const limits = {
          repo: repository,
          minimum: Duration.zero,
          catchUp: Duration.minutes(10),
        };
        let model = yield* listener.start(ports.arm, limits, listener.empty, at(0));
        const step = Effect.fnUntraced(function* (msg: listener.Heard) {
          model = yield* listener.step(ports, limits, model, msg);
        });
        const reply = Effect.fnUntraced(function* (title: string, now: number) {
          const read = open;
          if (read === undefined) return;
          open = undefined;
          const id = Program.DeliveryId.make("reply" + now);
          yield* step({
            _tag: "Answered",
            read,
            answer: answerOf(title),
            hash: sha256(canonical(answerOf(title))),
            step: id,
            now: at(now),
          });
        });
        const watch = Program.DeliveryId.make("w");
        const subject = { _tag: "changeRequest", repository, number } as const;
        yield* step({ _tag: "Watch", id: watch, request: { subject }, now: at(1) });
        yield* reply(marker + " old", 2);
        for (const [k, { message }] of deliveries.entries())
          yield* step({
            _tag: "Delivered",
            id: Program.DeliveryId.make("github:" + k),
            delivered: message,
            now: at(3 + k),
          });
        // The read in flight, and the one more a second delivery owes.
        yield* reply(marker + " new", 6);
        yield* reply(marker + " new", 7);
        expect(open, "no read is owed").toBeUndefined();
        expect(named, `order ${n}: ${JSON.stringify(quiet)}`).toEqual([
          undefined,
          n === 2 ? undefined : { _tag: "Account", account: { id: 11, name: "account11" } },
        ]);
      }
    }).pipe(Effect.provide(macLayer)),
  run,
);

// ---- RL8

const failures = {
  StorageFailed: () => new StorageFailed({ cause: Redacted.make(new Error("full")) }),
  Unreachable: () => new Unreachable({ cause: Redacted.make(new Error("gone")) }),
  BadRow: () => new BadRow({ cause: Redacted.make(new Error("torn")) }),
};
const LOOKUPS = ["NoListener", "StorageFailed", "Unreachable", "BadRow"] as const;

// RL8. Plants: refuse a delivery that describes nothing; let a failed lookup die.
it.effect.prop(
  "RL8 property: with the listener not found, or the Ledger failing while it is looked for, each delivery that has something to save answers 503, sends nothing and logs only why, and a repository's own ruleset, which has nothing to save, answers 202 and logs nothing",
  { world: scene, lookup: pick(LOOKUPS) },
  ({ world, lookup }) =>
    Effect.gen(function* () {
      const repository = RepositoryPath.RepositoryPath.make(world.repository);
      const ledger = yield* Ledger;
      let sent = 0;
      const over = yield* hearing(
        {
          send: () =>
            Effect.suspend(() => {
              sent += 1;
              return Effect.die("nothing is sent");
            }),
        },
        lookup === "NoListener"
          ? ledger
          : { ...ledger, transaction: () => Effect.fail(failures[lookup]()) },
        Process.Name.make("changes"),
      );
      const receiver = receive(options(new Map([[repository, over]])));
      for (const { event, body } of sentOf(world, repository)) {
        const { value, lines } = yield* logged(
          Effect.flatMap(delivered(event, world.id, body), (request) => answer(receiver, request)),
        );
        const unsaved = event !== "repository_ruleset";
        expect(value.status, event).toBe(unsaved ? 503 : 202);
        expect(value.body, event).toBe("");
        expect(lines.join().includes(lookup), `${event}: the log says why`).toBe(unsaved);
        for (const kept of [world.id, world.marker, SECRET, repository])
          expect(lines.join(), `${event}: and nothing of the delivery`).not.toContain(kept);
      }
      expect(sent).toBe(0);
    }).pipe(
      Effect.provide(Layer.merge(macLayer, Memory.layer())),
      Effect.provideService(
        SendDoor,
        SendDoor.of(() => {
          throw new Error("no send opens the door");
        }),
      ),
    ),
  run,
);

type Installed = Effect.Success<ReturnType<typeof installListener>>;
type Services = Effect.Success<ReturnType<Installed["services"]>>;
type Open = typeof openWith<readonly [Installed["program"]], never>;
/** A caller of the installer's services with a host's two parts alone. */
const partial = (installed: Installed, ledger: ProjectHost["ledger"], bind: ProjectHost["bind"]) =>
  installed.services({ ledger, bind });
/** A host that runs the installed program over a Reader of its own. */
const own = (open: Open, options: Parameters<Open>[0], reader: listener.Reader["Service"]) =>
  open(options, () => Effect.succeed(Context.make(listener.Reader, reader)));

// Plants: leave the Reader out of what the installer gives; require `root` of its host; need the origin as a service.
it("ticket 3520 type: what the installer gives is still the Reader's services to a caller that knows no deliveries, from the Ledger and `bind` alone too, and a host may still give the Reader alone", () => {
  expectTypeOf<Services>().toExtend<Context.Context<listener.Reader>>();
  expectTypeOf(partial).toBeFunction();
  expectTypeOf(own).toBeFunction();
});
