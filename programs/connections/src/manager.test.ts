import {Effect} from "effect";
import {describe, expect, it} from "vitest";
import {rowsOf} from "./index.ts";
import {makeFake} from "./manager.ts";

const team = (t: string) => ({_tag: "team", team: t}) as const;

describe("the fake ConnectionManager", () => {
	it("grants only once signed in, and once per place", async () => {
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
				return yield* m.now;
			}),
		);
		expect(conns.find((c) => c.tool === "linear")?.grants.map((g) => g.reach)).toEqual([
			team("Support"),
		]);
	});

	it("disconnect ends every grant and the sign-in", async () => {
		const conns = await Effect.runPromise(
			Effect.gen(function* () {
				const m = yield* makeFake();
				yield* m.disconnect("github");
				return yield* m.now;
			}),
		);
		expect(conns.find((c) => c.tool === "github")).toMatchObject({as: null, grants: []});
		expect(rowsOf(conns).filter((r) => r._tag === "grant")).toEqual([]);
	});

	it("a grant keeps its place's own visibility (K5): public lands in the project, private with me", async () => {
		const sees = await Effect.runPromise(
			Effect.gen(function* () {
				const m = yield* makeFake();
				yield* m.signIn("linear", "owner");
				for (const t of ["Platform", "Support"])
					yield* m.grant({tool: "linear", reach: team(t), for: "ask", by: "owner", via: "key"});
				yield* m.grant({
					tool: "github",
					reach: {_tag: "folder", repo: "acme/web", path: "docs/"},
					for: "ask",
					by: "owner",
					via: "key",
				});
				return (yield* m.now).flatMap((c) => c.grants.map((g) => [g.id, g.sees]));
			}),
		);
		expect(Object.fromEntries(sees)).toEqual({
			g1: "project",
			g2: "project",
			g3: "me",
			g4: "me",
		});
	});
});
