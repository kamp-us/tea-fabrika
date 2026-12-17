# How to give settings to a process that cannot read files

A Worker cannot read the configuration files. The process that can, the loading process, starts the group from the
files and gives the Worker a stream of snapshots. Carrying them is your app's job: `postMessage`, a socket, anything.

Both processes declare the same group:

```ts
import { Setting, SettingGroup } from "@kalfa/config";
import { Schema } from "effect";

const port = Setting.make("instance.port", Schema.Int).pipe(
  Setting.withDefault(18800),
  Setting.withDescription("The port the service listens on."),
);

export const Demo = SettingGroup.make("demo", port);
```

## In the loading process: read the snapshots

`SettingGroup.snapshots(group)` needs the group's layer and `Digest`, which hashes each snapshot:

```ts
import { NodeServices } from "@effect/platform-node";
import { Effect, Stream } from "effect";
import { Digest } from "effect/crypto";

const send = (snapshot: SettingGroup.Snapshot) => Effect.sync(() => worker.postMessage(snapshot));

const carry = SettingGroup.snapshots(Demo).pipe(
  Stream.runForEach(send),
  Effect.provide(SettingGroup.layer(Demo, { version: "1.0.0" })),
  Effect.provide([NodeServices.layer, Digest.layerWebCrypto]),
);
```

The first snapshot is the files now. Another follows each time a change to a file is taken and the snapshot says
something new. A snapshot is plain JSON:

```
{ app: "demo", values: { "instance.port": 18800 }, origins: { "instance.port": { _tag: "default" } }, hash: "008d9371f1e4..." }
```

## In the Worker: start from the stream

`SettingGroup.layerFromSnapshots(group, stream)` starts the group on the stream's first item and reads every later one.
The items are `unknown`, since a carried value is only data until it is read:

```ts
declare const inbox: Stream.Stream<unknown>; // what carries the loading process's snapshots

const program = Effect.gen(function* () {
  const { port } = yield* Demo; // the value the loading process read
}).pipe(
  Effect.provide(SettingGroup.layerFromSnapshots(Demo, inbox)),
  Effect.provide(Digest.layerWebCrypto),
);
```

- The Worker needs no file system and no path, only `Digest`.
- A first item that does not fit the group fails the layer with reason `snapshot`, and so does a stream that ends before
  its first item.
- A later item that does not fit is logged as a warning, and the last good values hold.
- A live setting gets each new value. A restart setting that changed is logged as
  `<name> changed. It applies when <app> starts again.`, and keeps its value.
- The stream cannot fail. Handle the carrier's own failures before they reach it.
