// What a person does on the approval page in a real Chrome, for the laws about a second page beside it.
import { expect } from "@effect/vitest";
import { Change } from "@kalfa/identity";
import { Effect } from "effect";
import type { Page } from "playwright";

import { challengeOf } from "./Approval.test-support.ts";
import { count, granted, type House, request } from "./Passkey.test-support.ts";

/** Adds this person's passkey on the project's page, with the code the page shows. */
export const addPasskey = Effect.fnUntraced(function* (h: House, page: Page) {
  const add = yield* h.ask(h.mine, { _tag: "addPasskey", request });
  if (add._tag !== "addPage") return expect.fail("no page");
  yield* Effect.promise(() => page.goto(add.link));
  yield* Effect.promise(() =>
    page.getByRole("button", { name: "Add passkey", exact: true }).click(),
  );
  const code = yield* Effect.promise(() => page.locator(".code").innerText());
  const made = yield* h.ask(h.mine, { _tag: "newPasskey", request, code });
  if (made._tag !== "registered") return expect.fail("not registered: " + made._tag);
  const { key, passkey } = made;
  const grant = (project: typeof h.f.project) =>
    Change.Granted.make({ project, kind: "passkey", key, passkey });
  yield* h.ask(h.mine, { _tag: "grantPasskey", signed: yield* granted(h, { granted: grant }) });
  yield* count(h, 1);
});

/** The person's passkey signs the project's own request, on whatever page is open. */
export const signHere = (
  page: Page,
  view: {
    readonly stream: string;
    readonly id: string;
    readonly body: string;
    readonly credentials: readonly string[];
  },
) =>
  Effect.promise(() =>
    page.evaluate(
      async ({ challenge, id }) => {
        const bytes = (text: string) =>
          Uint8Array.from(atob(text.replaceAll("-", "+").replaceAll("_", "/")), (char) =>
            char.charCodeAt(0),
          );
        const text = (value: ArrayBuffer) =>
          btoa(String.fromCharCode(...new Uint8Array(value)))
            .replaceAll("+", "-")
            .replaceAll("/", "_")
            .replaceAll("=", "");
        const got = (await navigator.credentials.get({
          publicKey: {
            challenge: bytes(challenge),
            rpId: "mini.local",
            userVerification: "required",
            allowCredentials: [{ type: "public-key", id: bytes(id) }],
          },
        })) as PublicKeyCredential;
        const answer = got.response as AuthenticatorAssertionResponse;
        return {
          credential: text(got.rawId),
          authenticatorData: text(answer.authenticatorData),
          clientDataJSON: text(answer.clientDataJSON),
          signature: text(answer.signature),
        };
      },
      { challenge: challengeOf(view.stream, view.id, view.body), id: view.credentials[0]! },
    ),
  );
