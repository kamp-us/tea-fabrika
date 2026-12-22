/** The image the integration laws run in, and the `container` command they use. */
import { execFile } from "node:child_process";
import { chmod, cp, mkdir, mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";

const exec = promisify(execFile);
const ci = !!process.env["CI"];
const real = process.env["KALFA_CONTAINER_TOOL"];

/** The real command where `KALFA_CONTAINER_TOOL` names it, else the stand-in over Docker. */
export const tool = real ?? fileURLToPath(new URL("./docker.test-support.ts", import.meta.url));

const answers = (command: string, ...args: ReadonlyArray<string>) =>
  exec(command, args).then(
    () => true,
    () => false,
  );

/** Whether the laws run. In CI they always do, so a runner that has no Docker fails them. */
export const able = ci || real !== undefined || (await answers("docker", "info"));

const TAG = "kalfa-container-test:1";

/** The image this package ships, built from its own file. */
const shipped = () =>
  exec(tool, [
    "build",
    "--tag",
    TAG,
    fileURLToPath(new URL("..", import.meta.url)),
    "--file",
    fileURLToPath(new URL("../Containerfile", import.meta.url)),
  ]);

/**
 * For a machine that reaches no registry, and never in CI: the same programs, copied from this machine with the
 * libraries they load, in the places the shipped image has them.
 */
const copied = async () => {
  const root = await mkdtemp(join(tmpdir(), "kalfa-container-image-"));
  try {
    const programs = [
      "bash",
      "cat",
      "chmod",
      "chown",
      "env",
      "setpriv",
      "sleep",
      "timeout",
      "touch",
    ]
      .map((name) => `/usr/bin/${name}`)
      .concat("/usr/sbin/nft");
    const loaded = await Promise.all(
      programs.map(async (program) => (await exec("ldd", [program])).stdout.match(/\/\S+/g) ?? []),
    );
    for (const file of new Set([...programs, ...loaded.flat()]))
      await cp(file, join(root, file), { dereference: true });
    for (const folder of ["dev", "etc", "proc", "run", "session", "sys", "tmp"])
      await mkdir(join(root, folder), { recursive: true });
    await chmod(join(root, "tmp"), 0o1777);
    await exec("bash", ["-c", 'tar --create --directory "$0" . | docker import - "$1"', root, TAG]);
  } finally {
    await rm(root, { recursive: true });
  }
};

const make = async () => {
  try {
    await shipped();
  } catch (cause) {
    if (ci || real !== undefined) throw cause;
    await copied();
  }
  const { stdout } = await exec(tool, ["image", "inspect", TAG]);
  const digest = /"digest"\s*:\s*"(sha256:[0-9a-f]{64})"/.exec(stdout)?.[1];
  if (!digest) throw new Error(`no digest in what "image inspect" says: ${stdout.slice(0, 500)}`);
  return `${TAG}@${digest}`;
};

/** The image, as `name@digest`. Where it cannot be made in CI, every law fails with the reason. */
export const image = able ? await make() : "";
