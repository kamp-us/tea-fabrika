/**
 * The relationship store: the settings file's rows, handed to the memory store when the Worker starts (ticket 2667). The one product
 * file of fabrikalfa that imports `@kalfa/permissions/memory`; no lint rule holds that since ticket 3660.
 */
import type { RelationshipStore } from "@kalfa/permissions";
import * as MemoryStore from "@kalfa/permissions/memory";
import type { Layer } from "effect";

import { model } from "./Model.ts";
import type { Row } from "./Settings.ts";

/**
 * The store over the settings' rows. A row the model refuses throws here, naming it; the settings' own check refuses such a row first.
 *
 * @category layers
 */
export const layer = (rows: ReadonlyArray<Row>): Layer.Layer<RelationshipStore> =>
  MemoryStore.layer(model, rows);
