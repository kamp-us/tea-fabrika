/** Q10. A library that must refuse: upstream's `RpcMiddleware` as the declared door. */
import { afterEach, describe, expect, it } from "vitest";

import { fault, Vault, vaultLayer, VaultStrict } from "../candidate2/guards.ts";
import { flat, folder, open } from "./kit.ts";

afterEach(() => Object.assign(fault, { die: false, noCode: false }));
const tag = (how: string) =>
  /"_tag":"(Unanswerable|Stopped|StepRefused|Denied|Full)"/.exec(how)?.[1] ??
  flat(JSON.parse(how).value);
const failures = (
  contract: {
    readonly declaration: { readonly inputs: { readonly requests: ReadonlyMap<string, unknown> } };
  },
  input: string,
) =>
  [...(contract.declaration.inputs.requests.get(input) as any).middlewares]
    .map(
      (middleware: any) => middleware.error.ast.annotations?.identifier ?? String(middleware.key),
    )
    .toSorted();

describe("a declared refusal", () => {
  it("the contract says which inputs a library may refuse, as data: `save` is under both checks, Undo and `lock` under neither. In the strict page, where one word moved, Undo is under both", () => {
    expect([
      failures(Vault, "save").length,
      failures(Vault, "undo").length,
      failures(Vault, "lock").length,
    ]).toEqual([2, 0, 0]);
    expect([
      failures(VaultStrict, "save").length,
      failures(VaultStrict, "undo").length,
      failures(VaultStrict, "lock").length,
    ]).toEqual([2, 2, 0]);
  });

  it("control: unlocked and under the quota, the page saves, takes back and puts again", async () => {
    const p = await open(folder(), Vault, vaultLayer());
    await p.ask("save", { text: "a" });
    expect(await p.ask("undo", { edit: (await p.read("nextUndo")).edit })).toBe("undone");
    expect(await p.ask("redo", { edit: (await p.read("nextRedo")).edit })).toBe("redone");
    expect(await p.read("lines")).toBe(3);
    await p.kill();
  });

  it("locked: a save is `Denied`, a typed failure of that input. Nothing is kept and the process stays open. The same message stays denied after the unlock, and a new one is saved", async () => {
    const dir = folder();
    const p = await open(dir, Vault, vaultLayer());
    await p.ask("save", { text: "a" });
    await p.ask("lock", { on: true });
    expect(await p.how("save", { text: "b" }, "m")).toContain(`"Denied","input":"save"`);
    expect((await p.read("notes")).length).toBe(1);
    await p.ask("lock", { on: false });
    expect(tag(await p.how("save", { text: "b" }, "m"))).toBe("Denied");
    expect(await p.ask("save", { text: "b" }, "m2")).toMatchObject({ id: 2 });
    await p.kill();
  });

  it("THE VETO IS THE AUTHOR'S CHOICE NOW. Locked, a reader takes an edit back on the first page. On the strict page the same click is `Denied`. The difference is where `.middleware` stands on the page", async () => {
    const seen: Record<string, string> = {};
    for (const [name, contract] of [
      ["vault", Vault],
      ["strict", VaultStrict],
    ] as const) {
      const p = await open(folder(), contract, vaultLayer(name === "strict"));
      await p.ask("save", { text: "a" });
      const button = await p.read("nextUndo");
      await p.ask("lock", { on: true });
      seen[name] = tag(await p.how("undo", { edit: button.edit }));
      await p.kill();
    }
    expect(seen).toEqual({ vault: `"undone"`, strict: "Denied" });
  });

  it("a hard quota is a fold that counts and a check that reads the count: at the limit a save is `Full`, declared, and Undo still works", async () => {
    const p = await open(folder(), Vault, vaultLayer(false, 2));
    await p.ask("save", { text: "a" });
    await p.ask("save", { text: "b" });
    expect(await p.how("save", { text: "c" })).toContain(`"Full","limit":2`);
    expect(await p.ask("undo", { edit: (await p.read("nextUndo")).edit })).toBe("undone");
    expect((await p.read("notes")).length).toBe(1);
    await p.kill();
  });

  it("a check that dies is a failure of that one message, and the process stays open", async () => {
    const p = await open(folder(), Vault, vaultLayer());
    fault.die = true;
    expect(tag(await p.how("save", { text: "a" }))).toBe("Unanswerable");
    fault.die = false;
    expect(await p.ask("save", { text: "a" })).toMatchObject({ id: 1 });
    await p.kill();
  });

  it("a check that is declared and has no code is refused when the process opens, by name", async () => {
    fault.noCode = true;
    expect(await open(folder(), Vault, vaultLayer()).then(() => "opened", flat)).toContain(
      `the middleware \\"Permission\\" of the input \\"save\\" has no code`,
    );
  });
});
