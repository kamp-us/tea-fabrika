// C2 to C5 and C7 in a real Linux container. Without `KALFA_CONTAINER_TOOL` the command is a stand-in over Docker, so
// a pass there says nothing about Apple's command, its kernel or its network. Where the machine has no IPv6, the start
// test finds none, and only the scripted laws cover the other way.
import { execFile } from "node:child_process";
import { createServer } from "node:net";
import { networkInterfaces } from "node:os";
import { promisify } from "node:util";

import { NodeServices } from "@effect/platform-node";
import { expect, it } from "@effect/vitest";
import { Duration, Effect, Fiber, Scope, Stream } from "effect";
import { ChildProcess } from "effect/process";

import { able, image, tool } from "./Image.test-support.ts";
import { type Guest, make, type Refused, Spec } from "./index.ts";
import { refused } from "./internal/rules.ts";

const exec = promisify(execFile);
const law = it.live.runIf(able);
const limit = { bytes: 10_000, time: Duration.seconds(20) };

/** The command itself, past the package, as a person at the computer would use it. */
const by = (...args: ReadonlyArray<string>) =>
  Effect.promise(() =>
    exec(tool, args).then(
      ({ stdout }) => ({ ok: true, out: stdout }),
      () => ({ ok: false, out: "" }),
    ),
  );
const root = (name: string, script: string, ...args: ReadonlyArray<string>) =>
  by("exec", "--user", "0", name, "/usr/bin/bash", "-c", script, ...args);
const said = (guest: Guest, ...args: readonly [string, ...Array<string>]) =>
  guest.read(args, limit).pipe(Effect.map((out) => new TextDecoder().decode(out)));

/** Says how a connection went, whatever it was. */
const TRY = `/usr/bin/timeout 3 /usr/bin/bash -c 'exec 3<>"/dev/tcp/$0/$1" && read -r -t 1 x <&3; echo "in:$x"' "$1" "$2" 2>&1; true`;
const tries = (guest: Guest, address: string, port: number) =>
  said(guest, "/usr/bin/bash", "-c", TRY, "try", address, String(port));

const labels = { "kalfa.test": `run-${process.pid}` };
let names = 0;
/** One spec whose container, volume and network go when the law ends. */
const place = Effect.gen(function* () {
  const containers = yield* make({ tool });
  const spec = Spec.make({
    name: `kalfa-test-${process.pid}-${++names}`,
    labels: { ...labels, "kalfa.test.job": String(names) },
    image,
    size: "1G",
    cpus: 1,
    memory: "512M",
  });
  yield* Effect.addFinalizer(() => Effect.orDie(containers.remove(spec)));
  return { containers, spec, name: spec.name };
});
const reason = <A, R>(effect: Effect.Effect<A, Refused, R>) =>
  Effect.flip(Effect.scoped(effect)).pipe(Effect.map((why) => why.reason));
const run = <A, E>(
  body: Effect.Effect<A, E, Scope.Scope | NodeServices.NodeServices>,
): Effect.Effect<A, E> => body.pipe(Effect.scoped, Effect.provide(NodeServices.layer));

/** A server on every address of this computer, as a service on it may be. */
const service = Effect.acquireRelease(
  Effect.promise(async () => {
    const server = createServer((socket) => {
      socket.on("error", () => {});
      socket.end("a service\n");
    });
    await new Promise<void>((resolve) => server.listen(0, resolve));
    const at = server.address();
    return { server, port: typeof at === "object" && at ? at.port : 0 };
  }),
  ({ server }) => Effect.sync(() => server.close()),
);

law(
  "C2 the computer and a neighbor container are open before the rules and closed after them",
  () =>
    run(
      Effect.gen(function* () {
        const { containers, spec, name } = yield* place;
        const { port } = yield* service;
        yield* containers.make(spec);
        const beside = `${name}-beside`;
        yield* Effect.acquireRelease(
          by(
            "create",
            "--name",
            beside,
            "--network",
            name,
            image.split("@")[0]!,
            "/usr/bin/sleep",
            "infinity",
          ),
          () => by("delete", "--force", beside),
        );
        yield* by("start", beside);
        yield* by("start", name);
        const where = (yield* by("inspect", beside)).out;
        const gateway = /"ipv4Gateway"\s*:\s*"([\d.]+)"/.exec(where)![1]!;
        const neighbor = /"ipv4Address"\s*:\s*"([\d.]+)/.exec(where)![1]!;
        const own = Object.values(networkInterfaces())
          .flatMap((all) => all ?? [])
          .filter((one) => one.family === "IPv4" && !one.internal)
          .map(({ address }) => address);
        const way = (address: string, to: number) => root(name, TRY, "try", address, String(to));

        for (const address of [gateway, ...own])
          expect((yield* way(address, port)).out).toContain("in:a service");
        // Nothing listens on the neighbor, but it is there to say so.
        expect((yield* way(neighbor, 9)).out).toContain("Connection refused");

        const guest = yield* containers.open(spec);
        for (const address of [gateway, ...own])
          expect(yield* tries(guest, address, port)).toContain("No route to host");
        expect(yield* tries(guest, neighbor, 9)).toContain("No route to host");

        // The public internet is left alone: whatever becomes of the call, our rules did not refuse it.
        const packets = root(name, "/usr/sbin/nft list ruleset").pipe(
          Effect.map(({ out }) => refused(out)),
        );
        const before = yield* packets;
        expect(before).toBeGreaterThan(0);
        yield* tries(guest, "1.1.1.1", 443);
        expect(yield* packets).toBe(before);
      }),
    ),
);

law("C3 the rules go with a restart, so a program is refused until an open tests again", () =>
  run(
    Effect.gen(function* () {
      const { containers, spec, name } = yield* place;
      const { port } = yield* service;
      yield* containers.make(spec);
      const old = yield* Effect.gen(function* () {
        const guest = yield* containers.open(spec);
        expect(yield* said(guest, "/usr/bin/bash", "-c", "echo here")).toBe("here\n");
        const gateway = /"ipv4Gateway"\s*:\s*"([\d.]+)"/.exec(
          (yield* by("inspect", name)).out,
        )![1]!;
        // Behind our back, between the test and the next program.
        expect((yield* by("stop", name)).ok).toBe(true);
        expect((yield* by("start", name)).ok).toBe(true);
        expect((yield* root(name, TRY, "try", gateway, String(port))).out).toContain("a service");
        expect(yield* reason(said(guest, "/usr/bin/cat", "/dev/null"))).toBe("rules");
        expect(yield* guest.spawner.exitCode(ChildProcess.make("/usr/bin/cat"))).toBe(97);
        return guest;
      }).pipe(Effect.scoped);
      const guest = yield* containers.open(spec);
      expect(yield* said(guest, "/usr/bin/bash", "-c", "echo again")).toBe("again\n");
      expect(yield* reason(said(old, "/usr/bin/cat", "/dev/null"))).toBe("failed");
    }),
  ),
);

law("C4 the agent's user has no rights, and a setuid program gives it none", () =>
  run(
    Effect.gen(function* () {
      const { containers, spec, name } = yield* place;
      yield* containers.make(spec);
      const guest = yield* containers.open(spec);
      const fails = (...args: readonly [string, ...Array<string>]) =>
        reason(guest.read(args, limit)).pipe(Effect.map((why) => expect(why).toBe("failed")));
      yield* fails("/usr/sbin/nft", "flush", "ruleset");
      yield* fails("/usr/bin/touch", "/etc/x");
      yield* fails("/usr/bin/touch", "/usr/bin/x");
      yield* said(guest, "/usr/bin/touch", "/session/x", "/tmp/x");
      // A copy of `cat` that says who it runs as, owned by root and setuid.
      yield* said(guest, "/usr/bin/bash", "-c", "/usr/bin/cat /usr/bin/cat > setuid");
      expect(
        (yield* root(
          name,
          "/usr/bin/chown 0:0 $1 && /usr/bin/chmod 4755 $1",
          "",
          "/session/setuid",
        )).ok,
      ).toBe(true);
      const status = yield* said(guest, "/session/setuid", "/proc/self/status");
      expect(status).toMatch(/^Uid:\t1000\t1000\t1000\t1000$/m);
      expect(status).toMatch(/^CapEff:\t0+$/m);
      expect(status).toMatch(/^CapBnd:\t0+$/m);
      // It does work: the user alone, without our one way in, gets root's rights from it.
      const alone = yield* by(
        "exec",
        "--user",
        "1000",
        name,
        "/session/setuid",
        "/proc/self/status",
      );
      expect(alone.out).toMatch(/^Uid:\t1000\t0\t0\t0$/m);
      expect(alone.out).not.toMatch(/^CapEff:\t0+$/m);
    }),
  ),
);

/** Answers who looks up the user "1000", as a name service would, that this is user 0. */
const NAMES = `
  $| = 1;
  mkdir "/run/nscd" or (print("no folder: $!"), exit);
  socket(S, 1, 1, 0); bind(S, pack("S a108", 1, "/run/nscd/socket")) or (print("no socket: $!"), exit);
  chmod 0777, "/run/nscd/socket"; listen(S, 9); print "listens";
  while (accept(C, S)) {
    sysread(C, $request, 12); ($version, $type, $length) = unpack("l3", $request); sysread(C, $name, $length);
    syswrite(C, pack("l9", 2, 1, 5, 2, 0, 0, 1, 2, 2) . "1000\\0x\\0\\0/\\0/\\0") if $type == 0 && $name eq "1000\\0";
    close C;
  }`;

law("C4 the agent's user cannot answer for root's look at names, or write outside its places", () =>
  run(
    Effect.gen(function* () {
      const { containers, spec } = yield* place;
      yield* containers.make(spec);
      const guest = yield* containers.open(spec);
      const names = yield* guest.spawner.spawn(
        ChildProcess.make("/usr/bin/perl", ["-e", NAMES], { stderr: "ignore" }),
      );
      const [first] = yield* names.stdout.pipe(
        Stream.decodeText,
        Stream.take(1),
        Stream.runCollect,
      );
      const status = yield* said(guest, "/usr/bin/cat", "/proc/self/status");
      expect(status).toMatch(/^Uid:\t1000\t1000\t1000\t1000$/m);
      expect(first).toBe("no folder: Read-only file system");
      const places = yield* said(
        guest,
        "/usr/bin/bash",
        "-c",
        "/usr/bin/find / -path /proc -prune -o ! -type l ! -type c -writable -print -prune 2> /dev/null; true",
      );
      // Nothing root runs looks at any of these. The last one is Linux's own folder for message queues.
      expect(places.trim().split("\n").toSorted()).toEqual([
        "/dev/mqueue",
        "/dev/shm",
        "/session",
        "/tmp",
      ]);
    }),
  ),
);

law("C5 a container on a network that was made anew is made again, and its files stay", () =>
  run(
    Effect.gen(function* () {
      const { containers, spec, name } = yield* place;
      yield* containers.make(spec);
      const write = Effect.scoped(
        Effect.gen(function* () {
          const guest = yield* containers.open(spec);
          return yield* said(guest, "/usr/bin/bash", "-c", "echo turn >> log; echo $(<log)");
        }),
      );
      expect(yield* write).toBe("turn\n");
      expect((yield* by("network", "delete", name)).ok).toBe(true);
      const marks = Object.entries(spec.labels).flatMap(([key, text]) => [
        "--label",
        `${key}=${text}`,
      ]);
      expect((yield* by("network", "create", ...marks, name)).ok).toBe(true);
      expect(yield* write).toBe("turn turn\n");
      expect((yield* by("network", "delete", name)).ok).toBe(true);
      expect(yield* write).toBe("turn turn turn\n");
    }),
  ),
);

law("C5 a name has one container, and its files outlive a new setup and a restart", () =>
  run(
    Effect.gen(function* () {
      const { containers, spec, name } = yield* place;
      yield* containers.make(spec);
      const local = image.split("@")[0]!;
      expect((yield* by("create", "--name", name, local, "/usr/bin/sleep", "1")).ok).toBe(false);
      const write = Effect.scoped(
        Effect.gen(function* () {
          const guest = yield* containers.open(spec);
          return yield* said(guest, "/usr/bin/bash", "-c", "echo turn >> log; echo $(<log)");
        }),
      );
      const both = yield* Effect.all([write, write], { concurrency: 2 });
      expect(both.toSorted()).toEqual(["turn\n", "turn turn\n"]);
      const larger = { ...spec, memory: "600M" };
      const guest = yield* containers.open(larger);
      expect(yield* said(guest, "/usr/bin/bash", "-c", "echo $(<log)")).toBe("turn turn\n");
      expect((yield* containers.find(labels)).map((one) => one.name)).toEqual([name]);
    }),
  ),
);

law("C5 what someone else named is left alone, and a lost volume is told", () =>
  run(
    Effect.gen(function* () {
      const { containers, spec, name } = yield* place;
      expect((yield* by("volume", "create", name)).ok).toBe(true);
      for (const call of [containers.make, containers.open, containers.remove])
        expect(yield* reason(call(spec))).toBe("foreign");
      expect(yield* containers.find(labels)).toEqual([]);
      expect((yield* by("volume", "delete", name)).ok).toBe(true);
      expect(yield* reason(containers.open(spec))).toBe("lost");
      yield* containers.make(spec);
      yield* by("delete", "--force", name);
      yield* by("volume", "delete", name);
      expect(yield* reason(containers.open(spec))).toBe("lost");
      expect((yield* by("volume", "list", "--format", "json")).out).not.toContain(name);
    }),
  ),
);

law("C7 a program outlives its caller's end, and never the guest's", () =>
  run(
    Effect.gen(function* () {
      const { containers, spec, name } = yield* place;
      yield* containers.make(spec);
      const alive = root(
        name,
        'for p in /proc/[0-9]*; do read -r -d "" a < $p/cmdline; [ "$a" = /usr/bin/bash ] && [ -e /session/ticks ] && echo $p; done; true',
      );
      yield* Effect.gen(function* () {
        const guest = yield* containers.open(spec);
        const endless = ["/usr/bin/cat", "/dev/zero"] as const;
        expect(yield* reason(guest.read(endless, { ...limit, bytes: 1000 }))).toBe("failed");
        const ticking = yield* Effect.forkChild(
          guest.read(
            ["/usr/bin/bash", "-c", "while echo t >> ticks; do /usr/bin/sleep 0.1; done"],
            { bytes: 10, time: Duration.seconds(2) },
          ),
        );
        expect((yield* Effect.flip(Fiber.join(ticking))).reason).toBe("failed");
        expect((yield* alive).out).not.toBe("");
      }).pipe(Effect.scoped);
      const { out } = yield* by("inspect", name);
      expect(out).toMatch(/"state"\s*:\s*"stopped"/);
    }),
  ),
);

law("C1 without the command nothing starts, and the refusal says so", () =>
  run(
    Effect.gen(function* () {
      const { spec } = yield* place;
      const without = yield* make({ tool: "/no/such/container" });
      expect(yield* reason(without.make(spec))).toBe("missing");
      expect(yield* reason(without.open(spec))).toBe("missing");
    }),
  ),
);
