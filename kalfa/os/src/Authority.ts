/**
 * A project's own certificate authority, limited to one host name. A person's laptop may trust it for its browser, so
 * its fields are the ones a Mac was shown to keep to (ticket 4199), and `limit` compares each of them.
 */
import {
  createHash,
  createPrivateKey,
  createPublicKey,
  type KeyObject,
  randomBytes,
  X509Certificate,
} from "node:crypto";

import { AsnConvert } from "@peculiar/asn1-schema";
import {
  Certificate,
  GeneralName,
  GeneralSubtree,
  GeneralSubtrees,
  id_ce_nameConstraints,
  NameConstraints,
} from "@peculiar/asn1-x509";
import * as x509 from "@peculiar/x509";

const subtrees = (...names: ConstructorParameters<typeof GeneralName>[0][]) =>
  new GeneralSubtrees(names.map((name) => new GeneralSubtree({ base: new GeneralName(name) })));
/** The one spelling of a host name, as a browser compares it. */
const spelled = (hostname: string) => hostname.toLowerCase();

/** Every field, in order. A name limit covers only the kind of name it lists, so all addresses are left out too. */
const fields = (hostname: string, key: KeyObject) => [
  new x509.BasicConstraintsExtension(true, 0, true),
  new x509.KeyUsagesExtension(x509.KeyUsageFlags.keyCertSign | x509.KeyUsageFlags.cRLSign, true),
  new x509.ExtendedKeyUsageExtension([x509.ExtendedKeyUsage.serverAuth]),
  new x509.SubjectKeyIdentifierExtension(
    // The key's point is the end of its P-256 form.
    createHash("sha1")
      .update(key.export({ type: "spki", format: "der" }).subarray(-65))
      .digest("hex"),
  ),
  new x509.Extension(
    id_ce_nameConstraints,
    true,
    AsnConvert.serialize(
      new NameConstraints({
        permittedSubtrees: subtrees({ dNSName: spelled(hostname) }),
        excludedSubtrees: subtrees({ iPAddress: "0.0.0.0/0" }, { iPAddress: "::/0" }),
      }),
    ),
  ),
];

/** The authority's name in a list of certificates, so a person can find it and two projects stay apart. */
export const authorityName = (project: string) => `Kalfa project ${project}`;

/** The server's certificate names its issuer in the same kind of text. In another kind, a browser finds no match. */
const named = (project: string) => new x509.Name([{ CN: [authorityName(project)] }]);

export const makeAuthority = async (options: {
  readonly project: string;
  readonly hostname: string;
  readonly expires: number;
}): Promise<{ readonly key: string; readonly cert: string }> => {
  const algorithm = { name: "ECDSA", namedCurve: "P-256", hash: "SHA-256" };
  const keys = await crypto.subtle.generateKey(algorithm, true, ["sign", "verify"]);
  const key = createPrivateKey({
    key: Buffer.from(await crypto.subtle.exportKey("pkcs8", keys.privateKey)),
    format: "der",
    type: "pkcs8",
  });
  const serial = randomBytes(16);
  // Positive, and no shorter than it says.
  serial[0] = (serial[0]! & 0x7f) | 0x40;
  const cert = await x509.X509CertificateGenerator.createSelfSigned({
    serialNumber: serial.toString("hex"),
    name: named(options.project),
    notBefore: new Date(),
    notAfter: new Date(options.expires),
    signingAlgorithm: algorithm,
    keys,
    extensions: fields(options.hostname, createPublicKey(key)),
  });
  return {
    key: key.export({ type: "pkcs8", format: "pem" }).toString(),
    cert: new X509Certificate(Buffer.from(cert.rawData)).toString(),
  };
};

/**
 * What a certificate authority can vouch for: `exact` is this project's own, for this host name and nothing else, in the
 * very bytes that `makeAuthority` writes. `none` has no limit on names at all, as homes from before the limit have. Everything else is
 * `other`, also when one field more or less is all that differs.
 */
export const limit = (
  pem: string,
  { project, hostname }: { readonly project: string; readonly hostname: string },
): "exact" | "none" | "other" => {
  try {
    const cert = new X509Certificate(pem);
    const parsed = AsnConvert.parse(cert.raw, Certificate);
    const { subject, issuer } = parsed.tbsCertificate;
    const extensions = Array.from(parsed.tbsCertificate.extensions ?? []);
    if (!extensions.some(({ extnID }) => extnID === id_ce_nameConstraints)) return "none";
    const bytes = (value: unknown) => Buffer.from(AsnConvert.serialize(value));
    const name = Buffer.from(named(project).toArrayBuffer());
    const wanted = fields(hostname, cert.publicKey);
    return bytes(parsed).equals(cert.raw) &&
      extensions.length === wanted.length &&
      wanted.every(({ rawData }, index) => bytes(extensions[index]).equals(Buffer.from(rawData))) &&
      [subject, issuer].every((one) => bytes(one).equals(name)) &&
      cert.publicKey.asymmetricKeyDetails?.namedCurve === "prime256v1" &&
      cert.signatureAlgorithm === "ecdsa-with-SHA256" &&
      cert.checkIssued(cert) &&
      cert.verify(cert.publicKey)
      ? "exact"
      : "other";
  } catch {
    return "other";
  }
};
