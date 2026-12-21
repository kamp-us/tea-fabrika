// RL4 of ticket 3520: codehost describes a webhook delivery in its own types, the listener's pack reads it by its own plain copy, and the
// two agree. No project file and no process here; RL1 to RL3, RL5 and RL6 run on a real one, in `Listener.deliveries.integration.test.ts`.
import { expect, it } from "@effect/vitest";
import { RepositoryPath } from "@kalfa/codehost";
import { describe, events } from "@kalfa/codehost/github/webhook";
import * as listener from "@kalfa/fabrika/listener";
import { verify } from "@kalfa/github/Webhook";
import { runsFor } from "@kalfa/quality/vitest";
import { Effect, Option, Redacted, Schema } from "effect";

import {
  between,
  bytesOf,
  headersOf,
  macLayer,
  pick,
  scene,
  type Scene,
  SECRET,
  SEED,
  sentOf,
  sign,
} from "./Webhook.test-support.ts";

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
