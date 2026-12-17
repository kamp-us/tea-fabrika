// The laws of the cache's HTTP face: what turbo's Remote Cache API v8 client (crates/turborepo-api-client in vercel/turborepo) sends, answered by
// `serve` over an in-memory stand-in for the three R2 calls it makes. Each case goes in and out as web requests and responses, the shape the Worker
// hands `serve`, so they run on Node with no workerd. Every generator is an Effect Arbitrary.
import { createHash } from "node:crypto";

import { expect, it } from "@effect/vitest";
import { Arbitrary, Array as Arr, Effect, Schema } from "effect";
import * as Digest from "effect/crypto/Digest";
import {
  HttpClientRequest,
  HttpClientResponse,
  HttpServerRequest,
  HttpServerResponse,
} from "effect/http";

import type { Bucket } from "./Server.ts";
import { serve } from "./Server.ts";

/** A fixed seed makes a red run repeat. */
const SEED = 2628;

const ORIGIN = "https://cache.invalid";

// ---- the bucket stand-in

/** A fresh, empty bucket that keeps a copy of what it is given and answers `null` for a key it does not hold, as R2 does. */
const memoryBucket = () => {
  const objects = new Map<
    string,
    { readonly bytes: Uint8Array; readonly customMetadata: Record<string, string> }
  >();

  const bucket: Bucket<never> = {
    put: (key, value, options) =>
      Effect.sync(() => {
        objects.set(key, { bytes: value.slice(), customMetadata: { ...options.customMetadata } });
      }),
    get: (key) =>
      Effect.sync(() => {
        const held = objects.get(key);

        return held === undefined
          ? null
          : {
              customMetadata: { ...held.customMetadata },
              bytes: () => Effect.succeed(held.bytes.slice()),
            };
      }),
    head: (key) =>
      Effect.sync(() => {
        const held = objects.get(key);

        return held === undefined ? null : { customMetadata: { ...held.customMetadata } };
      }),
  };

  return { bucket, keys: () => [...objects.keys()] };
};

// ---- generators

const between = (minimum: number, maximum: number): Arbitrary.Arbitrary<number> =>
  Arbitrary.schema(Schema.Int.check(Schema.isBetween({ minimum, maximum }))).pipe(
    Arbitrary.map((n) => n + 0),
  );

const pick = <const A>(choices: ReadonlyArray<A>): Arbitrary.Arbitrary<A> =>
  between(0, choices.length - 1).pipe(Arbitrary.map((index) => Arr.getUnsafe(choices, index)));

const text = (alphabet: string, min: number, max: number): Arbitrary.Arbitrary<string> =>
  Arbitrary.array(pick(alphabet.split("")), { minLength: min, maxLength: max }).pipe(
    Arbitrary.map((chars) => chars.join("")),
  );

const HEX = "0123456789abcdef";

/** What a header carries as it is: a token, or the base64 tag turbo signs an artifact with. */
const HEADER_SAFE = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789._~+/=-";

/** The server's token starts with `t`, so `other`, which starts with `o`, is never it. */
const token = text(HEADER_SAFE, 15, 63).pipe(Arbitrary.map((rest) => `t${rest}`));

const other = text(HEADER_SAFE, 15, 63).pipe(Arbitrary.map((rest) => `o${rest}`));

/** A task hash as turbo writes one: 16 to 32 hex characters. */
const hash = text(HEX, 16, 32);

/** A team as turbo sends it: `teamId` when it starts with `team_`, else `slug`. `lead` keeps two drawn teams apart. */
const team = (lead: string) =>
  Arbitrary.all({
    form: pick(["teamId", "slug"] as const),
    rest: text("abcdefghijklmnopqrstuvwxyz0123456789-", 0, 23),
  }).pipe(
    Arbitrary.map(({ form, rest }) =>
      form === "teamId" ? `teamId=team_${lead}${rest}` : `slug=${lead}${rest}`,
    ),
  );

const HEADERS = [
  "x-artifact-duration",
  "x-artifact-tag",
  "x-artifact-sha",
  "x-artifact-dirty-hash",
] as const;

const maybe = <A>(value: Arbitrary.Arbitrary<A>) =>
  Arbitrary.all({ present: pick([true, false]), value }).pipe(
    Arbitrary.map(({ present, value }) => (present ? value : undefined)),
  );

/** What a PUT may carry besides its body: each of the four headers, present or not. */
const meta: Arbitrary.Arbitrary<Record<string, string>> = Arbitrary.all({
  "x-artifact-duration": maybe(between(0, 10_000_000).pipe(Arbitrary.map(String))),
  "x-artifact-tag": maybe(text(HEADER_SAFE, 1, 88)),
  "x-artifact-sha": maybe(text(HEX, 40, 40)),
  "x-artifact-dirty-hash": maybe(text(HEX, 16, 16)),
}).pipe(
  Arbitrary.map((all) =>
    Object.fromEntries(
      Object.entries(all).flatMap(([name, value]) => (value === undefined ? [] : [[name, value]])),
    ),
  ),
);

/** An artifact's body: any bytes, the empty body among them. */
const body = Arbitrary.array(between(0, 255), { minLength: 0, maxLength: 2048 }).pipe(
  Arbitrary.map((bytes) => Uint8Array.from(bytes)),
);

// ---- the client

interface Answer {
  readonly status: number;
  readonly headers: Headers;
  readonly bytes: Uint8Array;
}

interface Send {
  /** The Authorization header as sent: the server's token as `Bearer` when left out, none when `null`. */
  readonly auth?: string | null;
  readonly headers?: Record<string, string>;
  readonly body?: Uint8Array<ArrayBuffer> | string;
}

const sha256 = (secret: string) => createHash("sha256").update(secret).digest("hex");

/** A client of one server over a fresh bucket. The server holds only the hash of `secret`, the stored hash given or else `secret`'s. */
const client = (secret: string, stored: string = sha256(secret)) => {
  const store = memoryBucket();
  const handler = serve(stored, store.bucket);

  const send = Effect.fnUntraced(function* (method: string, path: string, init: Send = {}) {
    const headers = new Headers(init.headers);
    const auth = init.auth === undefined ? `Bearer ${secret}` : init.auth;

    if (auth !== null) {
      headers.set("authorization", auth);
    }

    const request = new Request(`${ORIGIN}${path}`, { method, headers, body: init.body ?? null });
    const response = yield* handler.pipe(
      Effect.provideService(
        HttpServerRequest.HttpServerRequest,
        HttpServerRequest.fromWeb(request),
      ),
      Effect.provide(Digest.layerWebCrypto),
    );
    const web = HttpServerResponse.toWeb(response, { withoutBody: method === "HEAD" });
    const read = HttpClientResponse.fromWeb(HttpClientRequest.get(`${ORIGIN}${path}`), web);
    const bytes = new Uint8Array(yield* Effect.orDie(read.arrayBuffer));

    return { status: web.status, headers: web.headers, bytes } satisfies Answer;
  });

  return { send, keys: store.keys };
};

const artifact = (at: string, task: string) => `/v8/artifacts/${task}?${at}`;

const taken = (answer: Answer) => answer.status >= 200 && answer.status < 300;

const json = (answer: Answer): unknown => JSON.parse(new TextDecoder().decode(answer.bytes));

// ---- the laws

// Plants: skip the hash comparison; take any scheme; compare the token itself to the stored hash; drop the length check (a stored hash cut short
// then lets tokens in).
it.effect.prop(
  "a request that does not show the token whose hash the server holds as `Bearer <token>` is 401 on every v8 route and keeps nothing",
  { secret: token, wrong: other, at: team("a"), task: hash, bytes: body },
  ({ secret, wrong, at, task, bytes }) =>
    Effect.gen(function* () {
      const { send, keys } = client(secret);
      const routes = [
        { method: "GET", path: artifact(at, task) },
        { method: "HEAD", path: artifact(at, task) },
        { method: "PUT", path: artifact(at, task), body: bytes },
        { method: "POST", path: `/v8/artifacts?${at}`, body: JSON.stringify({ hashes: [task] }) },
        { method: "POST", path: `/v8/artifacts/events?${at}`, body: "[]" },
        { method: "GET", path: `/v8/artifacts/status?${at}` },
      ];
      const refusals = [
        null,
        `Bearer ${wrong}`,
        `Bearer ${secret}x`,
        `Bearer ${secret.slice(0, -1)}`,
        `Basic ${secret}`,
        secret,
        "Bearer ",
        `Bearer ${sha256(secret)}`,
      ];

      for (const auth of refusals) {
        for (const route of routes) {
          const answer = yield* send(route.method, route.path, {
            auth,
            ...(route.body === undefined ? {} : { body: route.body }),
          });

          expect(answer.status, `${String(auth)}: ${route.method} ${route.path}`).toBe(401);
        }
      }

      expect(keys(), "a refused PUT kept nothing").toEqual([]);
      expect(
        (yield* send("GET", `/v8/artifacts/status?${at}`)).status,
        "the token itself is let in",
      ).toBe(200);

      // A stored hash cut short (an empty or half-pasted secret) lets no token in.
      const full = sha256(secret);

      for (const cut of [
        full.slice(0, 0),
        full.slice(0, 1),
        full.slice(0, 32),
        full.slice(0, 63),
      ]) {
        for (const shown of [secret, cut, full]) {
          const broken = client(shown, cut);

          expect(
            (yield* broken.send("GET", `/v8/artifacts/status?${at}`)).status,
            `stored ${cut.length}`,
          ).toBe(401);
        }
      }
    }),
  { arbitrary: { runs: 40, seed: SEED } },
);

// Plants: key by hash alone (two teams share an artifact); read the team from `slug` only; drop a header on PUT; answer HEAD with no headers.
it.effect.prop(
  "a PUT then a GET under the same team and hash gives back the same bytes and each artifact header exactly when it was sent; HEAD gives the same headers and no body; another team sees nothing",
  {
    secret: token,
    at: team("a"),
    elsewhere: team("e"),
    task: hash,
    bytes: body,
    sent: meta,
    laterBytes: body,
  },
  ({ secret, at, elsewhere, task, bytes, sent, laterBytes }) =>
    Effect.gen(function* () {
      const { send } = client(secret);

      expect(taken(yield* send("PUT", artifact(at, task), { headers: sent, body: bytes }))).toBe(
        true,
      );
      // A second artifact under the same team, so a GET that answers with the last PUT is seen.
      yield* send("PUT", artifact(at, `${task}0`), { body: laterBytes });

      const got = yield* send("GET", artifact(at, task));
      const head = yield* send("HEAD", artifact(at, task));

      expect(got.status).toBe(200);
      expect([...got.bytes], "the same bytes come back").toEqual([...bytes]);
      expect(head.status).toBe(200);
      expect(head.bytes.length, "HEAD has no body").toBe(0);

      for (const name of HEADERS) {
        expect(got.headers.get(name), `GET ${name}`).toBe(sent[name] ?? null);
        expect(head.headers.get(name), `HEAD ${name}`).toBe(sent[name] ?? null);
      }

      expect(
        (yield* send("GET", artifact(elsewhere, task))).status,
        "another team does not see it",
      ).toBe(404);
      expect(
        (yield* send("HEAD", artifact(elsewhere, task))).status,
        "another team does not see it",
      ).toBe(404);
    }),
  { arbitrary: { runs: 100, seed: SEED } },
);

// Plants: answer a missing artifact with 200; give every hash a hit; answer every hit with duration 0; leave sha or the dirty hash out of a hit.
it.effect.prop(
  "an artifact never put is 404 on GET and HEAD, and the batch query answers null for it and, for each one put, its duration, sha and dirty hash as sent",
  {
    secret: token,
    at: team("a"),
    put: Arbitrary.array(Arbitrary.all({ task: hash, sent: meta }), { minLength: 1, maxLength: 6 }),
    // 33 to 40 characters: never one put, which are 16 to 32.
    missing: Arbitrary.array(text(HEX, 33, 40), { minLength: 1, maxLength: 6 }),
  },
  ({ secret, at, put, missing }) =>
    Effect.gen(function* () {
      const { send } = client(secret);
      // A hash put twice answers with its last PUT.
      const last = new Map(put.map((one) => [one.task, one.sent] as const));

      for (const one of put) {
        yield* send("PUT", artifact(at, one.task), { headers: one.sent, body: one.task });
      }

      for (const one of missing) {
        expect((yield* send("GET", artifact(at, one))).status, `GET ${one}`).toBe(404);
        expect((yield* send("HEAD", artifact(at, one))).status, `HEAD ${one}`).toBe(404);
      }

      const query = yield* send("POST", `/v8/artifacts?${at}`, {
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ hashes: [...last.keys(), ...missing] }),
      });

      expect(query.status).toBe(200);
      expect(json(query)).toEqual(
        Object.fromEntries([
          ...[...last].map(([one, sent]) => [
            one,
            {
              taskDurationMs: Number(sent["x-artifact-duration"] ?? "0"),
              ...(sent["x-artifact-sha"] === undefined ? {} : { sha: sent["x-artifact-sha"] }),
              ...(sent["x-artifact-dirty-hash"] === undefined
                ? {}
                : { dirtyHash: sent["x-artifact-dirty-hash"] }),
            },
          ]),
          ...missing.map((one) => [one, null]),
        ]),
      );
    }),
  { arbitrary: { runs: 100, seed: SEED } },
);

/** Every ASCII character, so `/`, `.`, `~` and the like are tried in every case, not by chance. */
const ASCII = Array.from({ length: 128 }, (_, code) => String.fromCharCode(code));

/** Any code point past ASCII that is a whole character (no lone surrogate). */
const wide = between(0x80, 0x10_ffff).pipe(
  Arbitrary.filter((code) => code < 0xd8_00 || code > 0xdf_ff),
  Arbitrary.map((code) => String.fromCodePoint(code)),
);

/** Characters that change where a raw one lands in a URL, so a raw one would test the URL parser and not the server. Each is still sent encoded. */
const MOVES_IN_PATH = new Set(["?", "#", "%", "\t", "\n", "\r"]);

const MOVES_IN_QUERY = new Set(["?", "#", "%", "&", "=", "+", "\t", "\n", "\r"]);

// Plants: let a hash hold `/`; drop the check on the hash or the team; let a request with no team through; keep a duration that is not a whole
// number; let a batch body that is no `{ hashes }` through.
it.effect.prop(
  "a hash or team with a character from outside its set (raw or percent-encoded) or too long, no team, a batch body that is no list of hashes, and a duration that is not a whole number are 400 and keep nothing",
  {
    secret: token,
    at: team("a"),
    task: hash,
    left: text(HEX, 1, 8),
    right: text(HEX, 1, 8),
    wides: Arbitrary.array(wide, { minLength: 1, maxLength: 4 }),
    long: text(HEX, 129, 140),
    word: text(HEX, 0, 12),
  },
  ({ secret, at, task, left, right, wides, long, word }) =>
    Effect.gen(function* () {
      const { send, keys } = client(secret);
      const named = (mark: string) => `${left}${mark}${right}`;
      const paths = [...ASCII, ...wides].flatMap((mark) => [
        ...(/^[A-Za-z0-9]$/u.test(mark)
          ? []
          : [
              `/v8/artifacts/${encodeURIComponent(named(mark))}?${at}`,
              ...(MOVES_IN_PATH.has(mark) ? [] : [`/v8/artifacts/${named(mark)}?${at}`]),
            ]),
        ...(/^[A-Za-z0-9_-]$/u.test(mark)
          ? []
          : [
              `/v8/artifacts/${task}?slug=${encodeURIComponent(named(mark))}`,
              `/v8/artifacts/${task}?teamId=team_${encodeURIComponent(named(mark))}`,
              ...(MOVES_IN_QUERY.has(mark)
                ? []
                : [
                    `/v8/artifacts/${task}?slug=${named(mark)}`,
                    `/v8/artifacts/${task}?teamId=team_${named(mark)}`,
                  ]),
            ]),
      ]);

      for (const path of [
        ...paths,
        `/v8/artifacts/${long}?${at}`,
        `/v8/artifacts/${task}?slug=${long}`,
        `/v8/artifacts/${task}`,
      ]) {
        expect((yield* send("PUT", path, { body: "x" })).status, `PUT ${path}`).toBe(400);
      }

      expect(
        (yield* send("POST", "/v8/artifacts", { body: '{"hashes":[]}' })).status,
        "batch with no team",
      ).toBe(400);

      for (const bad of [
        `{"hashes":"${word}"}`,
        `{"hashes":[null,"${word}"]}`,
        `{"hash":["${word}"]}`,
        `{${word}`,
      ]) {
        expect(
          (yield* send("POST", `/v8/artifacts?${at}`, { body: bad })).status,
          `batch ${bad}`,
        ).toBe(400);
      }

      for (const duration of ["-1", "1.5", "abc", "1e3", ""]) {
        const answer = yield* send("PUT", artifact(at, task), {
          headers: { "x-artifact-duration": duration },
          body: "x",
        });

        expect(answer.status, `duration ${JSON.stringify(duration)}`).toBe(400);
      }

      expect(keys(), "nothing was kept").toEqual([]);
      expect(
        taken(yield* send("PUT", artifact(at, task), { body: "x" })),
        "a good PUT is taken",
      ).toBe(true);
    }),
  { arbitrary: { runs: 20, seed: SEED } },
);

// Plants: answer status with `disabled`; answer events with 404; answer a path outside the routes as a bad hash (400).
it.effect.prop(
  "status answers `enabled`, events are taken and change nothing, and a path or method that is no route is 404",
  {
    secret: token,
    at: team("a"),
    task: hash,
    bytes: body,
    word: text("abcdefghijklmnopqrstuvwxyz", 1, 12),
  },
  ({ secret, at, task, bytes, word }) =>
    Effect.gen(function* () {
      const { send, keys } = client(secret);

      expect(json(yield* send("GET", `/v8/artifacts/status?${at}`))).toEqual({ status: "enabled" });
      expect(
        taken(yield* send("POST", `/v8/artifacts/events?${at}`, { body: `[{"hash":"${task}"}]` })),
      ).toBe(true);
      expect(keys(), "events kept nothing").toEqual([]);

      for (const path of [
        `/${word}`,
        `/v8/${word}`,
        `/v8/artifacts${word}`,
        `/v9/artifacts/${task}`,
      ]) {
        expect((yield* send("PUT", `${path}?${at}`, { body: bytes })).status, path).toBe(404);
      }

      for (const method of ["DELETE", "PATCH", "POST"]) {
        expect((yield* send(method, artifact(at, task), { body: "x" })).status, method).toBe(404);
      }

      expect((yield* send("GET", `/v8/artifacts?${at}`)).status, "GET of the batch route").toBe(
        404,
      );
    }),
  { arbitrary: { runs: 30, seed: SEED } },
);
