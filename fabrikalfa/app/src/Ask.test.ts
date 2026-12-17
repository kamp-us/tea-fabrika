// The laws of the grant route's door: who gets in, which bodies are asks, and which paths and methods reach it. Each request goes through
// the Worker's real route table with every relationship allowed, so a door that let one through would be seen granting.
import { expect, it } from "@effect/vitest";
import { runsFor } from "@kalfa/quality/vitest";
import { Arbitrary, Array as Arr, Effect } from "effect";

import * as World from "./grant-world.test-support.ts";
import * as Law from "./laws.test-support.ts";

const runs = (fast: number, full: number) => ({
  arbitrary: { runs: runsFor({ fast, full }), seed: Law.SEED },
});

const draw = Arbitrary.all({
  askers: Law.askers,
  wanted: Law.wanted,
  appId: Law.appId,
  stranger: Law.token,
  at: Law.pick([0, 7, 31, 63]),
});

type Draw = typeof draw extends Arbitrary.Arbitrary<infer A> ? A : never;

/** A world where every asker holds every action on every repository, the key is there and GitHub grants. */
const open = (drawn: Draw, env?: Readonly<Record<string, string>>): World.World => ({
  file: Law.tomlOf({
    appId: drawn.appId,
    askers: drawn.askers,
    rows: [
      ...drawn.askers.flatMap((asker) =>
        Law.REPOSITORIES.flatMap((repository) =>
          Law.ACTIONS.map((action) => Law.holds(asker.name, action, repository)),
        ),
      ),
      Law.FETCHER,
    ],
  }),
  env: env ?? Law.envOf(Law.keyAt(0).pkcs8, drawn.askers),
  answers: Law.answers({
    appId: drawn.appId,
    repository: drawn.wanted.repository,
    installationToken: "ghs_door",
    host: "good",
  }),
});

/** One hex digit changed: `0` to `1`, any other to `0`. */
const offByOne = (text: string, at: number): string =>
  `${text.slice(0, at)}${text[at] === "0" ? "1" : "0"}${text.slice(at + 1)}`;

/** What a refused door must hold: the status, and nothing kept, read or sent. */
const expectNothing = (run: World.Run, status: number, why: string) => {
  expect(run.status, why).toBe(status);
  expect(run.entries, why).toEqual([]);
  expect(run.reads, why).toBe(0);
  expect(run.seen, why).toEqual([]);
};

// Plants: treat an unset hash as matching an empty token; compare only the first 32 hex digits of the hash.
it.effect.prop(
  "A1: no authorization, another scheme, a token one byte off, an unknown token, or a known asker whose hash is unset, empty or not 64 hex digits answers 401, and keeps, reads and sends nothing",
  { drawn: draw },
  ({ drawn }) =>
    Effect.gen(function* () {
      const asker = Arr.getUnsafe(drawn.askers, 0);
      const body = JSON.stringify(drawn.wanted);
      const post = (authorization: string | undefined) =>
        World.send(open(drawn), {
          method: "POST",
          body,
          ...(authorization === undefined ? {} : { authorization }),
        });

      // (t) Bearer inputs that reach the compare, and the ones that do not.
      for (const [why, authorization] of [
        ["no header", undefined],
        ["one byte off", `Bearer ${offByOne(asker.token, drawn.at)}`],
        ["an unknown token", `Bearer ${drawn.stranger}`],
        ["two spaces", `Bearer  ${asker.token}`],
        ["more after the token", `Bearer ${asker.token} x`],
        ["lowercase scheme", `bearer ${asker.token}`],
        ["another scheme", `Basic ${asker.token}`],
        ["the hash itself", `Bearer ${Law.sha256(asker.token)}`],
        ["an empty token", "Bearer "],
      ] as const) {
        expectNothing(yield* post(authorization), 401, why);
      }

      // (u) The known asker's own token, with its hash unset, empty, not 64 hex digits, or right only in its first half.
      const hash = Law.sha256(asker.token);
      const { [asker.binding]: _, ...unset } = Law.envOf(Law.keyAt(0).pkcs8, drawn.askers);

      for (const [why, env] of [
        ["unset", unset],
        ["empty", { ...unset, [asker.binding]: "" }],
        ["63 digits", { ...unset, [asker.binding]: hash.slice(1) }],
        ["uppercase", { ...unset, [asker.binding]: hash.toUpperCase() }],
        [
          "first half only",
          { ...unset, [asker.binding]: `${hash.slice(0, 32)}${offByOne(hash, 40).slice(32)}` },
        ],
      ] as const) {
        expectNothing(
          yield* World.send(open(drawn, env), {
            method: "POST",
            body,
            authorization: `Bearer ${asker.token}`,
          }),
          401,
          `hash ${why}`,
        );
      }

      // The same door lets the asker's own token in.
      expect((yield* post(`Bearer ${asker.token}`)).status).toBe(200);
    }),
  runs(15, 75),
);

/** (w) Bodies that are not an ask. */
const NOT_ASKS = [
  "",
  "not json",
  "{",
  "[]",
  "null",
  '{"repository":"kamp-us/tea-fabrika"}',
  '{"actions":["read"]}',
  '{"repository":"kamp-us/tea-fabrika","actions":[]}',
  '{"repository":"kamp-us/tea-fabrika","actions":["merge"]}',
  '{"repository":"kamp-us/tea-fabrika","actions":"read"}',
  '{"repository":"tea-fabrika","actions":["read"]}',
  '{"repository":"kamp-us//tea-fabrika","actions":["read"]}',
  '{"repository":"kamp-us/ tea","actions":["read"]}',
  '{"repository":7,"actions":["read"]}',
];

// Plants: default `actions` to `["read"]`; route `/grants` by prefix, ahead of `/health`.
it.effect.prop(
  "A2: a body that is no ask answers 400 and keeps nothing; any method but POST answers 405 with allow: POST; /health still answers, and a path near /grants is 404",
  { drawn: draw, method: Law.pick(["GET", "PUT", "PATCH", "DELETE", "HEAD"] as const) },
  ({ drawn, method }) =>
    Effect.gen(function* () {
      const authorization = `Bearer ${Arr.getUnsafe(drawn.askers, 0).token}`;

      for (const body of NOT_ASKS) {
        expectNothing(
          yield* World.send(open(drawn), { method: "POST", authorization, body }),
          400,
          body,
        );
      }

      const other = yield* World.send(open(drawn), { method, authorization });

      expectNothing(other, 405, method);
      expect(new Map(other.headers).get("allow")).toBe("POST");

      const health = yield* World.send(open(drawn), { method: "GET", path: "/health" });

      expect(health.status).toBe(200);
      expect(JSON.parse(health.body)).toEqual({ status: "up", commit: World.COMMIT });

      for (const path of ["/grants/", "/grantsx", "/Grants", "/grants/x", "//grants", "/"]) {
        expectNothing(
          yield* World.send(open(drawn), {
            method: "POST",
            path,
            authorization,
            body: JSON.stringify(drawn.wanted),
          }),
          404,
          path,
        );
      }
    }),
  runs(15, 75),
);
