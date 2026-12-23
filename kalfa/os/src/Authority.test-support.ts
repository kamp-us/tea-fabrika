// Certificate authorities with one thing wrong, and the kind a project had before the limit. None uses the product's own
// list of fields: each starts from a certificate and changes what it says.
import { createHash, createPrivateKey, sign, X509Certificate } from "node:crypto";

import { AsnConvert } from "@peculiar/asn1-schema";
import {
  GeneralName,
  GeneralSubtree,
  GeneralSubtrees,
  id_ce_nameConstraints,
  NameConstraints,
} from "@peculiar/asn1-x509";
import * as x509 from "@peculiar/x509";
import { Arbitrary, Schema } from "effect";
import { generate } from "selfsigned";

const label = "[A-Za-z0-9](?:[A-Za-z0-9-]{0,20}[A-Za-z0-9])?";
/** The names a project computer can have, as a person may type them. */
export const hosts = Arbitrary.schema(
  Schema.String.check(Schema.isPattern(new RegExp(`^${label}\\.local$`, "u"))),
);
export const extensionsOf = (pem: string) => new x509.X509Certificate(pem).extensions;
export const hex = (bytes: ArrayBuffer | Uint8Array) =>
  Buffer.from(bytes as Uint8Array).toString("hex");
/** RFC 5280's first way to name a key: the SHA-1 of its point. */
export const keyName = (pem: string) =>
  createHash("sha1")
    .update(
      new X509Certificate(pem).publicKey.export({ type: "spki", format: "der" }).subarray(-65),
    )
    .digest("hex");

/** Every way the key could be written down: a line of its own file, and the secret number alone. */
export const secretsOf = (pem: string) => {
  const secret = Buffer.from(
    createPrivateKey(pem).export({ format: "jwk" })["d"] as string,
    "base64url",
  );
  return [
    ...pem.split("\n").filter((line) => line && !line.startsWith("-")),
    secret.toString("hex"),
    secret.toString("base64").slice(0, -1),
    secret.toString("base64url"),
  ];
};

type Name = ConstructorParameters<typeof GeneralName>[0];
const all = [{ iPAddress: "0.0.0.0/0" }, { iPAddress: "::/0" }] as const;
const limited = (permitted: readonly Name[], excluded: readonly Name[], critical = true) => {
  const trees = (names: readonly Name[]) =>
    new GeneralSubtrees(names.map((name) => new GeneralSubtree({ base: new GeneralName(name) })));
  return new x509.Extension(
    id_ce_nameConstraints,
    critical,
    AsnConvert.serialize(
      new NameConstraints({
        ...(permitted.length ? { permittedSubtrees: trees(permitted) } : {}),
        ...(excluded.length ? { excludedSubtrees: trees(excluded) } : {}),
      }),
    ),
  );
};

type Fields = readonly x509.Extension[];
interface Shape {
  readonly fields: (own: Fields, host: string) => Fields;
  readonly curve?: "P-384";
  readonly hash?: "SHA-384";
  readonly signer?: "another key";
  readonly issuer?: string;
}
const at = (index: number, change: (field: x509.Extension) => x509.Extension) => (own: Fields) =>
  own.map((field, n) => (n === index ? change(field) : field));
const lax = (field: x509.Extension) => new x509.Extension(field.type, !field.critical, field.value);
const names = (permitted: (host: string) => readonly Name[], excluded: readonly Name[]) => ({
  fields: (own: Fields, host: string) => at(4, () => limited(permitted(host), excluded))(own),
});
const own = (host: string) => [{ dNSName: host }];

/** What is wrong with it. Each is all that is wrong, so nothing but its own check can refuse it. */
const wrong = {
  "no authority field": { fields: (own) => own.slice(1) },
  "no key usage": { fields: (own) => own.toSpliced(1, 1) },
  "no extended key usage": { fields: (own) => own.toSpliced(2, 1) },
  "no key name": { fields: (own) => own.toSpliced(3, 1) },
  "one more field": {
    fields: (own) => [...own, new x509.Extension("1.2.3.4", false, new Uint8Array([5, 0]))],
  },
  "another order": { fields: ([a, b, ...rest]) => [b!, a!, ...rest] },
  "the authority mark is not critical": { fields: at(0, lax) },
  "the key usage is not critical": { fields: at(1, lax) },
  "the extended key usage is critical": { fields: at(2, lax) },
  "the key name is critical": { fields: at(3, lax) },
  "the limit is not critical": { fields: at(4, lax) },
  "authorities under it": {
    fields: at(0, () => new x509.BasicConstraintsExtension(true, 1, true)),
  },
  "any number of authorities under it": {
    fields: at(0, () => new x509.BasicConstraintsExtension(true, undefined, true)),
  },
  "signs more than certificates": {
    fields: at(
      1,
      () =>
        new x509.KeyUsagesExtension(
          x509.KeyUsageFlags.keyCertSign |
            x509.KeyUsageFlags.cRLSign |
            x509.KeyUsageFlags.digitalSignature,
          true,
        ),
    ),
  },
  "for programs and mail too": {
    fields: at(
      2,
      () =>
        new x509.ExtendedKeyUsageExtension([
          x509.ExtendedKeyUsage.serverAuth,
          x509.ExtendedKeyUsage.codeSigning,
        ]),
    ),
  },
  "another key's name": {
    fields: at(3, () => new x509.SubjectKeyIdentifierExtension("00".repeat(20))),
  },
  "another name": names(() => [{ dNSName: "other.local" }], all),
  "a name under it": names((host) => [{ dNSName: `x.${host}` }], all),
  "every name in the house": names(() => [{ dNSName: "local" }], all),
  "a second name": names((host) => [...own(host), { dNSName: "bank.example" }], all),
  "no name": names(() => [], all),
  "every IPv6 address": names(own, [all[0]]),
  "every IPv4 address": names(own, [all[1]]),
  "every address": names(own, []),
  "half of all addresses": names(own, [{ iPAddress: "0.0.0.0/1" }, all[1]]),
  "another curve": { fields: (own) => own, curve: "P-384" },
  "another hash": { fields: (own) => own, hash: "SHA-384" },
  "signed by another key": { fields: (own) => own, signer: "another key" },
  "another issuer": { fields: (own) => own, issuer: "CN=somebody" },
} satisfies Record<string, Shape>;
type Wrong = keyof typeof wrong;
export const wrongs = Object.keys(wrong) as Wrong[];

type Subject = ConstructorParameters<typeof x509.Name>[0];
/** The same authority made again with one thing changed, or nothing. It may also be given another subject. */
export const remade = async (
  pem: string,
  host: string,
  how?: Wrong,
  subject?: Subject,
  issuer = subject,
): Promise<string> => {
  const source = new x509.X509Certificate(pem);
  const shape: Shape = how ? wrong[how] : { fields: (own) => own };
  const make = (curve: string) =>
    crypto.subtle.generateKey({ name: "ECDSA", namedCurve: curve }, true, ["sign", "verify"]);
  const keys = await make(shape.curve ?? "P-256");
  const signer = shape.signer ? await make("P-256") : keys;
  // For another curve too this is the name the check works out, so only its own check of the curve can refuse it.
  const spki = new Uint8Array(await crypto.subtle.exportKey("spki", keys.publicKey));
  const name = new x509.SubjectKeyIdentifierExtension(
    createHash("sha1").update(spki.subarray(-65)).digest("hex"),
  );
  const mine = source.extensions.map((field) => (field.type === name.type ? name : field));
  const made = await x509.X509CertificateGenerator.create({
    serialNumber: source.serialNumber,
    subject: subject === undefined ? source.subjectName : new x509.Name(subject),
    issuer: shape.issuer ?? (issuer === undefined ? source.issuerName : new x509.Name(issuer)),
    notBefore: source.notBefore,
    notAfter: source.notAfter,
    publicKey: keys.publicKey,
    signingKey: signer.privateKey,
    signingAlgorithm: { name: "ECDSA", hash: shape.hash ?? "SHA-256" },
    extensions: [...shape.fields(mine, host.toLowerCase())],
  });
  return new X509Certificate(Buffer.from(made.rawData)).toString();
};

const der = (tag: number, ...parts: readonly Uint8Array[]) => {
  const body = Buffer.concat(parts);
  const size = body.length < 128 ? [body.length] : [0x82, body.length >> 8, body.length & 0xff];
  return Buffer.concat([Buffer.from([tag, ...size]), body]);
};
/** The same authority, signed again over a "critical" mark that is written another way. Two readers may take it apart. */
export const respelled = ({ key, cert }: { readonly key: string; readonly cert: string }) => {
  const { raw } = new X509Certificate(cert);
  const tbs = Buffer.from(raw.subarray(4, 8 + raw.readUInt16BE(6)));
  const mark = tbs.indexOf(Buffer.from("0603551d130101ff", "hex"));
  tbs[mark + 7] = 1;
  const sha256 = Buffer.from("300a06082a8648ce3d040302", "hex");
  const signature = sign("sha256", tbs, key);
  const again = der(0x30, tbs, sha256, der(0x03, Buffer.from([0]), signature));
  return new X509Certificate(again).toString();
};

/** The authority a project made before the limit, with the very call it used. */
export const earlier = async (project: string) => {
  const { private: key, cert } = await generate([{ name: "commonName", value: project }], {
    keyType: "ec",
    algorithm: "sha256",
    notAfterDate: new Date(Date.now() + 520 * 7 * 86_400_000),
    extensions: [
      { name: "basicConstraints", cA: true, critical: true, pathLenConstraint: 0 },
      { name: "keyUsage", keyCertSign: true, cRLSign: true, critical: true },
    ],
  });
  return { key, cert };
};
