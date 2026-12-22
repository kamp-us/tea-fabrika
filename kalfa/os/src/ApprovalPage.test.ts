// The door of the approval page, as any browser on the network may knock on it.
import { readFileSync } from "node:fs";
import { createServer, request as send } from "node:http";
import { duplexPair } from "node:stream";
import { text } from "node:stream/consumers";

import { expect, it } from "@effect/vitest";
import type { Presence } from "@kalfa/identity";
import { Revision } from "@kalfa/ledger";
import { runsFor } from "@kalfa/quality/vitest";
import {
  Arbitrary,
  ConfigProvider,
  Deferred,
  Effect,
  Logger,
  Redacted,
  References,
  Schema,
  type Scope,
  Stream,
  Tracer,
} from "effect";
import { HttpEffect, type HttpServerRequest } from "effect/http";
import { TestClock } from "effect/testing";

import { challengeOf, passkey, policies } from "./Approval.test-support.ts";
import type { View } from "./Approval.ts";
import { approvalPage, untraced } from "./ApprovalPage.ts";
import { css } from "./ApprovalScreen.ts";
import { projectHost } from "./Gateway.ts";
import { policyOf } from "./HostSettings.ts";
import { delivery } from "./node.test-support.ts";
import { count, granted, type House, house, request } from "./Passkey.test-support.ts";
import { mounted, projectService } from "./ProjectTLS.ts";
import { id } from "./Send.test-support.ts";
import { plainLedger } from "./SignedChange.test-support.ts";
import { draws, fixture } from "./Tree.test-support.ts";

const depth = { arbitrary: { runs: runsFor({ fast: 4, full: 8 }) } };
const bytes = 2000;
const next = delivery("r2");
const draw = {
  draw: Arbitrary.all(draws),
  policy: Arbitrary.schema(Schema.Literals([0, 1])),
};

/** A browser on the network, which sends exactly the headers it is told to. */
const browser = Effect.fnUntraced(function* (h: House, policy: Presence.Policy) {
  const { pages } = h.project.now;
  if (!pages) return expect.fail("no pages");
  const handler = HttpEffect.toWebHandlerWith<
    never,
    HttpServerRequest.HttpServerRequest | Scope.Scope
  >(yield* untraced(Effect.context<never>()))(approvalPage({ policy, pages, bytes }));
  const { host } = new URL(policy.origin);
  const good = { host, origin: policy.origin, "content-type": "application/json" };
  const send = (path: string, init: RequestInit, headers: Record<string, string>) =>
    Effect.promise(() => handler(new Request(policy.origin + path, { ...init, headers })));
  const get = (path: string, headers: Record<string, string> = { host }) =>
    send(path, { method: "GET" }, headers);
  const post = (path: string, body: string, headers: Record<string, string> = good) =>
    send("/approve/" + path, { method: "POST", body }, headers);
  const json = (response: Response) =>
    Effect.promise(async () => JSON.parse(await response.text()) as Record<string, unknown>);
  return { get, post, json, good };
});
/** The same browser at the project's own mount: Node's HTTP over a pair of streams, with no port. */
const wired = Effect.fnUntraced(function* (h: House, policy: Presence.Policy) {
  const { pages } = h.project.now;
  if (!pages) return expect.fail("no pages");
  const server = createServer(yield* mounted({ policy, pages, bytes }));
  yield* Effect.addFinalizer(() => Effect.sync(() => server.closeAllConnections()));
  const { host } = new URL(policy.origin);
  const good = { host, origin: policy.origin, "content-type": "application/json" };
  const post = (path: string, body: string, headers: Record<string, string> = good) =>
    Effect.promise(
      () =>
        new Promise<Record<string, unknown>>((resume, reject) => {
          const [near, far] = duplexPair();
          server.emit("connection", far);
          const sent = send(
            { method: "POST", path: "/approve/" + path, headers, createConnection: () => near },
            (response) => {
              text(response).then((body) => resume(JSON.parse(body)), reject);
            },
          );
          sent.on("error", reject);
          sent.end(body);
        }),
    );
  return { post, good };
});
/** A person's passkey, and one page that asks for it. */
const asked = Effect.fnUntraced(function* (h: House) {
  const key = passkey();
  yield* h.submit(key.granted(h.f.project), h.mine.device);
  const page = yield* h.ask(h.mine, { _tag: "checkPasskey", request });
  if (page._tag !== "checkPage") return expect.fail("no page");
  return { key, page, link: page.link.split("#")[1] ?? "" };
});
const sign = (view: View, key: ReturnType<typeof passkey>, policy: Presence.Policy) =>
  view.kind === "approve"
    ? JSON.stringify(key.approve(challengeOf(view.stream, view.id, view.body), policy))
    : expect.fail("not an approval");
const drop = (headers: Record<string, string>, name: string) =>
  Object.fromEntries(Object.entries(headers).filter(([key]) => key !== name));

// Plants, one each: skip the check of the host, the origin, the type, the tab's secret, the size, or a used link; say
// the project's name on the fixed page.
it.effect.prop(
  "W1 the door takes a post only from its own page, and a refused one changes nothing and learns nothing",
  draw,
  ({ draw, policy: at }) =>
    Effect.gen(function* () {
      const policy = policies[at]!;
      const h = yield* house(draw, { policy, name: "tracker" });
      const { key, link, page } = yield* asked(h);
      const { get, post, json, good } = yield* browser(h, policy);
      const secrets = ["tracker", `"${h.f.project}"`, `"${h.f.member}"`, page.code, "os/passkey"];
      const quiet = (response: Response, why: string) =>
        Effect.promise(async () => {
          const text = await response.text();
          for (const secret of secrets) expect(text, why).not.toContain(secret);
        });
      const { hostname } = new URL(policy.origin);
      const flaws: Record<string, (headers: Record<string, string>) => Record<string, string>> = {
        "no origin": (headers) => drop(headers, "origin"),
        "another site": (headers) => ({ ...headers, origin: "https://evil.example" }),
        "another port": (headers) => ({ ...headers, origin: `https://${hostname}:9999` }),
        "a name under it": (headers) => ({
          ...headers,
          origin: policy.origin.replace("//", "//x."),
        }),
        "a framed page": (headers) => ({ ...headers, origin: "null" }),
        "another host": (headers) => ({ ...headers, host: "evil.example" }),
        "no host": (headers) => drop(headers, "host"),
        "a form": (headers) => ({ ...headers, "content-type": "text/plain" }),
        "no type": (headers) => drop(headers, "content-type"),
      };
      // A page that nobody has opened yet has no secret, and a post without one must not find it.
      const unopened = yield* h.ask(h.mine, { _tag: "checkPasskey", request: next });
      expect(unopened._tag).toBe("checkPage");
      const laptop = yield* h.open(h.mine);
      const refuse = Effect.fnUntraced(function* (
        path: string,
        body: string,
        headers: Record<string, string>,
        why: string,
      ) {
        const response = yield* post(path, body, headers);
        expect(response.status, why).toBeGreaterThanOrEqual(400);
        yield* quiet(response, why);
        for (const each of [request, next])
          expect(yield* laptop.exchange({ _tag: "lookPasskey", request: each }), why).toEqual({
            _tag: "waiting",
          });
      });
      const trade = JSON.stringify({ link });
      for (const [why, flaw] of Object.entries(flaws))
        yield* refuse("claim", trade, flaw(good), "claim: " + why);
      yield* refuse("claim", trade.padEnd(bytes + 1), good, "claim: too large");
      yield* refuse("claim", "{", good, "claim: no JSON");
      yield* refuse("claim", JSON.stringify({ link: link.slice(1) }), good, "claim: another link");

      const first = yield* json(yield* post("claim", trade));
      expect(first).toMatchObject({ _tag: "view", view: { name: "tracker", code: page.code } });
      const view = first["view"] as View;
      const mine = { ...good, "x-approval-tab": String(first["tab"]) };
      const again = yield* post("claim", trade);
      yield* quiet(again.clone(), "used");
      expect(yield* json(again)).toEqual({ _tag: "used" });

      const signed = sign(view, key, policy);
      for (const [path, body] of [
        ["answer", signed],
        ["decline", "{}"],
        ["view", "{}"],
        ["stay", "{}"],
      ] as const) {
        for (const [why, flaw] of Object.entries(flaws))
          yield* refuse(path, body, flaw(mine), path + ": " + why);
        yield* refuse(path, body, good, path + ": no secret");
        yield* refuse(path, body, { ...mine, "x-approval-tab": link }, path + ": the link instead");
        yield* refuse(path, body.padEnd(bytes + 1), mine, path + ": too large");
      }
      yield* refuse("answer", "[]", mine, "answer: no answer at all");
      yield* refuse("other", "{}", mine, "another path");

      // What anyone gets who only looks.
      const text = (path: string) =>
        Effect.flatMap(get(path), (response) => Effect.promise(() => response.text()));
      const fixed = yield* text("/");
      expect(fixed).toContain("Nothing to approve here");
      for (const path of ["/approve", "/approve/claim", "/favicon.ico", "/" + link])
        expect(yield* text(path), path).toBe(fixed);
      for (const path of ["/", "/approve", "/approve.js", "/approve.css"]) {
        const response = yield* get(path);
        expect(response.status).toBe(path === "/" ? 404 : 200);
        yield* quiet(response.clone(), path);
        const { headers } = response;
        expect(headers.get("cache-control")).toBe("no-store");
        expect(headers.get("referrer-policy")).toBe("no-referrer");
        expect(headers.get("x-content-type-options")).toBe("nosniff");
        expect(headers.get("content-security-policy")?.split("; ").toSorted()).toEqual([
          "base-uri 'none'",
          "connect-src 'self'",
          "default-src 'none'",
          "form-action 'none'",
          "frame-ancestors 'none'",
          "script-src 'self'",
          "style-src 'self'",
        ]);
        expect((yield* get(path, { host: "evil.example" })).status, path).toBe(421);
      }

      const done = yield* post("answer", signed, mine);
      expect(yield* json(done)).toEqual({
        _tag: "over",
        page: { title: "Approved", lines: ["Your passkey works. You can close this page."] },
      });
      expect(yield* h.checks).toHaveLength(1);
    }).pipe(Effect.scoped),
  depth,
);

// Plants: tell the pages nothing when the stream ends; never send the end down the stream.
it.effect.prop(
  "W1 the open page's stream says that it is there, that it left, and how the request ended",
  { ...draw, end: Arbitrary.schema(Schema.Literals(["leaves", "reloads", "late"])) },
  ({ draw, policy: at, end }) =>
    Effect.gen(function* () {
      const policy = policies[at]!;
      const h = yield* house(draw, { policy });
      const { link } = yield* asked(h);
      // The law waits for the project to see that the page left, and never for time.
      const gone = yield* Deferred.make<void>();
      const { pages } = h.project.now;
      if (!pages) return expect.fail("no pages");
      h.project.now.pages = {
        ...pages,
        stay: (tab) =>
          Effect.andThen(
            Effect.addFinalizer(() => Deferred.succeed(gone, undefined)),
            pages.stay(tab),
          ),
      };
      const { post, json, good } = yield* browser(h, policy);
      const { tab } = yield* json(yield* post("claim", JSON.stringify({ link })));
      const mine = { ...good, "x-approval-tab": String(tab) };
      const stay = Effect.fnUntraced(function* () {
        const response = yield* post("stay", "{}", mine);
        const reader = response.body!.getReader();
        // The first bytes come at once, so the page is known to be there.
        yield* Effect.promise(() => reader.read());
        return reader;
      });
      const look = h.ask(h.mine, { _tag: "lookPasskey", request });
      const reader = yield* stay();
      yield* TestClock.adjust("60 seconds");
      expect(yield* look).toEqual({ _tag: "waiting" });
      if (end === "late") {
        yield* TestClock.adjust("5 minutes");
        const rest = yield* Effect.promise(async () => {
          let text = "";
          for (;;) {
            const { done, value } = await reader.read();
            if (done) return text;
            text += new TextDecoder().decode(value);
          }
        });
        expect(JSON.parse(rest.trim())).toMatchObject({
          _tag: "over",
          page: {
            title: "Not approved",
            lines: ["Nobody answered in 5 minutes. You can close this page."],
          },
        });
        return;
      }
      yield* Effect.promise(() => reader.cancel());
      yield* Deferred.await(gone);
      yield* TestClock.adjust("10 seconds");
      if (end === "reloads") yield* stay();
      yield* TestClock.adjust("10 seconds");
      expect(yield* look).toMatchObject(
        end === "reloads"
          ? { _tag: "waiting" }
          : { _tag: "over", line: "not approved · the page was closed" },
      );
    }).pipe(Effect.scoped),
  { arbitrary: { runs: runsFor({ fast: 8, full: 24 }) } },
);

// Plants: let Effect trace each request at the project's own mount; put the link in the span; log what was posted.
it.effect.prop(
  "W2 no span, log line or row holds a link, a code, a tab's secret or a proof, but for the caller's own row",
  draw,
  ({ draw, policy: at }) =>
    Effect.gen(function* () {
      const policy = policies[at]!;
      const heard: unknown[] = [];
      const spans: Tracer.Span[] = [];
      const tracer = Tracer.make({
        span: (options) => {
          const span = new Tracer.NativeSpan(options);
          spans.push(span);
          return span;
        },
      });
      const logger = Logger.make((options) => {
        heard.push(options.message, options.cause);
      });
      const secrets: string[] = [];
      const h = yield* Effect.gen(function* () {
        const h = yield* house(draw, { policy });
        const { post, good } = yield* wired(h, policy);
        const visit = Effect.fnUntraced(function* (link: string) {
          const claimed = yield* post("claim", JSON.stringify({ link: link.split("#")[1] }));
          secrets.push(link.split("#")[1]!, String(claimed["tab"]));
          return {
            view: claimed["view"] as View,
            headers: { ...good, "x-approval-tab": String(claimed["tab"]) },
          };
        });
        const adding = yield* h.ask(h.mine, { _tag: "addPasskey", request });
        if (adding._tag !== "addPage") return expect.fail("no page to add");
        const add = yield* visit(adding.link);
        const key = passkey();
        if (add.view.kind !== "add") return expect.fail("not the page that adds");
        const made = key.register(add.view.challenge, policy);
        const shown = yield* post("answer", JSON.stringify(made), add.headers);
        const { code } = shown["page"] as { code: string };
        secrets.push(code, add.view.challenge);
        yield* h.ask(h.mine, { _tag: "newPasskey", request, code });
        yield* h.ask(h.mine, { _tag: "grantPasskey", signed: yield* granted(h, key) });
        yield* count(h, 1);
        const page = yield* h.ask(h.mine, { _tag: "checkPasskey", request: next });
        if (page._tag !== "checkPage") return expect.fail("no page");
        const { view, headers } = yield* visit(page.link);
        const signed = sign(view, key, policy);
        secrets.push(page.code, (JSON.parse(signed) as { signature: string }).signature);
        yield* post("answer", signed, headers);
        expect(yield* h.checks).toHaveLength(1);
        return h;
      }).pipe(
        Effect.provideService(Tracer.Tracer, tracer),
        Effect.provide(Logger.layer([logger])),
        Effect.provideService(References.MinimumLogLevel, "All"),
      );
      expect(spans.map((span) => span.name)).toContain("os.approval.end");
      const rows: unknown[] = [];
      for (const stream of yield* Stream.runCollect(h.raw.streams("")))
        if (stream !== "os/passkey-checks")
          rows.push(...(yield* Stream.runCollect(h.raw.read(stream, Revision.make(0)))));
      const said = [
        ...spans.map((span) => [span.name, ...span.attributes, span.status]),
        ...heard,
        ...rows,
      ].map((each) => JSON.stringify(each, (_, value) => (typeof value === "bigint" ? "" : value)));
      for (const secret of secrets) {
        expect(secret.length).toBeGreaterThan(5);
        expect(said.join("\n")).not.toContain(secret);
      }
    }).pipe(Effect.scoped),
  depth,
);

// Plant: take an address as it was typed.
it("P10 the host has a page only for a whole https address, in the one spelling a browser signs", () => {
  expect(policyOf("")).toBeUndefined();
  const mini = { origin: "https://mini.local:8443", rpId: "mini.local" };
  expect(policyOf("https://mini.local:8443")).toEqual(mini);
  expect(policyOf("https://MINI.local:8443/")).toEqual(mini);
  expect(policyOf("https://project.example:443")).toEqual({
    origin: "https://project.example",
    rpId: "project.example",
  });
  for (const bad of [
    "mini.local",
    "http://mini.local",
    "https://mini.local/approve",
    "https://mini.local/?a",
    "https://mini.local/#a",
    "https://ada@mini.local",
    "https://127.0.0.1:8443",
    "https://[::1]:8443",
    " ",
  ])
    expect(() => policyOf(bad), bad).toThrow(TypeError);
});

// Plant: listen with any address; compare the text and not the address.
it.effect(
  "P10 a project whose page has another name or port than it listens on refuses to start",
  () =>
    Effect.gen(function* () {
      const f = yield* fixture({ id: 1, word: 1, order: true });
      const ledger = yield* plainLedger(f);
      const host = yield* projectHost(ledger, { project: f.project, place: f.computer }, id(), []);
      const service = projectService(host, ledger, "/dev/null/authorities");
      const at = { hostname: "mini.local", bind: "127.0.0.1", name: "tracker" };
      const start = (address: string, port: number) =>
        Effect.flip(service.setup({ ...at, port })).pipe(
          Effect.provideService(
            ConfigProvider.ConfigProvider,
            ConfigProvider.fromEnv({ env: { KALFA_APPROVAL_ADDRESS: address } }),
          ),
          Effect.map(({ cause }) => String(cause && Redacted.value(cause))),
        );
      for (const [address, port] of [
        ["https://mini.local:8444", 8443],
        ["https://mini.local", 8443],
        ["https://other.local:8443", 8443],
        ["https://x.mini.local:8443", 8443],
        ["https://local:8443", 8443],
        ["https://mini.local:8443", 443],
      ] as const) {
        const refused = yield* start(address, port);
        expect(refused, address).toContain("the name and port it listens on");
      }
      // The right address, in other spellings, comes as far as the folder, which is no folder.
      for (const [address, port] of [
        ["https://mini.local:8443", 8443],
        ["https://MINI.local:8443/", 8443],
        ["https://mini.local", 443],
        ["https://mini.local:443", 443],
        ["", 8443],
      ] as const) {
        const refused = yield* start(address, port);
        expect(refused, address).not.toContain("the name and port it listens on");
      }
    }).pipe(Effect.scoped),
);

// Plant: change one value here alone.
it("W3 the page's style takes each color and size from the design's own tokens", () => {
  const tokens = readFileSync(new URL("../../design/src/tokens.css", import.meta.url), "utf8");
  const values = new Map(
    Array.from(tokens.matchAll(/^\s*(--[\w-]+):\s*([^;]+);/gmu), ([, name, value]) => [
      name,
      value,
    ]),
  );
  const own = Array.from(css.matchAll(/(--[\w-]+):\s*([^;]+);/gu));
  expect(own.length).toBeGreaterThan(10);
  for (const [, name, value] of own) expect(value, name).toBe(values.get(name));
  for (const [, used] of css.matchAll(/var\((--[\w-]+)\)/gu))
    expect(own.map(([, name]) => name)).toContain(used);
  expect(css.replaceAll(/--[\w-]+:[^;]+;/gu, "")).not.toMatch(/#[0-9a-f]{3,8}\b|rgb|hsl/iu);
});
