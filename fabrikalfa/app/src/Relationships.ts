/**
 * The relationship store: the settings file's rows, handed to the memory store when the Worker starts. The one file allowed to import
 * `@kalfa/permissions/memory` outside tests (`.oxlintrc.json`, ticket 2667).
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
