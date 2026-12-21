/**
 * The start check of `Secrets.layer`: each declared secret and signing key meets its route, its store and its store's port before the
 * first use, so a wrong route stops the start and never reaches a store.
 */
import { Data, Effect, Schema } from "effect";

import * as Errors from "../Errors.ts";
import * as Name from "../Name.ts";
import type * as Secret from "../Secret.ts";
import type * as SecretsSettings from "../Settings.ts";
import type * as Signature from "../Signature.ts";
import type * as SigningKey from "../SigningKey.ts";
import type * as Store from "../Store.ts";

/** What an app declares: a secret to fetch or a signing key to sign with. */
export type Declaration = Secret.Any | SigningKey.Any<Signature.Algorithm, any, any>;

/** Where one declaration is routed: its store's id, the item as that store reads it, and the item as the route wrote it. */
interface Address {
  readonly store: typeof Name.StoreId.Type;
  readonly item: unknown;
  readonly text: string;
}

/**
 * Where a declaration is held: a declared secret with the `holds` port of the store it is routed to, a given signing key with the `signs` port of its
 * store, or a generated one with its store's `signs` and `generates`, so a generated key is never routed to a store that cannot make it.
 */
export type Routed = Data.TaggedEnum<{
  Secret: Address & { readonly holds: Store.Holds<any, any> };
  Key: Address & { readonly signs: Store.Signs<any, any> };
  Generated: Address & {
    readonly signs: Store.Signs<any, any>;
    readonly generates: Store.Generates<any, any>;
  };
}>;

export const Routed = Data.taggedEnum<Routed>();

/** The places from the tightest to the loosest. */
const RANK: Readonly<Record<Store.Place, number>> = { store: 0, runtime: 1, memory: 2 };

/**
 * Finds the route of each declaration, in the order they are declared, and fails on the first problem. Two stores with one id, or two
 * declarations of one name, are faults in the code that lists them, so they die. A declaration listed twice is one.
 */
export const start = Effect.fnUntraced(function* (options: {
  readonly stores: ReadonlyArray<Store.Any>;
  readonly declared: ReadonlyArray<Declaration>;
  readonly settings: SecretsSettings.Values;
}) {
  const stores = new Map<string, Store.Any>();

  for (const store of options.stores) {
    if (stores.has(store.id)) {
      return yield* Effect.die(`two stores with one id: ${store.id}`);
    }

    stores.set(store.id, store);
  }

  const declarations = new Map<string, Declaration>();

  for (const declaration of options.declared) {
    const seen = declarations.get(declaration.name);

    if (seen !== undefined && seen !== declaration) {
      return yield* Effect.die(`two declarations with one name: ${declaration.name}`);
    }

    declarations.set(declaration.name, declaration);
  }

  const { routes, privateRoutes = [] } = options.settings;
  const own = new Set(privateRoutes.map((route) => route.name));
  const personal = (store: string) => store === "file" || store === "keychain";
  // Even an unused project route must not shadow or select a person's own store.
  for (const { name: secret, store } of routes) {
    if (own.has(secret))
      return yield* new Errors.RouteRefused({ secret, store, reason: "duplicate" });
    if (personal(store)) return yield* new Errors.RouteRefused({ secret, store, reason: "scope" });
  }
  for (const { name: secret, store, item } of privateRoutes) {
    if (!personal(store)) return yield* new Errors.RouteRefused({ secret, store, reason: "scope" });
    if (store === "file" && item !== secret)
      return yield* new Errors.RouteRefused({ secret, store, reason: "item" });
  }

  const routed = new Map<Declaration, Routed>();

  for (const declaration of declarations.values()) {
    const name = Name.SecretName.make(declaration.name);
    const route = (own.has(name) ? privateRoutes : routes).find((each) => each.name === name);

    if (route === undefined) {
      return yield* new Errors.RouteMissing({ secret: name });
    }

    const store = stores.get(route.store);

    if (store === undefined) {
      return yield* new Errors.RouteRefused({ secret: name, store: route.store, reason: "store" });
    }

    const item = yield* Schema.decodeUnknownEffect(store.item)(route.item).pipe(
      Effect.mapError(
        () => new Errors.RouteRefused({ secret: name, store: route.store, reason: "item" }),
      ),
    );

    const address = { store: route.store, item, text: route.item };

    if ("algorithm" in declaration) {
      const { signs, generates } = store;

      if (signs === undefined) {
        return yield* new Errors.RouteRefused({
          secret: name,
          store: route.store,
          reason: "port",
          port: "signs",
        });
      }

      // Only a generated key needs a store that makes keys; a given one is put in by a person.
      if (declaration.kind === "generated" && generates === undefined) {
        return yield* new Errors.RouteRefused({
          secret: name,
          store: route.store,
          reason: "port",
          port: "generates",
        });
      }

      if (RANK[store.place] > RANK[declaration.place]) {
        return yield* new Errors.RouteRefused({
          secret: name,
          store: route.store,
          reason: "place",
          place: store.place,
        });
      }

      routed.set(
        declaration,
        declaration.kind === "generated" && generates !== undefined
          ? Routed.Generated({ signs, generates, ...address })
          : Routed.Key({ signs, ...address }),
      );
    } else {
      const { holds } = store;

      if (holds === undefined) {
        return yield* new Errors.RouteRefused({
          secret: name,
          store: route.store,
          reason: "port",
          port: "holds",
        });
      }

      routed.set(declaration, Routed.Secret({ holds, ...address }));
    }
  }

  return routed;
});
