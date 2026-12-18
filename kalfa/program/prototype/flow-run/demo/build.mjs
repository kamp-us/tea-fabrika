import { execFileSync } from "node:child_process";
import { readdir, readFile, writeFile } from "node:fs/promises";
import { createRequire } from "node:module";
import { dirname, resolve, sep } from "node:path";
import { fileURLToPath } from "node:url";

import { build } from "esbuild";

const here = dirname(fileURLToPath(import.meta.url));
const root = resolve(here, "../../../../..");
const fromApp = createRequire(resolve(root, "fabrika/apps/fabrika/package.json"));
const output = await build({
  entryPoints: [resolve(here, "demo.tsx")],
  bundle: true,
  metafile: true,
  absWorkingDir: root,
  platform: "browser",
  minify: true,
  legalComments: "inline",
  jsx: "automatic",
  define: { "process.env.NODE_ENV": '"production"' },
  loader: { ".fab": "text" },
  nodePaths: [resolve(root, "fabrika/packages/tuval/node_modules")],
  write: false,
});
const styles = [
  fromApp.resolve("@manti-ui/styles/index.css"),
  fromApp.resolve("@kampus/fabrika-design/tokens.css"),
  fromApp.resolve("@kampus/tuval/style.css"),
  resolve(here, "prototype.css"),
];
const css = await build({
  stdin: {
    contents: styles.map((path) => `@import ${JSON.stringify(path)};`).join("\n"),
    loader: "css",
    resolveDir: here,
  },
  bundle: true,
  metafile: true,
  absWorkingDir: root,
  minify: true,
  legalComments: "inline",
  write: false,
});
// Include the complete notices for packages whose code or CSS is in the offline file.
const packages = new Map();
for (const built of [output, css]) {
  for (const asset of Object.values(built.metafile.outputs)) {
    for (const [input, { bytesInOutput }] of Object.entries(asset.inputs)) {
      if (!bytesInOutput || !input.split(sep).includes("node_modules")) continue;
      let directory = dirname(resolve(root, input));
      while (directory !== root && directory !== dirname(directory)) {
        const manifest = await readFile(resolve(directory, "package.json"), "utf8").catch(
          () => "{}",
        );
        const { name, version, license } = JSON.parse(manifest);
        if (name && version) {
          const key = `${name}@${version}`;
          if (!packages.has(key)) {
            const files = (await readdir(directory))
              .filter((file) => /^(licen[cs]e|copying|notice)([. _-].*)?$/i.test(file))
              .sort();
            const notices = await Promise.all(
              files.map((file) => readFile(resolve(directory, file), "utf8")),
            );
            packages.set(key, { license, notices });
          }
          break;
        }
        directory = dirname(directory);
      }
    }
  }
}
const noticeText = [
  "Third-party licenses",
  ...Array.from(packages.keys())
    .sort()
    .map((name) => {
      const { license, notices } = packages.get(name);
      if (!notices.length) throw new Error(`Missing license notice for ${name}`);
      return [name, license, ...new Set(notices)].join("\n");
    }),
]
  .join("\n\n")
  .replaceAll("--", "—");
const template = await readFile(resolve(here, "template.html"), "utf8");
await writeFile(
  resolve(here, "index.html"),
  template
    .replace("<!-- THIRD_PARTY_NOTICES -->", () => `<!--\n${noticeText}\n-->`)
    .replace("/* BUNDLED_STYLES */", () =>
      css.outputFiles[0].text.replace(/<\/style/gi, "<\\/style"),
    )
    .replace("/* BUNDLED_COMPILER */", () =>
      output.outputFiles[0].text.replace(/<\/script/gi, "<\\/script"),
    ),
);

for (let pass = 0; pass < 2; pass++) {
  execFileSync(resolve(root, "node_modules/.bin/oxfmt"), ["--write", resolve(here, "index.html")], {
    cwd: root,
    stdio: "inherit",
  });
}
