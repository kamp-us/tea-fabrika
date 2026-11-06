import {Effect} from "effect";
import {describe, expect, it} from "vitest";
import {makeFake} from "./manager.ts";
import {shownOf} from "./reads.ts";

const team = (t: string) => ({_tag: "team", team: t}) as const;

describe("the fake ConnectionManager", () => {
	it("grants only once signed in, once per program and place, with the source's own visibility", async () => {
		const conns = await Effect.runPromise(
			Effect.gen(function* () {
				const m = yield* makeFake();
				const g = {
					tool: "linear",
					reach: team("Support"),
					for: "ask",
					by: "owner",
					via: "key",
				} as const;
				yield* m.grant(g);
				yield* m.signIn("linear", "owner");
				yield* m.grant(g);
				yield* m.grant(g);
				yield* m.grant({...g, reach: team("Platform"), for: "tracker"});
				return yield* m.now;
			}),
		);
		const grants = conns.find((c) => c.tool === "linear")?.grants ?? [];
		expect(grants.map((g) => [g.for, g.reach, g.sees])).toEqual([
			["ask", team("Support"), "me"],
			["tracker", team("Platform"), "project"],
		]);
	});

	it("a program's reads list only its own grants; signing out ends every program's", async () => {
		const [before, after] = await Effect.runPromise(
			Effect.gen(function* () {
				const m = yield* makeFake();
				const before = yield* m.now;
				yield* m.disconnect("github");
				return [before, yield* m.now] as const;
			}),
		);
		const at = {
			where: {_tag: "program", program: "ask"},
			fromAll: false,
			cursor: "",
			said: null,
		} as const;
		const ask = shownOf({...at, conns: before});
		expect(ask._tag === "program" && ask.rows.map((r) => r.name)).toEqual([
			"acme/docs/docs/",
			"Add a source",
		]);
		const all = shownOf({...at, where: {_tag: "all"}, conns: after});
		expect(all._tag === "all" && all.sections).toEqual([]);
	});
});
