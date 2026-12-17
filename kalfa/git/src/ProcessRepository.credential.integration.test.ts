// The credential reaches git for one fetch, over HTTP (F28, ticket 1938 slice 2), on the real git binary. Real git, a real `sh` and real
// sockets, so this file runs only in CI's full run and in a cloud box, never on the laptop (the host's test config refuses it by name). The
// stand-in laws (F22, F24 to F26, ProcessFetch.credential.test.ts) hold what the adapter hands git; only here does git pass descriptor 3 down to
// the helper, ask the helper with the host, and drop the login on a redirect.
import * as NodeServices from "@effect/platform-node/NodeServices";
import { expect, it } from "@effect/vitest";
import { Effect, Option, Result, Schema, Stream } from "effect";
import * as FileSystem from "effect/FileSystem";
import { ChildProcess, ChildProcessSpawner } from "effect/process";

import {
  CREDENTIAL_CLASSES,
  credentialArb,
  credentialFrom,
  secretForms,
} from "./Credential.test-support.ts";
import * as Credentials from "./Credentials.ts";
import * as FetchTest from "./Fetch.test-support.ts";
import { refsModel, textureArb } from "./History.test-support.ts";
import * as HttpRemote from "./HttpRemote.test-support.ts";
import { HELPER } from "./internal/credential.ts";
import { git, processFetchSubject } from "./ProcessSeed.test-support.ts";
import * as Ref from "./Ref.ts";
import * as Remote from "./Remote.ts";
import type * as Repository from "./Repository.ts";
import * as RepositoryTest from "./RepositoryTest.test-support.ts";

const refNameFrom = (text: string): Ref.RefName => Schema.decodeUnknownSync(Ref.RefName)(text);

const settings = RepositoryTest.settings();

/** What a fetch answered or failed with, as a `Result`. */
type FetchAnswer = Result.Result<
  Effect.Success<ReturnType<Repository.Repository["Service"]["fetch"]>>,
  Effect.Error<ReturnType<Repository.Repository["Service"]["fetch"]>>
>;

/** The helper's own text without git's leading `!`, as git hands it to `sh -c` with the action as `$1`. */
const HELPER_SH = HELPER.slice(1);

/** What the helper printed when `sh` ran `script` with `fd3` on descriptor 3 and `stdin` as its input. */
const helperRun = (script: string, fd3: string, stdin: string) =>
  Effect.scoped(
    Effect.gen(function* () {
      const spawner = yield* ChildProcessSpawner.ChildProcessSpawner;
      const encoder = new TextEncoder();

      const handle = yield* spawner.spawn(
        ChildProcess.make("sh", ["-c", script], {
          extendEnv: true,
          stdin: Stream.make(encoder.encode(stdin)),
          additionalFds: { fd3: { type: "input", stream: Stream.make(encoder.encode(fd3)) } },
        }),
      );

      const [stdout] = yield* Effect.all(
        [
          Stream.mkString(Stream.decodeText(handle.stdout)),
          Stream.mkString(Stream.decodeText(handle.stderr)),
          handle.exitCode,
        ],
        { concurrency: 3 },
      );

      return stdout;
    }),
  ).pipe(Effect.orDie);

/** The helper run as git runs it: `sh -c '<helper> "$@"' <helper> <action>`. */
const asGit = (action: string) =>
  `exec sh -c '${HELPER_SH.replaceAll("'", `'\\''`)} "$@"' helper ${action}`;

const request = (protocol: string, host: string) =>
  `protocol=${protocol}\nhost=${host}\nwwwauth[]=Basic realm="x"\n\n`;

// Plant (F28): in `HELPER`, read with `read` and no `-r`, so a `\` in a value is lost and the login is refused; drop `IFS=`, so a leading space is lost; drop the host check, so the helper answers another port; answer
// every action, so `store` prints the credential; compare only the protocol, so the redirect target is asked and answered; wait for descriptor 3 to be read before the child may end, so the public fetch hangs to `TimedOut`;
// run the transfer in the repository, so the canary header arrives.
it.effect.prop(
  "F28 real git and a real sh over HTTP: a loopback server that asks Basic authentication for a drawn credential gives the remote's refs to a fetch that has the credential, and FetchFailed with neither value in its stderr to a fetch with none or with another password; a server that asks no login answers a fetch that has a credential; a redirect to another port carries no login and fails FetchFailed; keys of the repository's config that would add a header, a proxy, a helper or ask-pass change nothing; and the helper alone prints the two lines for a matching request and nothing for another host, another port, another protocol, store, erase or a second get",
  { texture: textureArb, drawn: credentialArb },
  ({ texture, drawn }) =>
    Effect.scoped(
      Effect.gen(function* () {
        expect(drawn.classes, "the credential reaches every class").toEqual(CREDENTIAL_CLASSES);
        const fs = yield* FileSystem.FileSystem;
        const carrier = FetchTest.fetchCarrier(texture);
        const scenario = carrier.scenarios.plain;
        const seeded = yield* processFetchSubject.seed(scenario.remote, scenario.local, settings);
        const [local = "", remote = ""] = seeded.hidden;
        const under = "refs/heads/main";

        const expected = refsModel(scenario.remote, under).map((ref) => ({
          name: ref.name,
          commit: seeded.remoteIds[ref.commit],
        }));

        const login = { username: drawn.username, password: drawn.password };
        const given = Option.some(credentialFrom(login));

        const elsewhere = Option.some(
          credentialFrom({ username: login.username, password: `${login.password}x` }),
        );

        const urlFor = (origin: string): Remote.Remote =>
          Remote.url(
            Schema.decodeUnknownSync(Remote.Url)(`${origin}${HttpRemote.REPOSITORY_PATH}`),
          );

        // The call, with a slot that answers `answer`, by a URL or by the name `origin` the repository's config gives.
        const fetched = (via: Remote.Remote, answer: Option.Option<Credentials.Credential>) =>
          Effect.gen(function* () {
            const slot = yield* FetchTest.recorder(answer);

            return yield* Effect.result(
              seeded.repository
                .fetch({ remote: via, under: refNameFrom(under) })
                .pipe(Effect.provide(slot.layer)),
            );
          });

        const expectAnswer = (place: string, result: FetchAnswer) =>
          Effect.gen(function* () {
            expect(Result.isSuccess(result), `${place}: the call answers`).toBe(true);

            if (Result.isSuccess(result)) {
              expect(
                result.success.map((ref) => ({ name: ref.name, commit: ref.commit })),
                `${place}: the remote's refs`,
              ).toEqual(expected);
              yield* FetchTest.readBack(seeded, scenario, refsModel(scenario.remote, under), place);
            }
          });

        const expectRefused = (place: string, result: FetchAnswer) => {
          expect(Result.isFailure(result), `${place}: the call fails`).toBe(true);

          if (Result.isFailure(result)) {
            expect(Schema.is(Remote.FetchFailed)(result.failure), `${place}: FetchFailed`).toBe(
              true,
            );

            const text = [
              String(result.failure),
              JSON.stringify(result.failure),
              Object.values(result.failure).join("\n"),
            ].join("\n");

            for (const secret of [login.username, login.password, `${login.password}x`]) {
              for (const form of secretForms(secret)) {
                expect(
                  text.includes(form),
                  `${place}: no value of the failure holds ${JSON.stringify(form)}`,
                ).toBe(false);
              }
            }
          }
        };

        // The remote asks for the login, and a fetch that has it, by URL and by name, answers the remote's refs.
        const asking = yield* HttpRemote.serving(remote, login);
        const asked = urlFor(asking.origin);
        yield* expectAnswer("a login, by URL", yield* fetched(asked, given));
        yield* git(local, [
          "config",
          "remote.origin.url",
          `${asking.origin}${HttpRemote.REPOSITORY_PATH}`,
        ]);
        yield* expectAnswer("a login, by name", yield* fetched(seeded.named, given));

        // No credential, and another password: the remote refuses, and no value is in what the call says.
        expectRefused("no credential", yield* fetched(asked, Option.none()));
        expectRefused("another password", yield* fetched(asked, elsewhere));

        // (w) the remote asks no login: a fetch that has a credential answers, with descriptor 3 never read.
        const open = yield* HttpRemote.serving(remote, undefined);
        yield* expectAnswer(
          "a remote that asks no login",
          yield* fetched(urlFor(open.origin), given),
        );

        // (r) a redirect to another port: the second server asks for the login and sees none.
        const target = yield* HttpRemote.serving(remote, login);
        const redirect = yield* HttpRemote.redirecting(target.origin);
        expectRefused("a redirect to another port", yield* fetched(urlFor(redirect.origin), given));
        const reached = yield* target.seen;
        expect(reached.length, "the redirect target was reached").toBeGreaterThan(0);
        expect(
          reached.filter((each) => each.headers["authorization"] !== undefined),
          "the redirect target saw no login",
        ).toEqual([]);

        // (t) keys of the repository's config that would add a header, route through a proxy, run a helper or ask a program: none acts.
        const proxy = yield* HttpRemote.counting;
        const checked = yield* HttpRemote.serving(remote, login);
        const tools = yield* fs.makeTempDirectoryScoped();
        const markers = yield* fs.makeTempDirectoryScoped();
        const askpass = `${tools}/askpass`;
        yield* fs.writeFileString(askpass, `#!/bin/sh\ntouch "${markers}/askpass"\necho x\n`, {
          mode: 0o755,
        });
        const canary = `canary-${drawn.classes.length}-${Math.abs(login.username.length - login.password.length)}`;

        for (const prefix of ["http", `http.${checked.origin}/`]) {
          yield* git(local, ["config", `${prefix}.extraHeader`, `X-Canary: ${canary}`]);
          yield* git(local, ["config", `${prefix}.proxy`, proxy.origin]);
          yield* git(local, ["config", `${prefix}.sslVerify`, "false"]);
        }

        yield* git(local, [
          "config",
          "credential.helper",
          `!touch "${markers}/helper"; echo password=wrong`,
        ]);
        yield* git(local, ["config", "core.askPass", askpass]);
        yield* expectAnswer(
          "the config's ways in, by URL",
          yield* fetched(urlFor(checked.origin), given),
        );
        yield* git(local, [
          "config",
          "remote.origin.url",
          `${checked.origin}${HttpRemote.REPOSITORY_PATH}`,
        ]);
        yield* expectAnswer("the config's ways in, by name", yield* fetched(seeded.named, given));

        expect(
          (yield* checked.seen).filter((each) => each.headers["x-canary"] !== undefined),
          "no request carried the canary header",
        ).toEqual([]);
        expect(yield* proxy.seen, "nothing reached the proxy").toEqual([]);
        expect(yield* fs.readDirectory(markers), "no helper or ask-pass of the config ran").toEqual(
          [],
        );

        // The helper alone, under `sh`, as git runs it.
        const lines = `username=${login.username}\npassword=${login.password}\n`;
        const bytes = (protocol: string, host: string) => `${protocol}\n${host}\n${lines}`;
        const host = "example.test:8443";

        expect(
          yield* helperRun(asGit("get"), bytes("https", host), request("https", host)),
          "a matching request gets the two lines, byte for byte",
        ).toBe(lines);

        for (const [label, protocol, other] of [
          ["another host", "https", "other.test:8443"],
          ["the same host and another port", "https", "example.test:8444"],
          ["another protocol", "http", host],
        ] as const) {
          expect(
            yield* helperRun(asGit("get"), bytes("https", host), request(protocol, other)),
            `(h) ${label}: nothing`,
          ).toBe("");
        }

        for (const action of ["store", "erase"]) {
          expect(
            yield* helperRun(asGit(action), bytes("https", host), request("https", host)),
            `(a) ${action} alone prints nothing`,
          ).toBe("");
        }

        // After a get that drained descriptor 3: store, erase and a second get print nothing.
        const again = ["get", "store", "erase", "get"]
          .map((action) => `printf '%s' "$REQUEST" | { ${HELPER_SH} ${action}; }; echo --`)
          .join("\n");

        const script = `REQUEST='${request("https", host).replaceAll("'", `'\\''`)}'\n${again}\n`;

        expect(
          yield* helperRun(script, bytes("https", host), ""),
          "(a) after a get, store, erase and another get print nothing",
        ).toBe(`${lines}--\n--\n--\n--\n`);
      }).pipe(Effect.orDie),
    ).pipe(Effect.provide(NodeServices.layer)),
  { arbitrary: { runs: 5, seed: 119120 }, timeout: 1_800_000 },
);
