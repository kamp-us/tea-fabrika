import {memoryStorage, start, tell} from "@kampus/fabrika-old";
import {Effect, Stream} from "effect";
import {describe, expect, it} from "vitest";
import {ask, linksIn, type Shown, shownOf} from "./ask-in-place.ts";
import {type Connections, fakeLayer, SEED} from "./manager.ts";

// Ask at the moment, list in one place (K8): with three tools wired and none connected, ask
// offers nothing until a question links one, then offers that one only; "Not for me" keeps it
// from offering that tool again.

const NONE: Connections = SEED.map((c) => ({...c, as: null, at: null, grants: []}));

const LINEAR = "What does https://linear.app/acme/issue/SUP-12 say about sign-in?";
const LINEAR_AGAIN = "And https://linear.app/acme/issue/SUP-14?";
const GITHUB = "Is https://github.com/acme/web/blob/main/README.md out of date?";

const offers = (v: Shown) => v.parts.filter((p) => p._tag === "offer").map((p) => p.tool);

/**
 * Start ask on a fake with nothing connected, hand it `steps` (each an input and the view to wait
 * for after it), and answer the view each one reached.
 */
const walk = (
	steps: readonly {readonly tell: Told | null; readonly until: (v: Shown) => boolean}[],
) =>
	Effect.gen(function* () {
		const started = yield* start(ask, {}, {}, {id: "ask:test", storage: memoryStorage()});
		if (started.kind !== "running") return yield* Effect.die("ask did not start");
		const seen: Shown[] = [];
		for (const s of steps) {
			if (s.tell?.name === "ask") yield* tell(started.run, "ask", s.tell.value);
			if (s.tell?.name === "decline") yield* tell(started.run, "decline", s.tell.value);
			const v = yield* started.run.machines.asker.changes.pipe(
				Stream.filter((m) => m !== null),
				Stream.filter((m) => m.conns.length > 0),
				Stream.map(shownOf),
				Stream.filter(s.until),
				Stream.take(1),
				Stream.runHead,
			);
			if (v._tag === "None") return yield* Effect.die("ask stopped before the view came");
			seen.push(v.value);
		}
		yield* tell(started.run, "quit", null);
		return seen;
	}).pipe(Effect.scoped, Effect.provide(fakeLayer(NONE)), Effect.runPromise);

type Told =
	| {readonly name: "ask"; readonly value: {readonly text: string}}
	| {
			readonly name: "decline";
			readonly value: {readonly tool: "linear" | "github" | "hubspot"; readonly via: "key"};
	  };

const asked = (text: string) => ({
	tell: {name: "ask", value: {text}} as const,
	until: (v: Shown) => v.question === text,
});

describe("ask offers a connection only when the moment needs it (K8)", () => {
	it("opens with three tools wired and none connected, and offers nothing", async () => {
		const [opened] = await walk([{tell: null, until: () => true}]);
		expect(opened?.parts).toEqual([]);
	});

	it("a question with a Linear link offers Linear, and only Linear", async () => {
		const [, linked] = await walk([{tell: null, until: () => true}, asked(LINEAR)]);
		expect(linked === undefined ? [] : offers(linked)).toEqual(["linear"]);
		expect(linked?.parts[0]).toMatchObject({
			_tag: "offer",
			name: "Linear",
			act: "Connect Linear",
			line: "Your question links a Linear issue. Connect Linear to let ask read the issues you pick.",
		});
	});

	it("after Not for me on Linear, another Linear link offers nothing; a GitHub link still offers GitHub", async () => {
		const seen = await walk([
			asked(LINEAR),
			{
				tell: {name: "decline", value: {tool: "linear", via: "key"}},
				until: (v) => v.said?.startsWith("ask will not offer Linear") === true,
			},
			asked(LINEAR_AGAIN),
			asked(GITHUB),
		]);
		expect(seen.map(offers)).toEqual([["linear"], [], [], ["github"]]);
	});
});

describe("linksIn: the wired tools a question links", () => {
	it("finds each tool once, in the order its first link comes, and nothing in a plain question", () => {
		expect(
			linksIn(
				"See https://app.hubspot.com/contacts/1/record/0-1/9 and https://github.com/acme/web, then https://linear.app/acme/issue/SUP-1 and https://github.com/acme/docs",
			),
		).toEqual(["hubspot", "github", "linear"]);
		expect(linksIn("Why did sign-in tickets grow last week?")).toEqual([]);
		expect(linksIn("https://example.com/linear.app and https://notlinear.app/x")).toEqual([]);
	});
});
