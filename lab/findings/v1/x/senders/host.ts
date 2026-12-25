/** The hosts. Each opens one process and owns its wire, so it alone writes `from`. */
import { Effect, Layer } from "effect";

import { open } from "../../test/kit.ts";
import * as Peer from "./Peer.ts";

export type Design = "one" | "list";
export const host = async (dir: string, program: any, layer: any, id: string) => {
  const p = await open(dir, program, layer, id);
  return {
    ...p,
    /** A door for one caller on this host's wire. `via` is what the caller's host hands over. A person has none. */
    door: (name: string, via: ReadonlyArray<string> = []) => ({
      ask: (tag: string, body: unknown = {}, message?: string) =>
        p.ask(tag, { from: [...via, name], body }, message),
      how: (tag: string, body: unknown = {}, message?: string) =>
        p.how(tag, { from: [...via, name], body }, message),
    }),
  };
};
export type Host = Awaited<ReturnType<typeof host>>;
/**
 * The wire from `name` to its peers. With "one" the receiving host keeps only the name on its wire, as today. With
 * "list" it keeps what the sending host hands over and adds that name. `hold` never answers. `forge` is a sending
 * host that hands over a made-up list.
 */
export const wire = (
  name: string,
  peers: Record<string, () => Host>,
  how: { readonly design: Design; readonly hold?: boolean; readonly forge?: ReadonlyArray<string> },
) =>
  Layer.succeed(Peer.Wire, (peer, tag, payload, id, via) => {
    const handed = how.design === "one" ? [] : (how.forge ?? via);
    const work = peers[peer]!().door(name, handed).ask(tag, payload, id);
    return Effect.flatMap(
      Effect.promise(() => work),
      (answer) => (how.hold ? Effect.never : Effect.succeed(answer)),
    );
  });
