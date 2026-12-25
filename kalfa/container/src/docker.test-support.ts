#!/usr/bin/env node
/**
 * Test code only: a stand-in for Apple's `container` command that turns its arguments into Docker's and Docker's
 * answers into the JSON the product reads. What passes through it is proven on a real Linux container. It proves
 * nothing about Apple's command.
 */
import { spawnSync } from "node:child_process";

const args = process.argv.slice(2);
const docker = (...to: ReadonlyArray<string>) => {
  const { stdout, stderr, status } = spawnSync("docker", to, { encoding: "utf8" });
  if (status !== 0) {
    process.stderr.write(stderr ?? "docker did not start\n");
    process.exit(status ?? 1);
  }
  return stdout;
};
const all = (kind: string, ids: string) =>
  ids.trim() === "" ? [] : JSON.parse(docker(kind, "inspect", ...ids.trim().split("\n")));
/** All there are now. One that goes between the two calls is left out: Docker then prints the others and fails. */
const listed = (kind: string, ...list: ReadonlyArray<string>) => {
  const ids = docker(...list, "--quiet").trim();
  if (ids === "") return [];
  return JSON.parse(
    spawnSync("docker", [kind, "inspect", ...ids.split("\n")], { encoding: "utf8" }).stdout,
  );
};
const say = (value: unknown) => process.stdout.write(JSON.stringify(value));

interface Container {
  readonly Name: string;
  /** The image it was made from. It has no name in it, so it stays when the name moves. */
  readonly Image: string;
  readonly Config: { readonly Labels: Record<string, string> | null };
  readonly Mounts: ReadonlyArray<{
    Type: string;
    Name?: string;
    Source: string;
    Destination: string;
  }>;
  readonly State: { readonly Running: boolean };
  readonly NetworkSettings: {
    readonly Networks: Record<string, { readonly Gateway: string; readonly IPAddress: string }>;
  };
}
const container = (one: Container) => ({
  id: one.Name.slice(1),
  configuration: {
    image: { descriptor: { digest: one.Image } },
    labels: one.Config.Labels ?? {},
    mounts: one.Mounts.map(({ Type, Name, Source, Destination }) => ({
      type: { [Type === "bind" ? "virtiofs" : Type]: { name: Name } },
      source: Source,
      destination: Destination,
    })),
  },
  status: {
    state: one.State.Running ? "running" : "stopped",
    networks: Object.entries(one.NetworkSettings.Networks).flatMap(
      ([network, { Gateway, IPAddress }]) =>
        one.State.Running
          ? [{ network, ipv4Gateway: Gateway, ipv4Address: `${IPAddress}/24` }]
          : [],
    ),
  },
});
interface Named {
  readonly Name: string;
  readonly Labels: Record<string, string> | null;
  readonly IPAM?: { readonly Config: ReadonlyArray<{ readonly Gateway?: string }> | null };
}
const named = ({ Name, Labels, IPAM }: Named) => ({
  id: Name,
  configuration: { labels: Labels ?? {} },
  ...(IPAM && { status: { ipv4Gateway: IPAM.Config?.[0]?.Gateway } }),
});

/** Docker has the same command with the same arguments, and its answer is not read. */
const same = (...to: ReadonlyArray<string>) =>
  process.exit(spawnSync("docker", to, { stdio: "inherit" }).status ?? 1);

const [first = "", second = "", ...rest] = args;
switch (["volume", "network", "image"].includes(first) ? `${first} ${second}` : first) {
  case "list":
    say(listed("container", "ps", "--all").map(container));
    break;
  case "inspect":
    say(all("container", second).map(container));
    break;
  case "volume list":
    say(listed("volume", "volume", "ls").map(named));
    break;
  case "network list":
    say(listed("network", "network", "ls").map(named));
    break;
  case "image inspect":
    say(
      all("image", rest[0] ?? "").map(({ Id }: { Id: string }) => ({
        configuration: { descriptor: { digest: Id } },
      })),
    );
    break;
  case "volume create":
    // Docker's own volumes have no size.
    same("volume", "create", ...rest.filter((arg, at) => arg !== "-s" && rest[at - 1] !== "-s"));
    break;
  case "volume delete":
    same("volume", "rm", ...rest);
    break;
  case "network delete":
    same("network", "rm", ...rest);
    break;
  case "delete":
    same("rm", ...args.slice(1));
    break;
  case "create":
    // Apple's tool leaves a folder in memory writable for everyone, as Linux does. Docker copies the image's mode.
    same(
      "create",
      "--pull",
      "never",
      "--security-opt",
      "seccomp=unconfined",
      // What Apple's machine of 256M allows, about. Docker's own number is another on each computer, and may be none.
      "--ulimit",
      "nproc=1500:1500",
      // Docker lets a container use as much swap again, where the computer has any. Then a memory is never full.
      ...args.flatMap((arg, at) =>
        arg === "--memory" ? ["--memory-swap", args[at + 1] ?? ""] : [],
      ),
      ...args
        .slice(1)
        .map((arg, at) =>
          args[at] === "--tmpfs" ? `${arg}${arg.includes(":") ? "," : ":"}mode=1777` : arg,
        ),
    );
    break;
  default:
    same(...args);
}
