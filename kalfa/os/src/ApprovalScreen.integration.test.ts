// What a person sees and what they sign (ticket 4199): the page's own script in a real Chrome, at the project's own mount.
import { expect, it } from "@effect/vitest";
import { Effect } from "effect";
import type { Page } from "playwright";

import { offer, scene } from "./Approval.test-support.ts";
import {
  authenticator,
  browser,
  certificates,
  serve,
  skipped,
  visit,
} from "./Browser.test-support.ts";
import { delivery } from "./node.test-support.ts";
import { count, granted, house, request } from "./Passkey.test-support.ts";
import { mounted } from "./ProjectTLS.ts";

const bytes = 65_536;
const local = Effect.gen(function* () {
  const tls = yield* certificates("mini.local");
  const { port, server } = yield* serve(tls);
  const chrome = yield* browser({ trusted: [tls.ca], hosts: ["mini.local"] });
  const policy = { origin: `https://mini.local:${port}`, rpId: "mini.local" };
  return { server, chrome, policy };
});
const button = (page: Page, name: string) => page.getByRole("button", { name, exact: true });
const heading = (page: Page, name: string) =>
  Effect.promise(() => page.getByRole("heading", { name, exact: true }).waitFor());
const exact = (page: Page) =>
  Effect.promise(async () => {
    await page.getByText("Show exactly what you sign", { exact: true }).click();
    return page.locator("pre").innerText();
  });

// Plants: show another text than the signed one; refuse a key that says more than its public key; say that the browser
// gave no passkey when the post failed; say nothing when the browser gave none.
it.live(
  "B1 scenario (Linux only): a built-in key and a security key are each added and approve exactly the text the page shows, over a network that fails once",
  (context) =>
    Effect.gen(function* () {
      if (process.platform !== "linux") return context.skip(skipped);
      const { server, chrome, policy } = yield* local;
      const h = yield* house({ id: 1, word: 1, order: true }, { policy });
      const { pages } = h.project.now;
      if (!pages) return expect.fail("no pages");
      server.on("request", yield* mounted({ policy, pages, bytes }));
      for (const [index, from] of [h.mine, h.theirs].entries()) {
        const kind = index ? "security key" : "built in";
        const add = yield* h.ask(from, { _tag: "addPasskey", request });
        if (add._tag !== "addPage") return expect.fail("no page to add");
        const { page } = yield* visit(chrome, policy.origin);
        const finger = yield* authenticator(page, kind);
        yield* Effect.promise(() => page.goto(add.link));
        yield* Effect.promise(() => button(page, "Add passkey").click());
        yield* heading(page, "Type this code in your terminal");
        const code = yield* Effect.promise(() => page.locator(".code").innerText());
        const made = yield* h.ask(from, { _tag: "newPasskey", request, code });
        if (made._tag !== "registered") return expect.fail(kind + ": " + made._tag);
        const { key, passkey } = made;
        const change = (project: typeof h.f.project) =>
          ({ _tag: "granted", project, kind: "passkey", key, passkey }) as const;
        const signed = yield* granted(h, { granted: change }, from.device);
        yield* h.ask(from, { _tag: "grantPasskey", signed });
        yield* count(h, index + 1);

        const check = yield* h.ask(from, { _tag: "checkPasskey", request: delivery("r2") });
        if (check._tag !== "checkPage") return expect.fail("no page");
        yield* Effect.promise(() => page.goto(check.link));
        yield* heading(page, "Check your passkey?");
        const shown = yield* exact(page);
        const note = page.getByText("Your browser gave no passkey. Try again.", { exact: true });
        const approve = button(page, "Approve with passkey");
        // A virtual security key blocks its sensor after one wrong finger, so only the built-in key gets one.
        if (kind === "built in") {
          yield* finger.verified(false);
          yield* Effect.promise(async () => {
            await approve.click();
            await note.waitFor();
          });
          yield* finger.verified(true);
        }
        const seen: boolean[] = [];
        yield* Effect.promise(() =>
          page.route("**/approve/answer", async (route) => {
            if (seen.length === 2) return route.continue();
            seen.push(await note.isVisible());
            await route.abort();
          }),
        );
        yield* Effect.promise(() => approve.click());
        yield* heading(page, "Approved");
        expect(seen).toEqual([false, false]);
        const row = (yield* h.checks).at(-1)?.body as { readonly request: string };
        // The project checked the signature against its own body, which is this one.
        expect(shown).toBe(JSON.stringify({ project: h.f.project, request: row.request }));
        yield* Effect.promise(() => page.close());
      }
      expect(yield* h.checks).toHaveLength(2);
    }).pipe(Effect.scoped),
);

// Plants: show control characters as they are; set a text as markup.
it.live(
  "B1 scenario (Linux only): the page shows markup as text, and a control or direction character as a mark, in its words and in the exact request",
  (context) =>
    Effect.gen(function* () {
      if (process.platform !== "linux") return context.skip(skipped);
      const { server, chrome, policy } = yield* local;
      const draw = { id: 1, word: 1, order: true, kind: "restart", n: 3 } as const;
      const texts = { a: "<b>x</b>\u202eb", b: "\u001b[31mred\u2066\u200b" };
      const s = yield* scene({ ...draw, ...texts }, policy);
      const { service, pages } = yield* s.start(policy, "tra\u202ecker");
      server.on("request", yield* mounted({ policy, pages, bytes }));
      const opened = yield* service.open(s.ask(s.people[0].human, "r1"));
      const { page } = yield* visit(chrome, opened.link);
      yield* heading(page, "Retry restart?");
      const text = yield* Effect.promise(() => page.locator("main").innerText());
      expect(text).toContain("tra⟨U+202E⟩cker");
      expect(text).toContain("<b>x</b>⟨U+202E⟩b");
      expect(text).toContain("⟨U+001B⟩[31mred⟨U+2066⟩⟨U+200B⟩");
      const shown = yield* exact(page);
      expect(shown).not.toMatch(/[\p{C}\p{Zl}\p{Zp}]/u);
      const plain = shown.replaceAll(/⟨U\+([0-9A-F]+)⟩/gu, (_, code: string) =>
        String.fromCodePoint(Number.parseInt(code, 16)),
      );
      expect(JSON.parse(plain)).toEqual(offer({ ...draw, ...texts }, s.f.project, "r1"));
    }).pipe(Effect.scoped),
);
