// Z1, `ssh-keygen` takes a sheet's key: the seed of drawn words, written as an `openssh-key-v1` file in a temp folder, loads in OpenSSH as the very key
// `Sheet.signer` gives, signs with `ssh-keygen -Y sign`, and the signature checks under `ssh-keygen -Y verify` and under Identity's strict verify. It starts a
// real process and writes to disk, so it runs by `test:integration`, which the scheduled full run calls. With no `ssh-keygen` on the machine it fails loudly,
// never skips. Z2 in `Sheet.test.ts` is its stand-in on every pull request.
import { spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { expect, it } from "@effect/vitest";
import { Effect, Result, Schema } from "effect";

import { verifies } from "./internal/ed25519.ts";
import { SEED, utf8 } from "./Keys.test-support.ts";
import {
  derivations,
  keyBytes,
  nodeSeed,
  opensshPrivate,
  publicLine,
  readSshsig,
  sshsigData,
  typed,
  wordsOf,
} from "./Sheet.test-support.ts";
import * as Sheet from "./Sheet.ts";

/** A fresh temp folder, removed when the law's scope closes. */
const folder = Effect.acquireRelease(
  Effect.sync(() => mkdtempSync(join(tmpdir(), "kalfa-sheet-"))),
  (home) => Effect.sync(() => rmSync(home, { recursive: true, force: true })),
);

const keygen = (args: ReadonlyArray<string>, input?: string) =>
  Effect.sync(() => {
    const run = spawnSync("ssh-keygen", args, { input, encoding: "utf8" });

    if (run.error !== undefined) {
      throw new Error(`Z1 needs ssh-keygen and it did not run: ${run.error.message}`);
    }

    return run;
  });

const NAMESPACES = ["kalfa-identity-test", "file", "fabrika-client"];

// Z1. Plant: any plant of W2 (the key ssh-keygen loads is not the key Sheet.signer gives).
it.effect.prop(
  "Z1 ssh-keygen: the seed of drawn words, written as an openssh-key-v1 file, loads as the key Sheet.signer gives, ssh-keygen -Y sign signs a drawn message with it, and both ssh-keygen -Y verify and Identity's strict verify over SSHSIG's signed data accept the signature",
  { drawn: derivations },
  ({ drawn }) =>
    Effect.scoped(
      Effect.gen(function* () {
        const home = yield* folder;
        const label = Schema.decodeSync(Sheet.Label)(drawn.label);
        const signer = Sheet.signer(typed(wordsOf(drawn.entropy)), label);

        if (Result.isFailure(signer)) {
          return expect.fail(`the words were refused: ${signer.failure.reason}`);
        }

        const key = keyBytes(signer.success.key);
        const namespace = NAMESPACES[drawn.at % NAMESPACES.length] ?? "file";
        const keyFile = join(home, "sheet");
        writeFileSync(keyFile, opensshPrivate(nodeSeed(drawn.entropy, drawn.label), key), {
          mode: 0o600,
        });

        const loaded = yield* keygen(["-y", "-f", keyFile]);

        expect(loaded.status, loaded.stderr).toBe(0);
        expect(
          loaded.stdout.trim().split(" ").slice(0, 2).join(" "),
          "ssh-keygen loads the sheet's key",
        ).toBe(publicLine(key));

        const message = join(home, "message");
        const body = Buffer.from(drawn.message).toString("base64");
        writeFileSync(message, body);

        const signed = yield* keygen(["-Y", "sign", "-f", keyFile, "-n", namespace, message]);

        expect(signed.status, signed.stderr).toBe(0);

        const armored = readFileSync(`${message}.sig`, "utf8");
        const allowed = join(home, "allowed");
        writeFileSync(allowed, `sheet@kalfa.test ${publicLine(key)}\n`);

        const checked = yield* keygen(
          [
            "-Y",
            "verify",
            "-f",
            allowed,
            "-I",
            "sheet@kalfa.test",
            "-n",
            namespace,
            "-s",
            `${message}.sig`,
          ],
          body,
        );

        expect(checked.status, checked.stderr).toBe(0);

        const saved = readSshsig(armored);

        expect(
          verifies(saved.signature, sshsigData(namespace, "sha512", utf8(body)), key),
          "Identity's verify",
        ).toBe(true);
      }),
    ),
  { arbitrary: { runs: 3, seed: SEED } },
);
