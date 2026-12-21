import { expect, it } from "@effect/vitest";
import { Change, ProjectId, SignIn, Signed } from "@kalfa/identity";
import { Version } from "@kalfa/secrets";
import { Effect, Result, Schema } from "effect";

import { authority, laptop, room } from "./Project.test-support.ts";
import { parseFile } from "./ProjectFile.ts";
import { draws, depth } from "./Tree.test-support.ts";

it.effect.prop(
  "P1 only a complete public project file imports",
  draws,
  (draw) =>
    Effect.gen(function* () {
      const ca = yield* authority();
      const host = "mini-" + draw.id + ".local";
      const file = {
        version: 1,
        name: "demo " + draw.word,
        project: "p" + draw.id,
        address: "wss://" + host + ":4191/",
        ca,
      };
      const parse = (value: unknown) => parseFile(JSON.stringify(value));
      expect(yield* parse(file)).toEqual(file);
      const changes = [
        ...Object.keys(file).map((k) => ({ [k]: undefined })),
        { version: 2 },
        { name: "" },
        { name: "\x1bhost" },
        { name: "a\nb" },
        { name: "x\u202ey" },
        { project: "../" },
        { secret: "x" },
        { tls: false },
        ...[
          "ws://" + host + ":1/",
          "wss://remote.com:8/",
          "wss://127.0.0.1:8/",
          "wss://user@" + host + ":8/",
          "wss://" + host + ":0/",
          "wss://" + host + ":65536/",
          "wss://" + host + "/",
          ...["?", "?x", "#abc", "key", "../", "\\x"].map((e) => file.address + e),
        ].map((address) => ({ address })),
        ...[
          "bad",
          ca + ca,
          ca + "other",
          yield* authority(false),
          yield* authority(true, true),
        ].map((ca) => ({ ca })),
      ];
      for (const change of changes)
        expect(Result.isFailure(yield* Effect.result(parse({ ...file, ...change })))).toBe(true);
      expect((yield* Effect.flip(parseFile("{"))).reason).toBe("file");
    }),
  depth,
);

it.effect.prop(
  "P2 preparation resumes one signed grant and checks the current member after every submit",
  draws,
  (draw) =>
    Effect.gen(function* () {
      const { f, a, b, host, prepared, second } = yield* room(draw);
      const { project, member, other } = f;
      const copy = yield* laptop(member);
      expect((yield* Effect.flip(copy.home.saved)).reason).toBe("access");
      const denied = yield* copy.restart(f.owner);
      expect(Result.isFailure(yield* Effect.result(denied.prepare(project, member, other)))).toBe(
        true,
      );
      const interrupted = yield* laptop(member);
      let attempts = 0;
      const stop = {
        ...other,
        sign: () =>
          Effect.sync(() => {
            attempts++;
          }).pipe(Effect.andThen(Effect.fail("lost"))),
      };
      yield* Effect.flip(interrupted.home.prepare(project, member, stop));
      expect(attempts).toBe(1);
      const fresh = yield* interrupted.restart();
      const pair = yield* Effect.all(
        [fresh.prepare(project, member, other), fresh.prepare(project, member, other)],
        { concurrency: 2 },
      );
      expect(pair[0]).toEqual(pair[1]);
      const home = yield* a.restart();
      expect(yield* home.prepare(project, member, stop)).toEqual(prepared);
      expect(attempts).toBe(1);
      for (const invalid of [
        home.prepare(project, member, f.device),
        home.prepare(project, f.owner, other),
        home.prepare(ProjectId.make(project + "x"), member, other),
      ])
        yield* Effect.flip(invalid);
      const wrong = yield* Signed.make(
        Change.Granted.make({ project, key: prepared.key, kind: "computer" }),
        f.device,
      );
      for (const input of [
        { ...prepared, human: f.owner },
        { ...prepared, key: second.key },
        { ...prepared, grant: Schema.encodeSync(Signed.Json)(wrong) },
      ])
        yield* Effect.flip(host.register(input));
      const first = yield* host.register(prepared);
      expect(yield* host.register(prepared)).toEqual(first);
      yield* host.register(second);
      const challenge = SignIn.fromBytes(new Uint8Array(32));
      yield* Effect.flip(
        SignIn.prove(project, challenge, yield* (yield* a.restart(f.owner)).signer(prepared)),
      );
      const changed = yield* a.restart(member, {
        ...a.secrets,
        sign: (...args) =>
          a.secrets
            .sign(...args)
            .pipe(Effect.map((x) => ({ ...x, version: Version.make("other") }))),
      });
      expect(
        Result.isFailure(
          yield* Effect.result(SignIn.prove(project, challenge, yield* changed.signer(prepared))),
        ),
      ).toBe(true);
      const proof = yield* SignIn.prove(project, challenge, yield* home.signer(prepared));
      expect(proof.key === prepared.key).toBe(true);
      yield* Effect.flip(b.home.signer(prepared));
      yield* f.submit(Change.Revoked.make({ project, key: prepared.key }), other);
      expect(Result.isFailure(yield* Effect.result(host.register(prepared)))).toBe(true);
      expect(yield* host.register(second)).toBeDefined();
    }).pipe(Effect.scoped),
  depth,
);
