// A1 of ticket 4442: the packs a built kalfa holds have each Markdown file byte for byte. Fixed: one build, over every kind of byte at once.
import { spawnSync } from "node:child_process";
import { mkdir, mkdtemp, realpath, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";

import { expect, it } from "@effect/vitest";

const os = resolve(import.meta.dirname, "..");
const text = (words: string) => new TextEncoder().encode(words);
const hex = (bytes: Uint8Array) => Buffer.from(bytes).toString("hex");
/** The Markdown files of the pack. Whoever reads one must see a broken file broken, so the build judges none of them. */
const documents: Readonly<Record<string, Uint8Array>> = {
  "README.md": text("# Sample\n"),
  "roles/accents.md": text("Gözden geçir, dès maintenant.\r\nNo last newline"),
  "roles/blank.md": text(" \n"),
  "roles/broken.md": Uint8Array.from({ length: 256 }, (_, byte) => byte),
  "roles/deep/marked.md": text('\uFEFF`code` ${value} \\ "quotes" \u2028 end\n'),
  "roles/empty.md": text(""),
};
const script = text("\uFEFFargs --name word\n");

// Plants: trim a document; decode it and encode it again; carry the files of the pack's own folder alone; carry a script as text.
it("A1 a built kalfa holds each Markdown file of a pack, and each script, with the very bytes that were written", async () => {
  const temp = await realpath(await mkdtemp(join(tmpdir(), "documents-")));
  try {
    const pack = join(temp, "sample");
    const others = { "notes.txt": text("no document"), "node_modules/one/README.md": text("no") };
    for (const [path, bytes] of Object.entries({
      ...documents,
      ...others,
      "roles/one.fab": script,
    })) {
      await mkdir(dirname(join(pack, path)), { recursive: true });
      await writeFile(join(pack, path), bytes);
    }
    const entry = join(temp, "entry.ts");
    await writeFile(
      entry,
      `import { packs } from ${JSON.stringify(join(os, "src/InstalledPacks.ts"))};
const shown = ({ path, bytes }: any) => [path, Buffer.from(bytes).toString("hex")];
console.log(JSON.stringify(packs.map(({ name, files, documents }: any) => [name, files.map(shown), documents?.map(shown)])));`,
    );
    const run = (...args: string[]) =>
      spawnSync(process.execPath, args, { cwd: os, encoding: "utf8" });
    const built = join(temp, "built");
    const build = run("src/build-mini.ts", built, "--entry", entry, "--pack", pack);
    expect([build.status, build.stderr]).toEqual([0, ""]);
    await rm(pack, { recursive: true });
    const said = run(join(built, "kalfa"));
    expect(said.stderr).toBe("");
    const [[name, scripts, found], ...more] = JSON.parse(said.stdout) as [
      string,
      [string, string][],
      [string, string][] | null,
    ][] as [[string, [string, string][], [string, string][] | null]];
    expect([name, more]).toEqual(["sample", []]);
    expect(Object.fromEntries(found ?? [])).toEqual(
      Object.fromEntries(Object.entries(documents).map(([path, bytes]) => [path, hex(bytes)])),
    );
    expect(found).toHaveLength(Object.keys(documents).length);
    expect(scripts).toEqual([["roles/one.fab", hex(script)]]);
  } finally {
    await rm(temp, { recursive: true, force: true });
  }
}, 120_000);
