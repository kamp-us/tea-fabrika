// The laws of the grant: an ask through the real route, the real permission checks over the settings' relationships, the real keeps on a
// memory ledger, Secrets over the real Cloudflare store, and the real App login over a GitHub stand-in below it (laws.test-support.ts).
import { expect, it } from "@effect/vitest";
import { runsFor } from "@kalfa/quality/vitest";
import { Arbitrary, Array as Arr, Effect, Option, Schema } from "effect";
import { TestClock } from "effect/testing";

import * as World from "./grant-world.test-support.ts";
import * as Law from "./laws.test-support.ts";
import { GrantRecord, STREAM } from "./Record.ts";

const runs = (fast: number, full: number) => ({
  arbitrary: { runs: runsFor({ fast, full }), seed: Law.SEED },
});

/** A draw of one asker's world: the askers, which one asks, the ask, the App id, a key and the installation token GitHub gives. */
const draw = Arbitrary.all({
  askers: Law.askers,
  who: Law.pick([0, 1, 2]),
  wanted: Law.wanted,
  appId: Law.appId,
  key: Law.pick([0, 1]),
  installationToken: Law.token,
  at: Law.instant,
});

type Draw = typeof draw extends Arbitrary.Arbitrary<infer A> ? A : never;

/** The asker of a draw. */
const askerOf = (drawn: Draw): Law.Asker =>
  Arr.getUnsafe(drawn.askers, drawn.who % drawn.askers.length);

/** The world of a draw: its settings file holding `rows`, its env, and GitHub answering as `host` says. */
const worldOf = (
  drawn: Draw,
  rows: ReadonlyArray<Law.Row>,
  options?: { readonly host?: Law.Host; readonly key?: string; readonly breaks?: World.Breaks },
): World.World => ({
  file: Law.tomlOf({ appId: drawn.appId, askers: drawn.askers, rows }),
  env: Law.envOf(options?.key ?? Law.keyAt(drawn.key).pkcs8, drawn.askers),
  answers: Law.answers({
    appId: drawn.appId,
    repository: drawn.wanted.repository,
    installationToken: `ghs_${drawn.installationToken}`,
    host: options?.host ?? "good",
  }),
  ...(options?.breaks === undefined ? {} : { breaks: options.breaks }),
});

/** Asks in a draw's world with the app's clock set to the draw's instant, so every record's `at` must be that instant. */
const askNow = (drawn: Draw, world: World.World) =>
  Effect.andThen(TestClock.setTime(drawn.at), World.ask(world, askerOf(drawn), drawn.wanted));

const encodeGrantRecord = Schema.encodeSync(Schema.toCodecJson(GrantRecord));
const expectGrantRows = (run: World.Run) => {
  expect(
    run.entries.filter(({ stream }) => stream === STREAM).map(({ type, body }) => ({ type, body })),
  ).toEqual(run.records.map((record) => ({ type: record._tag, body: encodeGrantRecord(record) })));
};

/**
 * What every record of an ask must say of itself: the asker, the clock's instant, and its `for`. An action's decision names the asker, the
 * action and the asked repository; the fetch's names the app, `fetch` and the key; a grant's names the repository and the asked actions, each
 * once, in order.
 */
const expectPinned = (run: World.Run, drawn: Draw) => {
  const asker = askerOf(drawn);
  const asked = Law.ACTIONS.filter((action) =>
    drawn.wanted.actions.some((wanted) => wanted === action),
  );
  expectGrantRows(run);

  for (const record of run.records) {
    expect(record.asker, record._tag).toBe(asker.name);
    expect(record.at.epochMilliseconds, record._tag).toBe(drawn.at);

    if (record._tag === "Decided") {
      expect(record.for).toEqual(
        record.for.permission === "fetch"
          ? { subject: "app:fabrikalfa", permission: "fetch", object: "secret:github/app-key" }
          : {
              subject: `asker:${asker.name}`,
              permission: record.for.permission,
              object: `repository:${drawn.wanted.repository}`,
            },
      );
    } else {
      expect(record.for, record._tag).toEqual({
        repository: drawn.wanted.repository,
        actions: asked,
      });
    }
  }
};

/** Every row an asker needs for the ask, with the unrelated rows of the draw and the app's fetcher row. */
const allowed = (drawn: Draw): ReadonlyArray<Law.Row> => {
  const asker = askerOf(drawn);
  const gives = Law.givesOf(drawn.wanted.actions);

  return [
    ...gives.map((action) => Law.holds(asker.name, action, drawn.wanted.repository)),
    ...Law.unrelated(drawn.askers, asker, drawn.wanted.repository),
    Law.FETCHER,
  ];
};

it.effect.prop(
  "H0: a bare grant with a typed write action stops before checks, keeps, key access or GitHub; other bare grants still work",
  { drawn: draw },
  ({ drawn: input }) =>
    Effect.gen(function* () {
      const repository = Law.REPOSITORIES[0];
      const { actions } = input.wanted;
      const drawn = { ...input, wanted: { repository, actions } };
      const asker = askerOf(drawn);
      const grantWorld = worldOf(drawn, [
        ...allowed(drawn),
        Law.holds(asker.name, "push", repository),
        {
          subject: `asker:${asker.name}`,
          relation: "variable_writer",
          object: `repository:${repository}`,
        },
      ]);
      let keyReads = 0;
      const world = {
        ...grantWorld,
        env: {
          ...grantWorld.env,
          get GITHUB_APP_KEY() {
            keyReads += 1;
            return Law.keyAt(drawn.key).pkcs8;
          },
        },
      };
      const post = (asked: ReadonlyArray<string>) =>
        World.send(world, {
          method: "POST",
          authorization: `Bearer ${asker.token}`,
          body: JSON.stringify({ repository, actions: asked }),
        });

      for (const write of ["push", "putRepositoryVariable"]) {
        for (const asked of [
          [write],
          ...Array.from({ length: actions.length + 1 }, (_, at) => [
            ...actions.slice(0, at),
            write,
            ...actions.slice(at),
          ]),
        ]) {
          const run = yield* post(asked);
          const label = asked.join(", ");

          expect(run.status, label).toBe(400);
          expect(run.reads, label).toBe(0);
          expect(run.appends, label).toBe(0);
          expect(run.entries, label).toEqual([]);
          expect(keyReads, label).toBe(0);
          expect(run.seen, label).toEqual([]);
        }
      }

      const granted = yield* post(actions);
      expect(granted.status).toBe(200);
      expect(granted.records.at(-1)).toMatchObject({
        _tag: "Granted",
        for: {
          repository,
          actions: Law.ACTIONS.filter((action) => actions.some((wanted) => wanted === action)),
        },
        given: { gives: Law.givesOf(actions) },
      });
      expect(keyReads).toBeGreaterThan(0);
      expect(granted.seen.map(({ route }) => route)).toContain(Law.TOKEN_ROUTE);
    }),
  runs(10, 50),
);

// Plants: build the proof with `actions: ask.actions` (an ask with open dies in the core); keep `Granted` before the grant answers.
it.effect.prop(
  "G1: an asker who holds every relation for gives(asked) gets one allowed Decided per action of gives, in order, then the fetch's, then one Granted naming gives and the asked repository, all under one ask id; 200",
  { drawn: draw },
  ({ drawn }) =>
    Effect.gen(function* () {
      const asker = askerOf(drawn);
      const gives = Law.givesOf(drawn.wanted.actions);
      const run = yield* askNow(drawn, worldOf(drawn, allowed(drawn)));

      expect(run.status, run.body).toBe(200);
      expectPinned(run, drawn);
      expect(run.records.map((record) => record._tag)).toEqual([
        ...gives.map(() => "Decided"),
        "Decided",
        "Granted",
      ]);
      expect(
        run.records.flatMap((record) =>
          record._tag === "Decided" ? [[record.for.permission, record.result]] : [],
        ),
      ).toEqual([...gives.map((action) => [action, "allowed"]), ["fetch", "allowed"]]);
      expect(new Set(run.records.map((record) => record.ask)).size).toBe(1);
      expect(run.records.every((record) => record.asker === asker.name)).toBe(true);

      const granted = run.records.at(-1);

      expect(granted?._tag === "Granted" && granted.given.gives).toEqual(gives);
      expect(granted?._tag === "Granted" && granted.given.repository).toBe(drawn.wanted.repository);
      expect(
        Schema.decodeUnknownSync(
          Schema.fromJsonString(Schema.Struct({ records: Schema.Array(Schema.Unknown) })),
        )(run.body).records,
      ).toHaveLength(run.records.length);
    }),
  runs(20, 100),
);

/** The streams Secrets keeps a fetch's record on. */
const fetchedOf = (run: World.Run) =>
  run.entries.filter((entry) => entry.stream.startsWith("secrets/"));

/** The partner GitHub gives with an action, and the action it comes with. */
const PARTNER = { open: "close", putRefRule: "putHostSettings" } as const;

/** (c) An ask that holds `open` or `putRefRule` and not its partner; the asker holds every asked relation and not the partner's. */
const partnerless = Arbitrary.all({
  drawn: draw,
  lead: Law.pick(["open", "putRefRule"] as const),
}).pipe(
  Arbitrary.map(({ drawn, lead }) => {
    const partner = PARTNER[lead];
    const actions = [lead, ...drawn.wanted.actions.filter((action) => action !== partner)];

    return {
      drawn: { ...drawn, wanted: { ...drawn.wanted, actions } },
      missing: [partner] as ReadonlyArray<Law.Action>,
    };
  }),
);

/** (d) The asker lacks one asked action outright, or holds it on another path, or on the asked path in another letter case. */
const lacking = Arbitrary.all({
  drawn: draw,
  which: Law.pick([0, 1, 2, 3]),
  how: Law.pick(["none", "other", "case"] as const),
}).pipe(
  Arbitrary.map(({ drawn, which, how }) => {
    const action = Arr.getUnsafe(drawn.wanted.actions, which % drawn.wanted.actions.length);
    const missing = Law.givesOf([action]);

    return { drawn, missing, how };
  }),
);

/** The rows of an asker who holds every action of gives but `missing`, which it holds nowhere, on another path, or in another case. */
const without = (
  drawn: Draw,
  missing: ReadonlyArray<Law.Action>,
  how: "none" | "other" | "case",
): ReadonlyArray<Law.Row> => {
  const asker = askerOf(drawn);
  const elsewhere =
    how === "none"
      ? []
      : how === "other"
        ? `${drawn.wanted.repository}-x`
        : drawn.wanted.repository.toUpperCase();

  return [
    ...Law.givesOf(drawn.wanted.actions).flatMap((action) =>
      !missing.includes(action)
        ? [Law.holds(asker.name, action, drawn.wanted.repository)]
        : typeof elsewhere === "string" && elsewhere !== drawn.wanted.repository
          ? [Law.holds(asker.name, action, elsewhere)]
          : [],
    ),
    Law.FETCHER,
  ];
};

/** What a refused ask must hold: a decision per action of gives, the missing ones refused, and nothing after them. */
const expectRefused = (run: World.Run, drawn: Draw, missing: ReadonlyArray<Law.Action>) => {
  const gives = Law.givesOf(drawn.wanted.actions);

  expect(run.status, run.body).toBe(403);
  expect(
    run.records.map((record) =>
      record._tag === "Decided" ? [record.for.permission, record.result] : record._tag,
    ),
  ).toEqual(gives.map((action) => [action, missing.includes(action) ? "refused" : "allowed"]));
  expect(fetchedOf(run)).toEqual([]);
  expect(run.seen).toEqual([]);
};

// Plants: check `ask.actions` instead of `gives` (class (c) gets a grant); stop recording after the first refusal.
it.effect.prop(
  "G2: an asker who lacks an asked action, or a partner gives adds, gets a decision per action of gives with the missing ones refused, no fetch decision, no Fetched, no request and no Granted; 403",
  { c: partnerless, d: lacking },
  ({ c, d }) =>
    Effect.gen(function* () {
      const partner = yield* askNow(c.drawn, worldOf(c.drawn, without(c.drawn, c.missing, "none")));

      expectRefused(partner, c.drawn, c.missing);
      expectPinned(partner, c.drawn);

      const lacks = yield* askNow(d.drawn, worldOf(d.drawn, without(d.drawn, d.missing, d.how)));

      expectRefused(lacks, d.drawn, d.missing);
      expectPinned(lacks, d.drawn);
    }),
  runs(20, 100),
);

// Plants: keep records with `Effect.forkDaemon` after the step; ignore a failed keep.
it.effect.prop(
  "G3: when the ledger fails or refuses the k-th append of an ask, nothing after it runs and the answer is 503; the appends before k are kept",
  {
    drawn: draw,
    at: Law.pick([1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11]),
    as: Law.pick(["Unreachable", "TooBig"] as const),
  },
  ({ drawn, at, as }) =>
    Effect.gen(function* () {
      const asker = askerOf(drawn);
      const good = yield* World.ask(worldOf(drawn, allowed(drawn)), asker, drawn.wanted);
      const k = ((at - 1) % good.appends) + 1;
      const run = yield* World.ask(
        worldOf(drawn, allowed(drawn), { breaks: { at: k, as } }),
        asker,
        drawn.wanted,
      );
      // The appends of a good ask: a decision per action of gives, the fetch's, Secrets' Fetched, then Granted.
      const decisions = Law.givesOf(drawn.wanted.actions).length + 1;

      expect(good.appends).toBe(decisions + 2);
      expect(run.status, `k=${k}`).toBe(503);
      expect(run.appends, `k=${k}`).toBe(k);
      expect(run.entries, `k=${k}`).toHaveLength(k - 1);
      expect(run.seen.length === 0, `k=${k}`).toBe(k <= decisions + 1);
      expect(run.records.some((record) => record._tag === "Granted")).toBe(false);
    }),
  runs(20, 100),
);

// Plants: keep nothing on a failure; map every failure to `host_refused`; skip the revoke of a refused token; keep one refusal reason for all.
it.effect.prop(
  "G4: a host that refuses, fails or answers another grant than asked gives one GrantFailed with its reason, and for a host refusal codehost's own reason, after the decisions, and a token it gave is revoked with that token; 502",
  { drawn: draw, host: Law.pick(Law.HOST.filter((host) => host !== "good")) },
  ({ drawn, host }) =>
    Effect.gen(function* () {
      const gives = Law.givesOf(drawn.wanted.actions);
      const run = yield* askNow(drawn, worldOf(drawn, allowed(drawn), { host }));
      const last = run.records.at(-1);

      expect(run.status, run.body).toBe(502);
      expectPinned(run, drawn);
      expect(run.records.map((record) => record._tag)).toEqual([
        ...gives.map(() => "Decided"),
        "Decided",
        "GrantFailed",
      ]);
      // Which refusal it was is kept, as codehost's own word, and only for a refusal by the host.
      expect(last?._tag === "GrantFailed" && last.why).toEqual(Law.WHY[host]);

      // A token nobody will hold is ended at once, with that token and never a JWT; a host that gave none is sent no revoke.
      const revokes = run.seen.filter((seen) => seen.route === Law.REVOKE_ROUTE);

      expect(revokes.map((seen) => seen.token)).toEqual(
        Law.REVOKED.includes(host) ? [`ghs_${drawn.installationToken}`] : [],
      );
    }),
  runs(30, 150),
);

// Plants: put `Redacted.value(grant.secret)` in `Granted`; log the request's `authorization`; annotate the span with the key.
it.effect.prop(
  "G5: no span, log line, ledger entry, answer or failure shows a window of the key, the installation token, a JWT GitHub saw, or the bearer token",
  { drawn: draw, host: Law.pick(Law.HOST), c: partnerless },
  ({ drawn, host, c }) =>
    Effect.gen(function* () {
      const asker = askerOf(drawn);
      const key = Law.keyAt(drawn.key);
      const runs_ = [
        yield* World.ask(worldOf(drawn, allowed(drawn), { host }), asker, drawn.wanted),
        yield* World.ask(
          worldOf(c.drawn, without(c.drawn, c.missing, "none")),
          askerOf(c.drawn),
          c.drawn.wanted,
        ),
        yield* World.grantDirect(worldOf(drawn, allowed(drawn), { host }), asker, drawn.wanted),
        yield* World.grantDirect(
          worldOf(drawn, allowed(drawn), { breaks: { at: 1, as: "Unreachable" } }),
          asker,
          drawn.wanted,
        ),
      ];

      for (const run of runs_) {
        const jwts = run.seen.flatMap((seen) => (seen.token === undefined ? [] : [seen.token]));
        const secrets = [
          ...Law.windows(Law.pemBody(key.pkcs8)),
          `ghs_${drawn.installationToken}`,
          asker.token,
          askerOf(c.drawn).token,
          ...jwts,
        ];

        expect(World.leaks(run, secrets)).toEqual([]);
      }
    }),
  runs(10, 50),
);

// Plants: fetch the key before its check; skip keeping the fetch decision.
it.effect.prop(
  "G6: when the app lacks fetcher on its key, every action check passes and is kept, then a refused fetch decision; no key is read and no request sent; 403",
  { drawn: draw, how: Law.pick(["missing", "other-secret"] as const) },
  ({ drawn, how }) =>
    Effect.gen(function* () {
      const gives = Law.givesOf(drawn.wanted.actions);
      const rows = allowed(drawn).flatMap((row) =>
        row !== Law.FETCHER
          ? [row]
          : how === "missing"
            ? []
            : [{ ...row, object: "secret:github/other-key" }],
      );
      const run = yield* askNow(drawn, worldOf(drawn, rows));

      expect(run.status, run.body).toBe(403);
      expectPinned(run, drawn);
      expect(
        run.records.map((record) =>
          record._tag === "Decided" ? [record.for.permission, record.result] : record._tag,
        ),
      ).toEqual([...gives.map((action) => [action, "allowed"]), ["fetch", "refused"]]);
      expect(run.records.at(-1)?._tag === "Decided" && run.records.at(-1)).toMatchObject({
        for: { subject: "app:fabrikalfa", object: "secret:github/app-key" },
      });
      expect(fetchedOf(run)).toEqual([]);
      expect(run.seen).toEqual([]);
    }),
  runs(20, 100),
);

// Plants: build `Login.App` from a constant id; ask without `repositories`.
it.effect.prop(
  "G7: every JWT GitHub saw verifies with the key's public half and names the App id, goes only to the App's routes, and the token ask names exactly the asked repository",
  { drawn: draw },
  ({ drawn }) =>
    Effect.gen(function* () {
      const key = Law.keyAt(drawn.key);
      const run = yield* World.ask(worldOf(drawn, allowed(drawn)), askerOf(drawn), drawn.wanted);

      expect(run.seen.map((seen) => seen.route)).toEqual([
        Law.APP_ROUTE,
        Law.INSTALLATION_ROUTE,
        Law.TOKEN_ROUTE,
        Law.USER_ROUTE,
      ]);

      for (const seen of run.seen) {
        const jwt = Option.getOrUndefined(Law.readJwt(seen.token ?? "", key.publicPem));

        if (Law.APP_ROUTES.includes(seen.route)) {
          expect(jwt?.verified, seen.route).toBe(true);
          expect(String(jwt?.iss), seen.route).toBe(String(drawn.appId));
        } else {
          expect(seen.token, seen.route).toBe(`ghs_${drawn.installationToken}`);
        }
      }

      const asked = run.seen.find((seen) => seen.route === Law.TOKEN_ROUTE);

      expect(JSON.parse(asked?.body ?? "{}").repositories).toEqual([
        drawn.wanted.repository.split("/")[1],
      ]);
    }),
  runs(20, 100),
);

// Plants: fall back to an empty key; put the login failure's message in the record.
// A PKCS#1 key is refused only in workerd (auth-app converts it on Node), so W1's Worker holds that class; here a key no runtime signs with.
it.effect.prop(
  "G8: with GITHUB_APP_KEY unset or empty, a GrantFailed key_missing after the decisions and no request; with a key that cannot sign, a GrantFailed login that shows no key text",
  {
    drawn: draw,
    absent: Law.pick(["unset", "empty"] as const),
    broken: Law.pick(["body", "text"] as const),
  },
  ({ drawn, absent, broken }) =>
    Effect.gen(function* () {
      const gives = Law.givesOf(drawn.wanted.actions);
      const asker = askerOf(drawn);
      const world = worldOf(drawn, allowed(drawn));
      const { GITHUB_APP_KEY: _, ...rest } = world.env;
      const missing = yield* World.ask(
        { ...world, env: absent === "unset" ? rest : { ...rest, GITHUB_APP_KEY: "" } },
        asker,
        drawn.wanted,
      );
      const tags = [...gives.map(() => "Decided"), "Decided", "GrantFailed"];

      expect(missing.status, missing.body).toBe(503);
      expectGrantRows(missing);
      expect(missing.records.map((record) => record._tag)).toEqual(tags);
      expect(missing.records.at(-1)).toMatchObject({ why: { reason: "key_missing" } });
      expect(missing.seen).toEqual([]);

      const bad = Law.unsignable(Law.keyAt(drawn.key).pkcs8, broken);
      const login = yield* World.ask(
        worldOf(drawn, allowed(drawn), { key: bad }),
        asker,
        drawn.wanted,
      );

      expect(login.status, login.body).toBe(502);
      expectGrantRows(login);
      expect(login.records.map((record) => record._tag)).toEqual(tags);
      expect(login.records.at(-1)).toMatchObject({ why: { reason: "login" } });
      expect(World.leaks(login, Law.windows(Law.pemBody(bad)))).toEqual([]);
    }),
  runs(10, 50),
);
