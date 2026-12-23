/**
 * `trust` and `trust stop`: whether this person's Mac trusts the project's approval page. The keychain and the person's
 * own trust settings are the truth, so both are read again after each change, and no exit code is believed. A setting
 * without its certificate, and a certificate without its setting, are not trust.
 */
import { X509Certificate } from "node:crypto";

import { EntryId, type Ledger, Revision } from "@kalfa/ledger";
import { Effect, Schema, Stream } from "effect";
import { SecureRandom } from "effect/crypto";

import { trust as words } from "./ApprovalWords.ts";
import { authorityName, limit } from "./Authority.ts";
import { certificate, type ConnectionFailed, type ProjectFile, storage } from "./ProjectFile.ts";

/** What macOS answered. No code means that it did not run. */
interface Answer {
  readonly code: number | undefined;
  readonly out: string;
  readonly error: string;
  /** What it wrote in the file. */
  readonly file?: string;
}
/** Runs macOS's own `security`. A command that takes a file gets it last: one with this text, or one to write in. */
export type Security = (
  args: readonly string[],
  file?: { readonly text: string } | "to write",
) => Effect.Effect<Answer>;
interface Trusting {
  readonly ledger: Ledger["Service"];
  /** This laptop's saved, verified project file. */
  readonly file: Effect.Effect<ProjectFile, ConnectionFailed>;
  readonly say: (line: string) => Effect.Effect<void>;
  readonly security: Security;
  /** The login keychain of the person's account, by its full path. */
  readonly keychain: string;
  /** Over SSH macOS can't show its window for the password. */
  readonly place: "at the Mac" | "over SSH" | "not a Mac";
}
export interface PageTrust {
  /** Whether both halves are there now. False when macOS gives no answer that kalfa can read. */
  readonly trusted: Effect.Effect<boolean>;
  /** Asks the person. Their next line is the answer, and `asking` is true until then. */
  readonly trust: Effect.Effect<void, ConnectionFailed>;
  readonly asking: () => boolean;
  /** True once this Mac trusts the page. */
  readonly answer: (typed: string) => Effect.Effect<boolean, ConnectionFailed>;
  readonly stop: Effect.Effect<void, ConnectionFailed>;
  /** Says what is left of a stop that was cut. */
  readonly report: Effect.Effect<void, ConnectionFailed>;
}

const stream = "os/page-trust";
const Row = Schema.TaggedUnion({
  /** Saved before macOS is asked, so a stop finds every certificate that kalfa ever offered. */
  asked: { certificate: Schema.String },
  stopping: {},
  stopped: {},
});
const read = Schema.decodeUnknownEffect(Row);

/** What macOS keeps of one certificate. With `?` its trust settings could not be read, only the keychain. */
type Kept = "trusted" | "certificate" | "setting" | "absent" | "certificate?" | "absent?";
const unread = (kept: Kept | undefined) =>
  kept === undefined || kept === "certificate?" || kept === "absent?";
type Plist = string | readonly Plist[] | ReadonlyMap<string, Plist>;

/** Reads the parts of Apple's XML that a trust export uses, and throws on anything else. */
const plist = (xml: string): Plist => {
  const body = /^\s*(?:<\?xml[^>]*>\s*)?(?:<!DOCTYPE[^>]*>\s*)?<plist[^>]*>([^]*)<\/plist>\s*$/u;
  const tokens = Array.from((body.exec(xml)?.[1] ?? "").matchAll(/<[^>]*>|[^<]+/gu), ([t]) => t);
  const left = tokens.filter((token) => token.trim());
  const take = (wanted?: string) => {
    const token = left.shift();
    if (token === undefined || (wanted !== undefined && token !== wanted))
      throw new Error("unknown trust settings");
    return token;
  };
  const text = (name: string) => {
    const value = left[0]?.startsWith("<") ? "" : take();
    take(`</${name}>`);
    return value;
  };
  const value = (): Plist => {
    const token = take();
    if (token === "<dict/>") return new Map();
    if (token === "<array/>") return [];
    if (token === "<true/>" || token === "<false/>") return token;
    if (token === "<array>") {
      const items: Plist[] = [];
      while (left[0] !== "</array>") items.push(value());
      take();
      return items;
    }
    if (token === "<dict>") {
      const entries = new Map<string, Plist>();
      while (left[0] !== "</dict>") {
        take("<key>");
        entries.set(text("key"), value());
      }
      take();
      return entries;
    }
    const name = /^<(string|integer|data|date)>$/u.exec(token)?.[1];
    if (name === undefined) throw new Error("unknown trust settings");
    return text(name).replaceAll(/\s/gu, "");
  };
  const whole = value();
  if (left.length) throw new Error("unknown trust settings");
  return whole;
};
const entries = (value: Plist | undefined) => {
  if (!(value instanceof Map)) throw new Error("unknown trust settings");
  return value as ReadonlyMap<string, Plist>;
};
const items = (value: Plist | undefined) => {
  if (!Array.isArray(value)) throw new Error("unknown trust settings");
  return value as readonly Plist[];
};
/** Apple's policy for a web server's certificate, 1.2.840.113635.100.1.3. */
const web = "KoZIhvdjZAED";
const forWeb = new Set(["kSecTrustSettingsPolicy", "kSecTrustSettingsPolicyName"]);
const plain = new Set([...forWeb, "kSecTrustSettingsResult", "kSecTrustSettingsAllowedError"]);
/** Whether these settings let a browser trust the certificate. An empty list means for everything. */
const trusting = (settings: readonly Plist[]) => {
  const own = settings.map(entries).filter((setting) => {
    const policy = setting.get("kSecTrustSettingsPolicy");
    return policy === undefined || policy === web;
  });
  const yes = own.filter((setting) => {
    const result = setting.get("kSecTrustSettingsResult");
    return result === undefined || result === "1";
  });
  // A yes for one app or one name alone is no yes for the browser. A no anywhere is a no.
  return (
    settings.length === 0 ||
    (yes.length === own.length &&
      yes.some((setting) => Array.from(setting.keys()).every((key) => plain.has(key))))
  );
};

const pems = /-----BEGIN CERTIFICATE-----([A-Za-z0-9+/=\s]+)-----END CERTIFICATE-----/gu;

export const pageTrust = (options: Trusting): PageTrust => {
  const { ledger, say, security, keychain, place } = options;
  const append = (body: typeof Row.Type) =>
    Effect.sync(() => EntryId.make(SecureRandom.uuidV4Unsafe())).pipe(
      Effect.flatMap((id) => ledger.append(stream, id, { type: body._tag, body })),
      Effect.asVoid,
      Effect.mapError(storage),
    );
  const rows = Stream.runCollect(ledger.read(stream, Revision.make(0))).pipe(
    Effect.flatMap(Effect.forEach((row) => read(row.body))),
    Effect.mapError(storage),
  );

  /** Every certificate in the login keychain, or nothing if the answer can't be read. */
  const certificates = Effect.gen(function* () {
    const { code, out, error } = yield* security(["find-certificate", "-a", "-p", keychain]);
    // The words are the ones for a missing item. A missing keychain says something else, and is no answer.
    if (code === 44 || (code !== 0 && error.includes("specified item could not be found")))
      return new Set<string>();
    if (code !== 0 || out.replaceAll(pems, "").trim()) return undefined;
    return new Set(
      Array.from(out.matchAll(pems), ([, body]) => Buffer.from(body!, "base64").toString("hex")),
    );
  });
  /** This person's own trust settings, by a certificate's SHA-1, or nothing if the answer can't be read. */
  const settings = Effect.gen(function* () {
    const { code, error, file } = yield* security(["trust-settings-export"], "to write");
    if (code !== 0)
      return error.includes("No Trust Settings were found")
        ? new Map<string, boolean>()
        : undefined;
    return yield* Effect.try(() => {
      const list = entries(entries(plist(file ?? "")).get("trustList"));
      return new Map(
        Array.from(list, ([hash, setting]) => [
          hash.toUpperCase(),
          // Apple leaves the list out where it would be empty.
          trusting(items(entries(setting).get("trustSettings") ?? [])),
        ]),
      );
    }).pipe(Effect.orElseSucceed(() => undefined));
  });
  const sha1 = (cert: X509Certificate) => cert.fingerprint.replaceAll(":", "");
  /** What macOS keeps of each of these now, or nothing if the keychain can't be read. */
  const look = Effect.fnUntraced(function* (certs: readonly X509Certificate[]) {
    const found = yield* certificates;
    const set = yield* settings;
    if (!found) return undefined;
    return certs.map((cert): Kept => {
      const here = found.has(cert.raw.toString("hex"));
      if (!set) return here ? "certificate?" : "absent?";
      const setting = set.get(sha1(cert));
      if (!here) return setting === undefined ? "absent" : "setting";
      return setting ? "trusted" : "certificate";
    });
  });
  const see = (cert: X509Certificate) => Effect.map(look([cert]), (kept) => kept?.[0]);
  /** Takes out both halves of exactly this certificate, and says what is left. */
  const takeOut = Effect.fnUntraced(function* (cert: X509Certificate) {
    let now = yield* see(cert);
    if (now === "trusted" || now === "certificate" || now === "certificate?") {
      yield* security(["delete-certificate", "-t", "-Z", sha1(cert), keychain]);
      now = yield* see(cert);
    }
    if (now === "setting") {
      yield* security(["remove-trusted-cert"], { text: cert.toString() });
      now = yield* see(cert);
    }
    return now;
  });

  const current = Effect.gen(function* () {
    const file = yield* options.file;
    return {
      ...file,
      cert: yield* Effect.try({ try: () => new X509Certificate(file.ca), catch: storage }),
    };
  });
  type Current = Effect.Success<typeof current>;
  const cannotTell = ({ project }: Current) => say(words.cannotTell(authorityName(project)));
  /** What to say about something that is left. */
  const left = (kept: readonly Kept[]) =>
    say(kept.some((one) => one === "trusted" || one === "setting") ? words.still : words.leftover);

  /** Set from the question to the answer. */
  let pending: Current | undefined;
  const trust = Effect.gen(function* () {
    pending = undefined;
    const file = yield* current;
    const { name, address, cert } = file;
    const host = new URL(address).hostname;
    const reach = limit(file.ca, { ...file, hostname: host });
    if (reach !== "exact") return yield* say(reach === "none" ? words.oldHome : words.tooWide);
    if (place === "not a Mac") return yield* say(words.notMac);
    yield* certificate(file.ca);
    // Unread settings alone are no reason to stop: with none at all, macOS says so in the person's own language. After a
    // yes there is one, and it can be read.
    const now = yield* see(cert);
    if (now === undefined) return yield* cannotTell(file);
    if (now === "trusted") {
      // An earlier stop that was cut is not wanted any more.
      if ((yield* rows).at(-1)?._tag !== "asked")
        yield* append({ _tag: "asked", certificate: file.ca });
      return yield* say(words.already(name));
    }
    if (place === "over SSH") return yield* say(words.ssh);
    for (const line of words.asking(name, host, cert.validToDate.getTime())) yield* say(line);
    pending = file;
  });
  const answer = Effect.fnUntraced(function* (typed: string) {
    const file = pending;
    pending = undefined;
    if (!file || typed.trim() !== "yes") {
      yield* say(words.nothing);
      return false;
    }
    const { cert, name } = file;
    const before = yield* see(cert);
    if (before !== undefined) {
      yield* append({ _tag: "asked", certificate: file.ca });
      if (before !== "trusted")
        yield* security(["add-trusted-cert", "-r", "trustRoot", "-p", "ssl", "-k", keychain], {
          text: cert.toString(),
        });
    }
    let now = before && (yield* see(cert));
    // A refused password may leave the certificate alone. Only what this run added goes out again.
    if ((before === "absent" || before === "absent?") && now !== undefined && now !== "trusted")
      now = yield* takeOut(cert);
    if (now === undefined || unread(now)) yield* cannotTell(file);
    else if (now === "trusted") yield* say(words.trusts(name));
    else if (now === "absent" || (now === "setting" && before === "setting"))
      yield* say(words.nothing);
    else yield* left([now]);
    return now === "trusted";
  });

  /** Every certificate that kalfa may have offered, and the one the project has now. */
  const offered = Effect.fnUntraced(function* ({ ca }: Current) {
    const all = yield* rows;
    const asked = all.flatMap((row) => (row._tag === "asked" ? [row.certificate] : []));
    const certs = yield* Effect.try({
      try: () => [...asked, ca].map((pem) => new X509Certificate(pem)),
      catch: storage,
    });
    return {
      certs: Array.from(new Map(certs.map((cert) => [cert.raw.toString("hex"), cert])).values()),
      cut: all.at(-1)?._tag === "stopping",
    };
  });
  const stop = Effect.gen(function* () {
    pending = undefined;
    if (place === "not a Mac") return yield* say(words.notMac);
    const file = yield* current;
    const { certs, cut } = yield* offered(file);
    const before = yield* look(certs);
    if (!before) return yield* cannotTell(file);
    const gone = (kept: readonly Kept[]) => kept.every((one) => one === "absent");
    // With no certificate and no word on the settings, there is nothing that kalfa could take out.
    if (before.every((one) => one === "absent?")) return yield* cannotTell(file);
    if (gone(before) && !cut) return yield* say(words.nothing);
    if (!gone(before)) {
      if (place === "over SSH") return yield* say(words.ssh);
      yield* append({ _tag: "stopping" });
      for (const [index, cert] of certs.entries())
        if (before[index] !== "absent" && before[index] !== "absent?") yield* takeOut(cert);
    }
    const now = yield* look(certs);
    if (!now || now.some(unread)) return yield* cannotTell(file);
    if (!gone(now)) return yield* left(now);
    // The keychain is the truth. Without this row, the next start only looks once more.
    yield* Effect.ignore(append({ _tag: "stopped" }));
    yield* say(words.stopped(file.name));
  });
  const report = Effect.gen(function* () {
    if (place === "not a Mac") return;
    const file = yield* current;
    const { certs, cut } = yield* offered(file);
    if (!cut) return;
    const now = yield* look(certs);
    if (!now || now.includes("certificate?")) return yield* cannotTell(file);
    if (now.some((one) => one !== "absent" && one !== "absent?")) yield* left(now);
  });
  return {
    trusted: current.pipe(
      Effect.flatMap(({ cert }) => see(cert)),
      Effect.map((now) => now === "trusted"),
      Effect.orElseSucceed(() => false),
    ),
    trust,
    asking: () => pending !== undefined,
    answer,
    stop,
    report,
  };
};
