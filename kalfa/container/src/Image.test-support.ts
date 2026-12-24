/** The image the integration laws run in, and the `container` command they use. */
import { execFile } from "node:child_process";
import { cp, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";

const exec = promisify(execFile);
const ci = !!process.env["CI"];
const named = process.env["KALFA_CONTAINER_TOOL"];

/** Whether the laws run on the real command, which `KALFA_CONTAINER_TOOL` names. */
export const real = named !== undefined;
/** That command, else the stand-in over Docker. */
export const tool = named ?? fileURLToPath(new URL("./docker.test-support.ts", import.meta.url));

const answers = (command: string, ...args: ReadonlyArray<string>) =>
  exec(command, args).then(
    () => true,
    () => false,
  );

/** Whether the laws run. In CI they always do, so a runner that has no Docker fails them. */
export const able = ci || real || (await answers("docker", "info"));

const folder = fileURLToPath(new URL("..", import.meta.url));

/** The image this package ships, built from its own file. */
const shipped = (tag: string) =>
  exec(tool, ["build", "--tag", tag, folder, "--file", join(folder, "Containerfile")]);

/**
 * For a machine that reaches Docker's registry and not Debian's packages, and never in CI: the same file, with `nft`,
 * `git` and what they load copied from this machine in place of the one step that asks Debian.
 */
const copied = async (tag: string) => {
  const root = await mkdtemp(join(tmpdir(), "kalfa-container-image-"));
  try {
    const programs = ["/usr/sbin/nft", "/usr/bin/git"];
    // For more than one program `ldd` starts each list with that program's name and a colon.
    const loaded = (await exec("ldd", programs)).stdout.match(/\/[^\s:]+(?= \()/g) ?? [];
    for (const file of new Set([...programs, ...loaded]))
      await cp(file, join(root, "programs", file.replace(/^\/lib/, "/usr/lib")), {
        dereference: true,
      });
    const text = await readFile(join(folder, "Containerfile"), "utf8");
    // What the image has already stays: its programs need its own C library.
    const [before, after, ...more] = text.split(/^RUN apt-get (?:.*\\\n)*.*\n/m);
    if (after === undefined || more.length > 0) throw new Error("not one step that asks Debian");
    const file = join(root, "Containerfile");
    await writeFile(
      file,
      `${before}COPY --from=programs . /programs\nRUN cp --recursive --update=none /programs/. / && rm -r /programs && ldconfig\n${after}`,
    );
    await exec("docker", [
      "build",
      "--tag",
      tag,
      "--build-context",
      `programs=${join(root, "programs")}`,
      "--file",
      file,
      folder,
    ]);
  } finally {
    await rm(root, { recursive: true });
  }
};

/**
 * The image under this name, as `name@digest`. Each test file that builds an image takes a name of its own: a second build
 * of a name moves it, also when nothing changed, and the file that still runs on the first one loses its image. Where the
 * image cannot be made in CI, every law fails with the reason.
 */
export const build = async (tag: string) => {
  if (!able) return "";
  try {
    await shipped(tag);
  } catch (cause) {
    if (ci || real) throw cause;
    await copied(tag);
  }
  const { stdout } = await exec(tool, ["image", "inspect", tag]);
  const digest = /"digest"\s*:\s*"(sha256:[0-9a-f]{64})"/.exec(stdout)?.[1];
  if (!digest) throw new Error(`no digest in what "image inspect" says: ${stdout.slice(0, 500)}`);
  return `${tag}@${digest}`;
};
