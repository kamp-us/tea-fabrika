import { readFileSync } from "node:fs";

import { expect, it } from "@effect/vitest";
import { Effect } from "effect";

import { CLOSE_PULL_ROUTE, POST_PULL_ROUTE, pullAnswers } from "./github-answers.test-support.ts";
import * as World from "./grant-world.test-support.ts";
import * as Law from "./laws.test-support.ts";
import { STREAM } from "./Record.ts";
import * as Settings from "./Settings.ts";

const owner = { name: "owner", binding: Law.bindingOf("owner"), token: "synthetic-settings-owner" };
const visitor = {
  name: "settings-visitor",
  binding: Law.bindingOf("settings-visitor"),
  token: "synthetic-settings-visitor",
};
const pull = {
  repository: "kamp-us/tea-fabrika",
  source: "Work/settings-proof",
  target: "main",
  number: 2669,
};
const token = "ghs_synthetic_settings";
const inputs = (repository: string) =>
  [
    {
      _tag: "OpenChangeRequest",
      repository,
      source: pull.source,
      target: pull.target,
      title: "Synthetic draft",
    },
    {
      _tag: "CloseChangeRequest",
      on: { repository, number: pull.number },
      note: "Synthetic close note",
    },
  ] as const;

const setup = Effect.fnUntraced(function* () {
  const tracked = readFileSync(new URL("../.fabrikalfa/fabrikalfa.toml", import.meta.url), "utf8");
  const file = `${tracked}\n[[askers]]\nname = "${visitor.name}"\ntoken-sha256 = "${visitor.binding}"\n`;
  const { id: appId } = yield* Settings.group.pipe(Effect.provide(Law.settingsLayer(file)));
  let keyReads = 0;
  const world: World.World = {
    file,
    env: {
      [Law.DIGEST_BINDING]: Law.DIGEST_KEY,
      [owner.binding]: Law.sha256(owner.token),
      [visitor.binding]: Law.sha256(visitor.token),
      get GITHUB_APP_KEY() {
        keyReads++;
        return Law.keyAt(0).pkcs8;
      },
    },
    answers: [
      ...Law.answers({
        appId,
        repository: pull.repository,
        installationToken: token,
        host: "good",
      }),
      ...pullAnswers(pull),
    ],
  };
  const send = (input: unknown, bearer?: string) =>
    World.send(world, {
      method: "POST",
      body: JSON.stringify(Law.identified(input)),
      ...(bearer === undefined ? {} : { authorization: `Bearer ${bearer}` }),
    });
  return { send, keyReads: () => keyReads };
});

const decisions = (asker: string, repository: string, result: "allowed" | "refused") =>
  ["open", "close"].map((permission) => ({
    _tag: "Decided",
    asker,
    for: { subject: `asker:${asker}`, permission, object: `repository:${repository}` },
    result,
  }));

it.effect("scenario: tracked settings let the owner open and close on the named repository", () =>
  Effect.gen(function* () {
    const { send, keyReads } = yield* setup();
    const [openAsk, closeAsk] = inputs(pull.repository);
    const open = yield* send(openAsk, owner.token);
    const close = yield* send(closeAsk, owner.token);
    expect([open.status, close.status], "open and close").toEqual([200, 200]);
    for (const [run, route] of [
      [open, POST_PULL_ROUTE],
      [close, CLOSE_PULL_ROUTE],
    ] as const) {
      expect(run.records.slice(0, 2)).toMatchObject(
        decisions(owner.name, pull.repository, "allowed"),
      );
      expect(run.seen).toContainEqual(expect.objectContaining({ route, token }));
    }
    expect(keyReads()).toBeGreaterThan(0);
  }),
);

it.effect(
  "scenario: tracked settings refuse a visitor and a different repository before key or host access",
  () =>
    Effect.gen(function* () {
      const { send, keyReads } = yield* setup();
      for (const [asker, repository] of [
        [visitor, pull.repository],
        [owner, "kamp-us/other"],
      ] as const) {
        for (const input of inputs(repository)) {
          const run = yield* send(input, asker.token);
          expect(run.status, `${asker.name} ${input._tag} on ${repository}`).toBe(403);
          expect(run.entries.map(({ stream, type }) => [stream, type])).toEqual([
            [expect.stringContaining("fabrikalfa/requests/"), "Requested"],
            [STREAM, "Decided"],
            [STREAM, "Decided"],
            [expect.stringContaining("fabrikalfa/requests/"), "Answered"],
          ]);
          expect(run.records).toMatchObject(decisions(asker.name, repository, "refused"));
          expect(run.seen).toEqual([]);
          expect(keyReads()).toBe(0);
        }
      }
    }),
);

it.effect(
  "scenario: missing and unknown bearers stop both asks without records or host traffic",
  () =>
    Effect.gen(function* () {
      const { send, keyReads } = yield* setup();
      for (const input of inputs(pull.repository)) {
        for (const bearer of [undefined, "synthetic-unknown-settings-bearer"]) {
          const run = yield* send(input, bearer);
          expect(run.status, input._tag).toBe(401);
          expect(run.entries).toEqual([]);
          expect(run.seen).toEqual([]);
          expect(keyReads()).toBe(0);
        }
      }
    }),
);
