import {Effect} from "effect";
import {describe, expect, it} from "vitest";
import {groupsOf} from "./grants.ts";
import {lineFor} from "./lines.ts";
import {makeFake} from "./manager.ts";

const team = (t: string) => ({_tag: "team", team: t}) as const;
const granting = (t: string) =>
	({tool: "linear", reach: team(t), for: "ask", by: "owner", via: "line"}) as const;

describe("the fake ConnectionManager", () => {
	it("grants only once signed in, and once per place", async () => {
		const conns = await Effect.runPromise(
			Effect.gen(function* () {
				const m = yield* makeFake();
				yield* m.grant(granting("Support"));
				yield* m.signIn("linear", "owner");
				yield* m.grant(granting("Support"));
				yield* m.grant(granting("Support"));
				return yield* m.now;
			}),
		);
		expect(conns.find((c) => c.tool === "linear")?.grants.map((g) => g.reach)).toEqual([
			team("Support"),
		]);
	});

	it("keeps the source's own visibility: a public team lands in the project, a private one with me", async () => {
		const conns = await Effect.runPromise(
			Effect.gen(function* () {
				const m = yield* makeFake();
				yield* m.signIn("linear", "owner");
				yield* m.grant(granting("Platform"));
				yield* m.grant(granting("Support"));
				return yield* m.now;
			}),
		);
		const linear = conns.find((c) => c.tool === "linear")?.grants ?? [];
		expect(linear.map((g) => [g.reach, g.sees])).toEqual([
			[team("Platform"), "project"],
			[team("Support"), "me"],
		]);
		expect(
			groupsOf(conns)
				.find((g) => g.tool === "linear")
				?.rows.map((r) => r.line),
		).toEqual(["Read by ask. The project sees what it reads", "Read by ask. Only you see it"]);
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
		expect(groupsOf(conns)).toEqual([]);
	});
});

describe("the lines", () => {
	it("names each press as the line that does the same", () => {
		expect(lineFor.connect("linear")).toBe("connect --to linear | pick");
		expect(lineFor.pick("linear", team("Support"))).toBe(
			"connect --to linear | pick --team Support",
		);
		expect(lineFor.pick("github", {_tag: "folder", repo: "acme/web", path: "docs/"})).toBe(
			"connect --to github | pick --folder acme/web/docs/",
		);
		expect(lineFor.revoke("g4")).toBe("revoke --grant g4");
	});
});
