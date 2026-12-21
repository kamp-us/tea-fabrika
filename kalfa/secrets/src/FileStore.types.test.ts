import { expectTypeOf, it } from "@effect/vitest";
import type { SettingGroup } from "@kalfa/config";
import type { Layer } from "effect";

import * as FileStore from "./FileStore.ts";
import {
  type PublicKeys,
  type Recorder,
  Secrets,
  type SecretsSettings,
  type Signer,
  type Store,
} from "./index.ts";

it("F8 type: the file store needs Files and Signer and the routed layer also needs both recording slots, with no private flags", () => {
  const routed = Secrets.layer({
    stores: [FileStore.store],
    declared: [],
    settings: { routes: [] },
  });
  type Needs = FileStore.Files | Signer.Signer;
  expectTypeOf<Store.Needs<typeof FileStore.store>>().toEqualTypeOf<Needs>();
  expectTypeOf<Layer.Services<typeof routed>>().toEqualTypeOf<
    Needs | PublicKeys.PublicKeys | Recorder.Recorder
  >();
  expectTypeOf<
    keyof SettingGroup.FlagValues<typeof SecretsSettings.all>
  >().toEqualTypeOf<"secrets.routes">();
});
