/**
 * The entry point `@kalfa/ledger/transport`: the remote ledger over a connection to the app, as two halves on one wire (decision 0076).
 *
 * **Details**
 *
 * The command's half, `layer(log)`, gives the `RemoteLedger` over a socket the app's gateway has already signed in, and names its log once, when it opens. The
 * app's half, `serve`, answers every call on a connection from the `Logs` it serves, the app's own log and the span log. The wire is Transport's own frames,
 * through `@kalfa/transport`, an optional peer: an app or a command that imports this entry point or `@kalfa/ledger/cloudflare` loads it (decision 0048).
 *
 * On Cloudflare the app's half is the Ledger object's own class (`@kalfa/ledger/cloudflare`), which takes the connection once the app's `SignIn` lets it in.
 * A far wait the class parks is answered by the `Wake` the class pushes to that connection and the command's half asking again, or by its recheck.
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

export {
  /**
   * @category constants
   */
  PING,
  /**
   * @category models
   */
  type Signed,
  /**
   * @category models
   */
  type SignIn,
  /**
   * @category constants
   */
  VERSIONS,
} from "./SignIn.ts";
