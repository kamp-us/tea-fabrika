/**
 * The entry point `@kalfa/ledger/transport`: the remote ledger over a connection to the app, as two halves on one wire (decision 0076).
 *
 * **Details**
 *
 * The command's half, `layer(log)`, gives the `RemoteLedger` over a socket the app's gateway has already signed in, and names its log once, when it opens. The
 * app's half, `serve`, answers every call on a connection from the `Logs` it serves, the app's own log and the span log. The wire is Transport's own frames,
 * through `@kalfa/transport`, an optional peer: only an app or a command that imports this entry point loads it (decision 0048).
 */
export {
  /**
   * @category layers
   */
  layer,
} from "./Remote.ts";

export {
  /**
   * @category services
   */
  Logs,
  /**
   * @category serving
   */
  serve,
} from "./Serve.ts";

export {
  /**
   * @category models
   */
  Log,
} from "./internal/wire.ts";
