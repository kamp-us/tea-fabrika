// A1 (ticket 4199): the authority a laptop is asked to trust has exactly the fields that a real Mac was shown to keep to.
import { X509Certificate } from "node:crypto";

import { expect, it } from "@effect/vitest";
import { runsFor } from "@kalfa/quality/vitest";
import { Arbitrary, Effect, Schema } from "effect";

import {
  earlier,
  extensionsOf,
  hex,
  hosts,
  keyName,
  remade,
  respelled,
  wrongs,
} from "./Authority.test-support.ts";
import { limit, makeAuthority } from "./Authority.ts";

// Made by openssl 3.0.13 from the lines `limitedFields("mini.local")` of the Mac test in ticket 4199.
const fixture = `-----BEGIN CERTIFICATE-----
MIIB7zCCAZagAwIBAgIUFThfchygSV9y8dpTsryW/ebMfUgwCgYIKoZIzj0EAwIw
IDEeMBwGA1UEAwwVS2FsZmEgcHJvamVjdCBleGFtcGxlMCAXDTI2MTIyMjE4NDYx
NVoYDzIxMjYxMTI4MTg0NjE1WjAgMR4wHAYDVQQDDBVLYWxmYSBwcm9qZWN0IGV4
YW1wbGUwWTATBgcqhkjOPQIBBggqhkjOPQMBBwNCAARdbgHXcOOBXi+fBdxHlTgG
K2BO5euBHXqcAbX6i7tUU0JZ5fewTUNEu1zpC+WftpKe3rpGxP506RGfKJ3adVJ6
o4GrMIGoMBIGA1UdEwEB/wQIMAYBAf8CAQAwDgYDVR0PAQH/BAQDAgEGMBMGA1Ud
JQQMMAoGCCsGAQUFBwMBMB0GA1UdDgQWBBQbT6T6kWzB527LdmYTj2zMKmHA/zBO
BgNVHR4BAf8ERDBCoA4wDIIKbWluaS5sb2NhbKEwMAqHCAAAAAAAAAAAMCKHIAAA
AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAMAoGCCqGSM49BAMCA0cAMEQC
IAVZBmBDidQzz0ls8e9qwZY9uoRn6cAQZYPMdbJoXxi5AiAVH3GfZvxzEctj8wCl
wCrBo3e8TLV0Bg+5GC9EVqs9tg==
-----END CERTIFICATE-----
`;
const project = "7c0c8a5e-6a5e-4a37-9a51-a2d35e3f0b11";
const weeks = 7 * 86_400_000;
const lives = Arbitrary.schema(Schema.Int.check(Schema.isBetween({ minimum: 13, maximum: 2_000 })));

// Plants: leave out the IPv6 addresses; leave out a critical mark; make it with `selfsigned`, which drops the limit.
it("A1 pinned: the product's fields, marks and order are the bytes openssl wrote from the Mac test's lines", async () => {
  const { cert } = await makeAuthority({
    project,
    hostname: "mini.local",
    expires: Date.now() + 104 * weeks,
  });
  const theirs = extensionsOf(fixture);
  expect(theirs).toHaveLength(5);
  const same = (pem: string) =>
    extensionsOf(pem).map(({ type, rawData }) =>
      // The key differs, so its name is compared by the rule for it.
      type === "2.5.29.14" ? "0414" + keyName(pem) : hex(rawData),
    );
  const [mine, wanted] = [same(cert), same(fixture)];
  expect(hex(extensionsOf(cert)[3]!.value)).toBe(mine[3]);
  expect(hex(theirs[3]!.value)).toBe(wanted[3]);
  mine[3] = wanted[3]!;
  expect(mine).toEqual(wanted);
  expect(limit(fixture, { project: "example", hostname: "mini.local" })).toBe("exact");
});

// Plants: the ones above; write the name as it was typed; keep the project's id out of the name.
it.effect.prop(
  "A1 for any host name and lifetime: P-256, SHA-256, signed by itself, named after its project, and it lasts as long as it was asked to",
  { hostname: hosts, life: lives },
  ({ hostname, life }) =>
    Effect.promise(async () => {
      const expires = Date.now() + life * weeks;
      const { key, cert } = await makeAuthority({ project, hostname, expires });
      const read = new X509Certificate(cert);
      expect(limit(cert, { project, hostname })).toBe("exact");
      expect(limit(cert, { project, hostname: hostname.toUpperCase() })).toBe("exact");
      expect(limit(cert, { project, hostname: "x." + hostname })).toBe("other");
      expect(limit(cert, { project, hostname: "a" + hostname })).toBe("other");
      expect(read.publicKey.asymmetricKeyDetails?.namedCurve).toBe("prime256v1");
      expect(read.signatureAlgorithm).toBe("ecdsa-with-SHA256");
      expect(read.verify(read.publicKey)).toBe(true);
      expect(read.subject).toBe("CN=Kalfa project " + project);
      expect(read.issuer).toBe(read.subject);
      expect(Math.abs(read.validToDate.getTime() - expires)).toBeLessThan(1000);
      expect(key).toMatch(/^-----BEGIN PRIVATE KEY-----\n/u);
      expect(extensionsOf(cert)).toHaveLength(5);
    }),
  { arbitrary: { runs: runsFor({ fast: 40, full: 200 }) } },
);

// Plants, one each: compare the names alone; leave out the marks; the order; the count; the curve; the hash; the signer;
// the exact spelling.
it.effect.prop(
  "A1 an authority with one thing changed is not the one that was shown to keep its limit",
  { hostname: hosts },
  ({ hostname }) =>
    Effect.promise(async () => {
      const made = await makeAuthority({ project, hostname, expires: Date.now() + weeks });
      const { cert } = made;
      expect(limit(await remade(cert, hostname), { project, hostname })).toBe("exact");
      for (const how of wrongs)
        expect(limit(await remade(cert, hostname, how), { project, hostname }), how).toBe("other");
      expect(limit(respelled(made), { project, hostname }), "written another way").toBe("other");
      expect(limit((await earlier(project)).cert, { project, hostname })).toBe("none");
      for (const text of ["", "x", cert.slice(0, 200)])
        expect(limit(text, { project, hostname })).toBe("other");
    }),
  { arbitrary: { runs: runsFor({ fast: 4, full: 20 }) } },
);

const word = Arbitrary.schema(Schema.String.check(Schema.isPattern(/^[A-Za-z0-9 .-]{1,40}$/u)));
// Plants: leave the subject out of the comparison; look only for the common name in it; compare it as text.
it.effect.prop(
  "A1 the authority's name is compared too: exactly one common name, for this project",
  {
    hostname: hosts,
    id: Arbitrary.schema(Schema.Union([Schema.String, Schema.Literal(project)])),
    word,
  },
  ({ hostname, id, word }) =>
    Effect.promise(async () => {
      const { cert } = await makeAuthority({ project, hostname, expires: Date.now() + weeks });
      const read = async (subject: Parameters<typeof remade>[3], issuer = subject) =>
        limit(await remade(cert, hostname, undefined, subject, issuer), { project, hostname });
      const text = (utf8String: string) => [{ utf8String }];
      const name = "Kalfa project " + project;
      expect(await read([{ CN: text(name) }])).toBe("exact");
      const others: Record<string, Parameters<typeof remade>[3]> = {
        "another common name": [{ CN: text(word) }],
        "more in the common name": [{ CN: text(name + word) }],
        "another spelling": [{ CN: text(name.toUpperCase()) }],
        "another kind of text": [{ CN: [{ printableString: name }] }],
        "a part before": [{ O: text(word) }, { CN: text(name) }],
        "a part after": [{ CN: text(name) }, { OU: text(word) }],
        "a part beside": [{ CN: text(name), O: text(word) }],
        "a second common name": [{ CN: text(name) }, { CN: text(word) }],
        "no common name": [{ O: text(name) }],
        "no name": [],
        ...(id === project ? {} : { "another project": [{ CN: text("Kalfa project " + id) }] }),
      };
      for (const [how, subject] of Object.entries(others))
        expect(await read(subject), how).toBe("other");
      // The two names count as one for the signature check. Each must still be the exact one.
      const [exact, like] = [[{ CN: text(name) }], [{ CN: text(name.toUpperCase()) }]];
      expect(await read(exact, like), "another spelling of the issuer").toBe("other");
      expect(await read(like, exact), "another spelling of the subject").toBe("other");
      if (id !== project)
        expect(limit(cert, { project: id, hostname }), "asked for another project").toBe("other");
    }),
  { arbitrary: { runs: runsFor({ fast: 10, full: 60 }) } },
);
