import { runsFor } from "@kalfa/quality/vitest";
import * as fc from "fast-check";
import { expect, it } from "vitest";

const root = "/work/repo";
const canonical = "/real/repo";
const reportPath = (pkg: string) => `${pkg}/.turbo/test-report.json`;
const report = (name: string) => JSON.stringify({ testResults: [{ name, status: "passed", assertionResults: [] }] });
const env = { GITHUB_WORKSPACE: root, RUNNER_TEMP: "/tmp/runner", GITHUB_OUTPUT: "/tmp/output" };
const options = { seed: 3131, numRuns: runsFor({ fast: 30, full: 150 }) };
const word = fc.stringMatching(/^[a-z][a-z0-9-]{0,8}$/);

const checkout = () => {
  const tree: string[] = [];
  const entries = new Map<string, "directory" | "file" | "other">();
  const contents = new Map<string, string>();
  const opened: string[] = [];
  const published: string[] = [];
  const track = (path: string, mode = "100644") => {
    tree.push(`${mode} blob ${"0".repeat(40)}\t${path}\0`);
  };
  const install = (pkg: string, test: string, raw: string, mode = "100644") => {
    track(`${pkg}/package.json`, mode);
    track(`${pkg}/vitest.config.ts`);
    track(test);
    const path = `${canonical}/${reportPath(pkg)}`;
    let parent = path;

    while (parent !== "") {
      entries.set(parent, "directory");
      parent = parent.slice(0, parent.lastIndexOf("/"));
    }

    entries.set(path, "file");
    contents.set(path, raw);
  };

  const queries: string[] = [];
  return {
    track,
    install,
    tree,
    entries,
    contents,
    opened,
    published,
    queries,
    io: {
      canonicalRoot: () => canonical,
      trackedTree: (path: string) => {
        queries.push(path);
        return tree.join("");
      },
      kind: (path: string) => entries.get(path),
      readText: (path: string) => {
        opened.push(path);
        const text = contents.get(path);
        if (text === undefined) throw new Error("synthetic unreadable file");
        return text;
      },
      publish: (temp: string, bytes: string, output: string) => {
        expect([temp, output]).toEqual([env.RUNNER_TEMP, env.GITHUB_OUTPUT]);
        published.push(bytes);
      },
    },
  };
};

it("SR1: only allowlisted producer files are opened", async () => {
  const { stage } = await import("./stage-vitest-results.ts");
  fc.assert(
    fc.property(word, (name) => {
      const disk = checkout();
      const keep = [
        `kalfa/${name}`,
        `next/apps/${name}`,
        `next/packages/${name}`,
        `next/programs/${name}`,
        "fabrikalfa",
        "scripts",
        ".github/ci",
        `.agents/skills/${name}/scripts`,
      ];
      const ignore = [
        name,
        `packages/${name}`,
        `apps/${name}`,
        `programs/${name}`,
        `kalfa/${name}/fixtures/nested`,
        `.github/other-${name}`,
        `.agents/${name}`,
        `.agents/skills/${name}/other`,
        `next/other/${name}`,
      ];
      for (const pkg of [...keep, ...ignore]) {
        const test = `${pkg}/src/example.test.ts`;
        disk.install(pkg, test, report(test));
      }
      const add = (pkg: string, mode?: string) =>
        disk.install(pkg, `${pkg}/x.test.ts`, report(`${pkg}/x.test.ts`), mode);
      add(`kalfa/loose-${name}`);
      disk.tree.splice(-3, 3);
      add(`kalfa/manifest-${name}`, "120000");
      for (const [name, at, kind] of [
        ["linked-file", "/.turbo/test-report.json", "other"],
        ["file-directory", "/.turbo/test-report.json", "directory"],
        ["linked-turbo", "/.turbo", "other"],
        ["linked-package", "", "other"],
      ] as const) {
        const pkg = `kalfa/${name}`;
        add(pkg);
        disk.entries.set(`${canonical}/${pkg}${at}`, kind);
      }
      for (const leaf of [".env", "run.log", "receipt.json", ".turbo/decoy.json"]) {
        const path = `${canonical}/fabrikalfa/${leaf}`;
        disk.entries.set(path, "file");
        disk.contents.set(path, report("fabrikalfa/src/example.test.ts"));
      }
      stage(env, disk.io);
      expect(disk.queries).toHaveLength(1);
      expect(disk.opened.toSorted()).toEqual(keep.map((pkg) => `${canonical}/${reportPath(pkg)}`).toSorted());
      expect(
        JSON.parse(disk.published[0] ?? "")
          .files.map((file: { path: string }) => file.path)
          .toSorted(),
      ).toEqual(keep.map((pkg) => `${pkg}/src/example.test.ts`).toSorted());
    }),
    options,
  );
});

it("SR2: only a tracked in-package test path becomes public", async () => {
  const { stage } = await import("./stage-vitest-results.ts");
  fc.assert(
    fc.property(word, (name) => {
      const pkg = `kalfa/${name}`;
      const path = `${pkg}/src/${name}.test.ts`;
      const other = `${pkg}-other/src/${name}.test.ts`;
      const plain = `${pkg}/src/${name}.ts`;
      const linked = `${pkg}/src/linked.test.ts`;
      const unsafe = [
        `${pkg}/bad\npath.test.ts`,
        `${pkg}/bad\`path.test.ts`,
        `${pkg}/space path.test.ts`,
        `${pkg}/bracket[path].test.ts`,
      ];
      const bad = [
        other,
        plain,
        linked,
        ...unsafe,
        `${pkg}/untracked.spec.ts`,
        `/foreign/${path}`,
        `${root}-other/${path}`,
        `${pkg}/src/../src/${name}.test.ts`,
        `${pkg}//src/${name}.test.ts`,
        `./${path}`,
        `file://${root}/${path}`,
        `C:/${path}`,
        path.replaceAll("/", "\\"),
      ];
      const file = (name: string) => ({ name, status: "passed", assertionResults: [] });
      for (const prefix of ["", `${root}/`, `${canonical}/`]) {
        for (const name of bad) {
          const disk = checkout();
          disk.install(pkg, path, JSON.stringify({ testResults: [file(name), file(`${prefix}${path}`)] }));
          for (const tracked of [other, plain, ...unsafe]) disk.track(tracked);
          disk.track(linked, "120000");
          stage(env, disk.io);
          expect(JSON.parse(disk.published[0] ?? "")).toEqual({
            files: [{ path, status: "passed", durationMs: null, cases: [] }],
          });
        }
      }
    }),
    options,
  );
});

it("SR3: the projection keeps only safe facts, case positions and admissible time", async () => {
  const { stage } = await import("./stage-vitest-results.ts");
  fc.assert(
    fc.property(word, fc.nat({ max: 1000 }), (word, tick) => {
      const disk = checkout();
      const pkg = "kalfa/valid";
      const path = `${pkg}/${word}.spec.ts`;
      const sentinel = `credentialLike${word}`;
      const noise = { fullName: sentinel, failureMessages: ["/synthetic/host/path\n`"], meta: { token: sentinel } };
      const good = [
        ["undefined", null],
        ["0", 0],
        [`${tick}.5`, tick + 0.5],
        ["-1", null],
        ['"7"', null],
        ["1e400", null],
      ] as const;
      const statuses = ["passed", "skipped", "todo", "pending", "failed"];
      const rawCases = statuses.flatMap((status) =>
        good.map(([duration, expected]) => ({ status, duration, expected })),
      );
      const valid = rawCases.map(
        ({ status, duration }) =>
          `{"status":"${status}",${duration === "undefined" ? "" : `"duration":${duration},`}"meta":${JSON.stringify(noise)}}`,
      );
      const times = [
        [`${tick}`, `${tick + 6}`, 6],
        ["0", "0", 0],
        ["3", "2", null],
        ["-1.7e308", "1.7e308", null],
        ["1e400", "1e400", null],
        ['"2"', "2", null],
      ] as const;
      const raw = `{"testResults":[null,{"name":"${path}","status":"pending","assertionResults":[]},${times.map(([start, end], i) => `{"name":"${path}","status":"failed","startTime":${start},"endTime":${end},"assertionResults":[{},${i === 0 ? valid.join(",") : 'null,{"status":"unexpected"}'}],"message":${JSON.stringify(noise)}}`).join(",")},{"name":"${path}","status":"passed","assertionResults":[]}],"meta":${JSON.stringify(noise)}}`;
      disk.install("kalfa/a-bad-json", "kalfa/a-bad-json/x.test.ts", "{");
      disk.install("kalfa/b-unreadable", "kalfa/b-unreadable/x.test.ts", "{}");
      disk.contents.delete(`${canonical}/${reportPath("kalfa/b-unreadable")}`);
      disk.install("kalfa/c-bad-shape", "kalfa/c-bad-shape/x.test.ts", `{"testResults":${JSON.stringify(noise)}}`);
      disk.install("kalfa/d-missing", "kalfa/d-missing/x.test.ts", "{}");
      disk.entries.delete(`${canonical}/${reportPath("kalfa/d-missing")}`);
      stage(env, disk.io);
      expect(disk.published).toEqual([]);
      disk.install(pkg, path, raw);
      for (const missing of Object.keys(env)) stage({ ...env, [missing]: "" }, disk.io);
      expect(disk.published).toEqual([]);
      stage(env, disk.io);
      const files = times.map(([, , durationMs], i) => ({
        path,
        status: "failed",
        durationMs,
        cases:
          i === 0
            ? rawCases.map(({ status, expected }, at) => ({ ordinal: at + 2, status, durationMs: expected }))
            : [],
      }));
      expect(disk.published.map((bytes) => JSON.parse(bytes))).toEqual([
        { files: [...files, { path, status: "passed", durationMs: null, cases: [] }] },
      ]);
      expect(disk.published[0]).not.toMatch(/credentialLike|synthetic|fullName|failureMessages|meta|message/);
      expect(disk.contents.get(`${canonical}/${reportPath(pkg)}`)).toBe(raw);
    }),
    options,
  );
});
