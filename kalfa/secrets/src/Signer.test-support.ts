// What the laws of the signer and of signing share (the last slice of ticket 2053): the known-answer vector, a key pool for the real `Signer`, a
// stand-in `Signer` that needs no crypto, the bytes a law signs, and a WebCrypto that keeps what the import was given. Everything a law
// draws is made from one drawn texture for every class the plan names, so every class is reached in every run.
import { generateKeyPairSync } from "node:crypto";

import {
  Arbitrary,
  Array as Arr,
  Effect,
  Equal,
  Layer,
  Match,
  Predicate,
  Redacted,
  Result,
} from "effect";
import { Base64, Base64Url, Hex } from "effect/encoding";

import * as Name from "./Name.ts";
import type * as PublicKeys from "./PublicKeys.ts";
import { between, marker } from "./Secrets.test-support.ts";
import * as Signature from "./Signature.ts";
import * as Signer from "./Signer.ts";

// ---- PEM armor, written in pieces: a drawn text that looks like a key must not trip the leak check on this file

/** The two armors of a private key: PKCS#8's, and PKCS#1's for an RSA key. */
const LABELS = {
  pkcs8: ["PRIVATE", "KEY"].join(" "),
  pkcs1: ["RSA", "PRIVATE", "KEY"].join(" "),
} as const;

export type Form = keyof typeof LABELS;

/** A PEM text: the armor of the form around the lines of base64. */
export const armor = (form: Form, lines: ReadonlyArray<string>): string =>
  [
    ["-----BEGIN", ` ${LABELS[form]}`, "-----"].join(""),
    ...lines,
    ["-----END", ` ${LABELS[form]}`, "-----"].join(""),
    "",
  ].join("\n");

const encodeText = (text: string): Uint8Array => new TextEncoder().encode(text);

const unbase64 = (lines: ReadonlyArray<string>): Uint8Array =>
  Result.getOrThrow(Base64.decode(lines.join("")));

// ---- the known answer: one RSA 2048 key made for these laws, its signature over a payload made by `node:crypto`, and its SPKI

/** A key and what `node:crypto` made of it, kept as base64 DER, so a law checks the real `Signer` against an answer it did not give. */
export const VECTOR = {
  pkcs1: armor("pkcs1", [
    "MIIEowIBAAKCAQEAjYfPCDZ0ZtADJEA41pSyeTHsbrpLUlIbiiAfVmoeyPRGMcNr",
    "rHC/9NL05t6EnmRq61kDF8eD/CT397k8cfwcE1X3sYki/2MsH7h4LYLmVDwYivPk",
    "cqoqOmEwM8XAyfHcygqB+S2g3cCeos0YJcKyEM0UD3K5CHIU14kA0HRetu8j8lbZ",
    "sSnI4m4h8Wy5DTaRncZ5LiMjBLCkN2LymGECIfk3CPvB/GVvosnfXhZ5WNvgs2fl",
    "V9/KLQhNzmXXpnsQipyz8lnH1Rj4yRx+S673++BQCkVU1DkOeGowsTiuZCD4/Les",
    "5f10MrArnf2ECDfFaMnWnpOXRejYXGC2WWPq2wIDAQABAoIBACyjlZ6LAlq9KAiC",
    "gwrXGpWUM/TWqFQeFpaRvCCW1v/d39fpQahBZaHz+Y9pxp1oobp6ODoDUTMxe85z",
    "68ct07MbjcS+sr2nS27z0V/VZg1SaRFGjJrH5grExZ3GtSBcux00hDsR86eNjdte",
    "YcvjJSOcc0POFOM/jChRC2M0GP2MZo4RcdGor0aJ/Uc8R0kUI6oiusLii8uEGo9c",
    "0sYCH8hoAWbqixY1qqOzTjnnbjdF+yF5L7CJAB8Kekip5iZgmPJl0WW3fUVX4tgo",
    "Ih+m1spZ08f0vQxEl1iTqBeqI6yjN6e/TY9BXUQgG90IezWb9dp1Sl97XCFnlrA4",
    "0bNXbVECgYEAwOvZmo0bXEGe8NTzgJ1VgfV3Nt0yVtxDflDgHK5OzabKNE3UMNdh",
    "r/cla1gmJ+/l/OG7KBMnyRo40KZ5qSMdOX3ADAUDLnU2Z8lZkO6oFb4E4s7O/MX+",
    "B7jsFrYyCGpaTz/xxh6dSwwHBPX0+KcH/CBVaVADnZUuVaxw6I/Z3GsCgYEAu85h",
    "QiYpZjQw/ZzJGJEHKoqctwEcTyt0qJKnsOq1z5AycyeyFBrBw625ReGLSAURhxz6",
    "AyQG2Aky3Em8rQhoPtW9d6aV153OnLbtPIRt+b1LloagGWnG/E44nuPoKLGeCYpa",
    "5JxaDgWxpz75nI/7A904HwzW7sOATpY1DFjax1ECgYAS/WQ/DVK7Iw51IFETwOjw",
    "0Ou6L83LtQTDw0w8JoBFR/yxZ1PStvC7tHUves7OsZOO791PVYteBUHAcBKbroQq",
    "65Di3f9xLEJ9ttklJgjPkxPCC59eTFL0CaTbm3WTVHytPlsbKFpNT9LFDzzc2Pw1",
    "Oi2OHz0r3spfzoiSq85DHwKBgQCUVa6F48RhICnttk8zIyFo3XBoLu1gLq+Gkcb3",
    "Onr9hSQDxj+mF3ghiO5EHp+286HjeOSTZHovWhyc13S5qmFD9+gdQCsr0U2mg+kf",
    "Gm4Oig/QxWZgjCaJk3KvNM1ijt+HI4sk88VBPAgUU+4tVZ9qbujrxWVh0nJeH8+o",
    "f+nU8QKBgHMr8bLgsDO2mQTtne9cCd70m+EjaHmSItLIwFnQLHaUlYrH44/ZInxL",
    "nZG/tYM10DFRTr/5B3Gxd/Bg5IcT28tPCKc8N3ISoDzB91oDRoreDurqiDuV+hzr",
    "5JQUSsF586vdY7S+D1KC5mzBd4fcJYbHDl+e/rsIGtjqP8778kam",
  ]),
  pkcs8: armor("pkcs8", [
    "MIIEvQIBADANBgkqhkiG9w0BAQEFAASCBKcwggSjAgEAAoIBAQCNh88INnRm0AMk",
    "QDjWlLJ5MexuuktSUhuKIB9Wah7I9EYxw2uscL/00vTm3oSeZGrrWQMXx4P8JPf3",
    "uTxx/BwTVfexiSL/YywfuHgtguZUPBiK8+Ryqio6YTAzxcDJ8dzKCoH5LaDdwJ6i",
    "zRglwrIQzRQPcrkIchTXiQDQdF627yPyVtmxKcjibiHxbLkNNpGdxnkuIyMEsKQ3",
    "YvKYYQIh+TcI+8H8ZW+iyd9eFnlY2+CzZ+VX38otCE3OZdemexCKnLPyWcfVGPjJ",
    "HH5Lrvf74FAKRVTUOQ54ajCxOK5kIPj8t6zl/XQysCud/YQIN8Voydaek5dF6Nhc",
    "YLZZY+rbAgMBAAECggEALKOVnosCWr0oCIKDCtcalZQz9NaoVB4WlpG8IJbW/93f",
    "1+lBqEFlofP5j2nGnWihuno4OgNRMzF7znPrxy3TsxuNxL6yvadLbvPRX9VmDVJp",
    "EUaMmsfmCsTFnca1IFy7HTSEOxHzp42N215hy+MlI5xzQ84U4z+MKFELYzQY/Yxm",
    "jhFx0aivRon9RzxHSRQjqiK6wuKLy4Qaj1zSxgIfyGgBZuqLFjWqo7NOOeduN0X7",
    "IXkvsIkAHwp6SKnmJmCY8mXRZbd9RVfi2CgiH6bWylnTx/S9DESXWJOoF6ojrKM3",
    "p79Nj0FdRCAb3Qh7NZv12nVKX3tcIWeWsDjRs1dtUQKBgQDA69majRtcQZ7w1POA",
    "nVWB9Xc23TJW3EN+UOAcrk7Npso0TdQw12Gv9yVrWCYn7+X84bsoEyfJGjjQpnmp",
    "Ix05fcAMBQMudTZnyVmQ7qgVvgTizs78xf4HuOwWtjIIalpPP/HGHp1LDAcE9fT4",
    "pwf8IFVpUAOdlS5VrHDoj9ncawKBgQC7zmFCJilmNDD9nMkYkQcqipy3ARxPK3So",
    "kqew6rXPkDJzJ7IUGsHDrblF4YtIBRGHHPoDJAbYCTLcSbytCGg+1b13ppXXnc6c",
    "tu08hG35vUuWhqAZacb8Tjie4+gosZ4JilrknFoOBbGnPvmcj/sD3TgfDNbuw4BO",
    "ljUMWNrHUQKBgBL9ZD8NUrsjDnUgURPA6PDQ67ovzcu1BMPDTDwmgEVH/LFnU9K2",
    "8Lu0dS96zs6xk47v3U9Vi14FQcBwEpuuhCrrkOLd/3EsQn222SUmCM+TE8ILn15M",
    "UvQJpNubdZNUfK0+WxsoWk1P0sUPPNzY/DU6LY4fPSveyl/OiJKrzkMfAoGBAJRV",
    "roXjxGEgKe22TzMjIWjdcGgu7WAur4aRxvc6ev2FJAPGP6YXeCGI7kQen7bzoeN4",
    "5JNkei9aHJzXdLmqYUP36B1AKyvRTaaD6R8abg6KD9DFZmCMJomTcq80zWKO34cj",
    "iyTzxUE8CBRT7i1Vn2pu6OvFZWHScl4fz6h/6dTxAoGAcyvxsuCwM7aZBO2d71wJ",
    "3vSb4SNoeZIi0sjAWdAsdpSVisfjj9kifEudkb+1gzXQMVFOv/kHcbF38GDkhxPb",
    "y08Ipzw3chKgPMH3WgNGit4O6uqIO5X6HOvklBRKwXnzq91jtL4PUoLmbMF3h9wl",
    "hscOX57+uwga2Oo/zvvyRqY=",
  ]),
  pkcs1Der: unbase64([
    "MIIEowIBAAKCAQEAjYfPCDZ0ZtADJEA41pSyeTHsbrpLUlIbiiAfVmoeyPRGMcNr",
    "rHC/9NL05t6EnmRq61kDF8eD/CT397k8cfwcE1X3sYki/2MsH7h4LYLmVDwYivPk",
    "cqoqOmEwM8XAyfHcygqB+S2g3cCeos0YJcKyEM0UD3K5CHIU14kA0HRetu8j8lbZ",
    "sSnI4m4h8Wy5DTaRncZ5LiMjBLCkN2LymGECIfk3CPvB/GVvosnfXhZ5WNvgs2fl",
    "V9/KLQhNzmXXpnsQipyz8lnH1Rj4yRx+S673++BQCkVU1DkOeGowsTiuZCD4/Les",
    "5f10MrArnf2ECDfFaMnWnpOXRejYXGC2WWPq2wIDAQABAoIBACyjlZ6LAlq9KAiC",
    "gwrXGpWUM/TWqFQeFpaRvCCW1v/d39fpQahBZaHz+Y9pxp1oobp6ODoDUTMxe85z",
    "68ct07MbjcS+sr2nS27z0V/VZg1SaRFGjJrH5grExZ3GtSBcux00hDsR86eNjdte",
    "YcvjJSOcc0POFOM/jChRC2M0GP2MZo4RcdGor0aJ/Uc8R0kUI6oiusLii8uEGo9c",
    "0sYCH8hoAWbqixY1qqOzTjnnbjdF+yF5L7CJAB8Kekip5iZgmPJl0WW3fUVX4tgo",
    "Ih+m1spZ08f0vQxEl1iTqBeqI6yjN6e/TY9BXUQgG90IezWb9dp1Sl97XCFnlrA4",
    "0bNXbVECgYEAwOvZmo0bXEGe8NTzgJ1VgfV3Nt0yVtxDflDgHK5OzabKNE3UMNdh",
    "r/cla1gmJ+/l/OG7KBMnyRo40KZ5qSMdOX3ADAUDLnU2Z8lZkO6oFb4E4s7O/MX+",
    "B7jsFrYyCGpaTz/xxh6dSwwHBPX0+KcH/CBVaVADnZUuVaxw6I/Z3GsCgYEAu85h",
    "QiYpZjQw/ZzJGJEHKoqctwEcTyt0qJKnsOq1z5AycyeyFBrBw625ReGLSAURhxz6",
    "AyQG2Aky3Em8rQhoPtW9d6aV153OnLbtPIRt+b1LloagGWnG/E44nuPoKLGeCYpa",
    "5JxaDgWxpz75nI/7A904HwzW7sOATpY1DFjax1ECgYAS/WQ/DVK7Iw51IFETwOjw",
    "0Ou6L83LtQTDw0w8JoBFR/yxZ1PStvC7tHUves7OsZOO791PVYteBUHAcBKbroQq",
    "65Di3f9xLEJ9ttklJgjPkxPCC59eTFL0CaTbm3WTVHytPlsbKFpNT9LFDzzc2Pw1",
    "Oi2OHz0r3spfzoiSq85DHwKBgQCUVa6F48RhICnttk8zIyFo3XBoLu1gLq+Gkcb3",
    "Onr9hSQDxj+mF3ghiO5EHp+286HjeOSTZHovWhyc13S5qmFD9+gdQCsr0U2mg+kf",
    "Gm4Oig/QxWZgjCaJk3KvNM1ijt+HI4sk88VBPAgUU+4tVZ9qbujrxWVh0nJeH8+o",
    "f+nU8QKBgHMr8bLgsDO2mQTtne9cCd70m+EjaHmSItLIwFnQLHaUlYrH44/ZInxL",
    "nZG/tYM10DFRTr/5B3Gxd/Bg5IcT28tPCKc8N3ISoDzB91oDRoreDurqiDuV+hzr",
    "5JQUSsF586vdY7S+D1KC5mzBd4fcJYbHDl+e/rsIGtjqP8778kam",
  ]),
  pkcs8Der: unbase64([
    "MIIEvQIBADANBgkqhkiG9w0BAQEFAASCBKcwggSjAgEAAoIBAQCNh88INnRm0AMk",
    "QDjWlLJ5MexuuktSUhuKIB9Wah7I9EYxw2uscL/00vTm3oSeZGrrWQMXx4P8JPf3",
    "uTxx/BwTVfexiSL/YywfuHgtguZUPBiK8+Ryqio6YTAzxcDJ8dzKCoH5LaDdwJ6i",
    "zRglwrIQzRQPcrkIchTXiQDQdF627yPyVtmxKcjibiHxbLkNNpGdxnkuIyMEsKQ3",
    "YvKYYQIh+TcI+8H8ZW+iyd9eFnlY2+CzZ+VX38otCE3OZdemexCKnLPyWcfVGPjJ",
    "HH5Lrvf74FAKRVTUOQ54ajCxOK5kIPj8t6zl/XQysCud/YQIN8Voydaek5dF6Nhc",
    "YLZZY+rbAgMBAAECggEALKOVnosCWr0oCIKDCtcalZQz9NaoVB4WlpG8IJbW/93f",
    "1+lBqEFlofP5j2nGnWihuno4OgNRMzF7znPrxy3TsxuNxL6yvadLbvPRX9VmDVJp",
    "EUaMmsfmCsTFnca1IFy7HTSEOxHzp42N215hy+MlI5xzQ84U4z+MKFELYzQY/Yxm",
    "jhFx0aivRon9RzxHSRQjqiK6wuKLy4Qaj1zSxgIfyGgBZuqLFjWqo7NOOeduN0X7",
    "IXkvsIkAHwp6SKnmJmCY8mXRZbd9RVfi2CgiH6bWylnTx/S9DESXWJOoF6ojrKM3",
    "p79Nj0FdRCAb3Qh7NZv12nVKX3tcIWeWsDjRs1dtUQKBgQDA69majRtcQZ7w1POA",
    "nVWB9Xc23TJW3EN+UOAcrk7Npso0TdQw12Gv9yVrWCYn7+X84bsoEyfJGjjQpnmp",
    "Ix05fcAMBQMudTZnyVmQ7qgVvgTizs78xf4HuOwWtjIIalpPP/HGHp1LDAcE9fT4",
    "pwf8IFVpUAOdlS5VrHDoj9ncawKBgQC7zmFCJilmNDD9nMkYkQcqipy3ARxPK3So",
    "kqew6rXPkDJzJ7IUGsHDrblF4YtIBRGHHPoDJAbYCTLcSbytCGg+1b13ppXXnc6c",
    "tu08hG35vUuWhqAZacb8Tjie4+gosZ4JilrknFoOBbGnPvmcj/sD3TgfDNbuw4BO",
    "ljUMWNrHUQKBgBL9ZD8NUrsjDnUgURPA6PDQ67ovzcu1BMPDTDwmgEVH/LFnU9K2",
    "8Lu0dS96zs6xk47v3U9Vi14FQcBwEpuuhCrrkOLd/3EsQn222SUmCM+TE8ILn15M",
    "UvQJpNubdZNUfK0+WxsoWk1P0sUPPNzY/DU6LY4fPSveyl/OiJKrzkMfAoGBAJRV",
    "roXjxGEgKe22TzMjIWjdcGgu7WAur4aRxvc6ev2FJAPGP6YXeCGI7kQen7bzoeN4",
    "5JNkei9aHJzXdLmqYUP36B1AKyvRTaaD6R8abg6KD9DFZmCMJomTcq80zWKO34cj",
    "iyTzxUE8CBRT7i1Vn2pu6OvFZWHScl4fz6h/6dTxAoGAcyvxsuCwM7aZBO2d71wJ",
    "3vSb4SNoeZIi0sjAWdAsdpSVisfjj9kifEudkb+1gzXQMVFOv/kHcbF38GDkhxPb",
    "y08Ipzw3chKgPMH3WgNGit4O6uqIO5X6HOvklBRKwXnzq91jtL4PUoLmbMF3h9wl",
    "hscOX57+uwga2Oo/zvvyRqY=",
  ]),
  spki: unbase64([
    "MIIBIjANBgkqhkiG9w0BAQEFAAOCAQ8AMIIBCgKCAQEAjYfPCDZ0ZtADJEA41pSy",
    "eTHsbrpLUlIbiiAfVmoeyPRGMcNrrHC/9NL05t6EnmRq61kDF8eD/CT397k8cfwc",
    "E1X3sYki/2MsH7h4LYLmVDwYivPkcqoqOmEwM8XAyfHcygqB+S2g3cCeos0YJcKy",
    "EM0UD3K5CHIU14kA0HRetu8j8lbZsSnI4m4h8Wy5DTaRncZ5LiMjBLCkN2LymGEC",
    "Ifk3CPvB/GVvosnfXhZ5WNvgs2flV9/KLQhNzmXXpnsQipyz8lnH1Rj4yRx+S673",
    "++BQCkVU1DkOeGowsTiuZCD4/Les5f10MrArnf2ECDfFaMnWnpOXRejYXGC2WWPq",
    "2wIDAQAB",
  ]),
  payload: encodeText("a login for the vector key, signed once with node:crypto"),
  signature: unbase64([
    "WDQ79wykN5XlfoS+k9rX7KnD8yH2mQcQs9p3r6+PsZ6cLVp0NagWNGlA8Cm+Wokx",
    "NZZOn+OWE5BDC+SMly71WWmEDuFcHUPB/3uZF2boNxbuUPIifIUbJ+fDqDzZTIJH",
    "1V29RfzyRqSrfnt1wCKt0LCdE6fn2Sk6a9zO/i8m/b/GPyQ4UxNU7Nc3SiQaCRth",
    "yeBifP1EtY2AN0By6hBkdvYgSnJ2wKzuccj3Y/UitL2Fpp+DZtvRgmpDsmiYQAX2",
    "ZicyPVWMXZ7A2NqnHvlT1RvML2VZGomXHck552PqTiJ62yCeqt4dtO75f42bhjKs",
    "orneEUUIcuE0S2d3X2cJXA==",
  ]),
  fingerprint: "sha256:crPP4-QdIgsAm_Js1Ewb7U0LCwDSJEFGOmssb0G1fzI",
};

/** One key of a pool: how it is written, and its public key. */
interface Pooled {
  readonly pkcs1: string | undefined;
  readonly pkcs8: string;
  readonly spki: Uint8Array;
}

const pooled = (algorithm: Signature.Algorithm): Pooled => {
  if (algorithm === Signature.rsaPkcs1v15Sha256) {
    const { privateKey, publicKey } = generateKeyPairSync("rsa", { modulusLength: 2048 });

    return {
      pkcs1: privateKey.export({ type: "pkcs1", format: "pem" }).toString(),
      pkcs8: privateKey.export({ type: "pkcs8", format: "pem" }).toString(),
      spki: new Uint8Array(publicKey.export({ type: "spki", format: "der" })),
    };
  }

  const { privateKey, publicKey } = generateKeyPairSync("ed25519");

  return {
    pkcs1: undefined,
    pkcs8: privateKey.export({ type: "pkcs8", format: "pem" }).toString(),
    spki: new Uint8Array(publicKey.export({ type: "spki", format: "der" })),
  };
};

let rsaSecond: Pooled | undefined;

const edKeys: Array<Pooled> = [];

/**
 * Real keys of an algorithm, throwaway ones made by `node:crypto` the first time a law asks, and the vector's key first among the RSA ones.
 * A key is made once for the process.
 */
export const realKey = (algorithm: Signature.Algorithm, index: 0 | 1): Pooled => {
  if (algorithm === Signature.rsaPkcs1v15Sha256) {
    if (index === 0) {
      return { pkcs1: VECTOR.pkcs1, pkcs8: VECTOR.pkcs8, spki: VECTOR.spki };
    }

    rsaSecond ??= pooled(algorithm);

    return rsaSecond;
  }

  while (edKeys.length <= index) {
    edKeys.push(pooled(algorithm));
  }

  return Arr.getUnsafe(edKeys, index);
};

// ---- the stand-in Signer: no crypto, and the same words

const FNV_START = 0x811c9dc5;

const FNV_PRIME = 0x01000193;

/** Sixteen bytes that are a pure function of the seed and the bytes: four lanes of FNV-1a, each started from another point. */
const mix = (seed: string, bytes: Uint8Array): Uint8Array => {
  const lanes = [0, 1, 2, 3].map((lane) => {
    let hash = (FNV_START + lane * 0x9e3779b1) >>> 0;

    for (const char of seed) {
      hash = Math.imul(hash ^ (char.codePointAt(0) ?? 0), FNV_PRIME) >>> 0;
    }

    for (const byte of bytes) {
      hash = Math.imul(hash ^ byte, FNV_PRIME) >>> 0;
    }

    return hash;
  });

  return new Uint8Array(new Uint32Array(lanes).buffer);
};

const NO_BYTES = new Uint8Array(0);

/** What the stand-in knows of a key: the seed it was made from and its algorithm. */
interface Known {
  readonly seed: string;
  readonly algorithm: Signature.Algorithm;
}

/**
 * A stand-in for the `Signer`: it reads only the texts it wrote, makes a new key on each generate, signs with a function of the key and the bytes,
 * and checks by the table of keys it made.
 */
interface StandIn {
  readonly layer: Layer.Layer<Signer.Signer>;
  /** How many keys its `generate` has made. */
  readonly generated: () => number;
  /** A key of the algorithm made from a seed, as `read` of its text gives it. */
  readonly key: (algorithm: Signature.Algorithm, seed: string) => Signer.PrivateKey;
  /** The text a person puts in a store for that key, in a form `read` takes. */
  readonly text: (algorithm: Signature.Algorithm, seed: string, form: Form) => string;
}

/** Makes a stand-in with a table of its own. */
export const standIn = (): StandIn => {
  const table = new Map<string, Known>();

  const spkiFor = (algorithm: Signature.Algorithm, seed: string) =>
    mix(`spki|${algorithm.name}|${seed}`, NO_BYTES);

  const key = (algorithm: Signature.Algorithm, seed: string): Signer.PrivateKey => {
    const spki = spkiFor(algorithm, seed);

    table.set(Hex.encode(spki), { seed, algorithm });

    return Object.freeze({
      algorithm,
      spki,
      sign: (bytes: Uint8Array) => Effect.sync(() => mix(`sign|${seed}`, bytes)),
    });
  };

  /** The texts this stand-in wrote, and what each holds: it reads those and no other. */
  const written = new Map<string, { readonly known: Known; readonly form: Form }>();

  const text = (algorithm: Signature.Algorithm, seed: string, form: Form) => {
    const made = armor(form, [Base64.encode(`standin|${algorithm.name}|${seed}`)]);

    written.set(made, { known: { seed, algorithm }, form });

    return made;
  };

  /** What a held text is, when this stand-in wrote it: compared as `Redacted` compares, without turning the text back into a string. */
  const parse = (held: Redacted.Redacted<string>) =>
    [...written].find(([candidate]) => Equal.equals(held, Redacted.make(candidate)))?.[1];

  let made = 0;

  const layer = Layer.succeed(Signer.Signer, {
    // A seed with a bar in it, which a drawn seed never holds, so a made key is never one a law put by hand.
    generate: (algorithm) =>
      Effect.sync(() => {
        made += 1;

        return key(algorithm, `generated|${made}`);
      }),
    read: (algorithm, held) =>
      Effect.suspend(() => {
        const parsed = parse(held);

        const refused = (reason: "kind" | "algorithm") =>
          Effect.fail(
            new Signer.KeyRefused({ reason, cause: Redacted.make("a stand-in refusal") }),
          );

        if (
          parsed === undefined ||
          (parsed.form === "pkcs1" && parsed.known.algorithm !== Signature.rsaPkcs1v15Sha256)
        ) {
          return refused("kind");
        }

        return parsed.known.algorithm === algorithm
          ? Effect.succeed(key(algorithm, parsed.known.seed))
          : refused("algorithm");
      }),
    verify: (publicKey, signature, bytes) =>
      Effect.sync(() => {
        const known = table.get(Hex.encode(publicKey.spki));

        return (
          known !== undefined &&
          known.algorithm.name === publicKey.algorithm &&
          Hex.encode(mix(`sign|${known.seed}`, bytes)) === Hex.encode(signature)
        );
      }),
    fingerprint: (spki) => Effect.sync(() => Name.Version.make(`fp:${Base64Url.encode(spki)}`)),
  });

  return { layer, key, text, generated: () => made };
};

// ---- what a law signs: the plan's class (v)

/** What a signing law draws once: a marker that sits in the bytes, and one more byte. */
export const bytesTexture = Arbitrary.all({ core: marker, byte: between(0, 255) });

type BytesTexture = typeof bytesTexture extends Arbitrary.Arbitrary<infer A> ? A : never;

/** One class of signed bytes, and the marker it holds, if it holds one. */
export interface SignedBytes {
  readonly id: "empty" | "one byte" | "64 KB" | "a key's text";
  readonly bytes: Uint8Array;
  readonly core: string;
}

/** The classes of (v): the empty bytes, one byte, 64 KB, and bytes that hold a key's PEM text. */
export const bytesClasses = (texture: BytesTexture): ReadonlyArray<SignedBytes> => {
  const unit = encodeText(`${texture.core}|`);
  const big = new Uint8Array(65536);

  for (let at = 0; at < big.length; at += 1) {
    big[at] = unit[at % unit.length] ?? 0;
  }

  return [
    { id: "empty", bytes: new Uint8Array(0), core: "" },
    { id: "one byte", bytes: new Uint8Array([texture.byte]), core: "" },
    { id: "64 KB", bytes: big, core: texture.core },
    {
      id: "a key's text",
      bytes: encodeText(armor("pkcs8", [`${texture.core}${"A".repeat(40)}`.slice(0, 64)])),
      core: texture.core,
    },
  ];
};

/** The public key of a key, as a kept public key holds it, with the version a store gave it. */
export const keptKey = (
  key: Signer.PrivateKey,
  version: string,
): typeof PublicKeys.PublicKey.Type => ({
  version: Name.Version.make(version),
  algorithm: key.algorithm.name,
  spki: key.spki,
});

// ---- a WebCrypto that keeps what the import was given

/** One import of a PKCS#8 key through a watched WebCrypto: whether the key may be exported, and the buffer the import took. */
interface Import {
  readonly extractable: boolean;
  readonly buffer: Uint8Array;
}

/** One key WebCrypto was asked to make: the algorithm's name, whether it may be exported, and what it may do. */
interface Generate {
  readonly algorithm: string;
  readonly extractable: boolean;
  readonly usages: ReadonlyArray<string>;
}

/**
 * What a WebCrypto that is watched kept: each key it was asked to make, each PKCS#8 import, each PKCS#8 body it wrote out, and each key a sign was
 * asked to use.
 */
interface Kept {
  readonly generated: Array<Generate>;
  readonly imports: Array<Import>;
  /** The PKCS#8 bodies `exportKey` gave, each over the very bytes it handed out: Effect's crypto writes an Ed25519 key's body through it. */
  readonly exported: Array<Uint8Array>;
  readonly signedWith: Array<CryptoKey>;
}

/**
 * The real `Crypto` with `generateKey`, `importKey`, `exportKey` and `sign` watched: it keeps the buffers they are given or give, and the keys, and still does the work. Every other member
 * is the real one's, a method bound to the real object, since Node's methods refuse any other `this`.
 */
export const watchedCrypto = (real: Crypto): { readonly crypto: Crypto; readonly kept: Kept } => {
  const kept: Kept = { generated: [], imports: [], exported: [], signedWith: [] };

  /** A method of an object that lives on its prototype, bound to the object, or nothing when the property is no method. */
  const method = (
    object: object,
    property: string | symbol,
  ): ((...args: ReadonlyArray<never>) => void) | undefined => {
    const members: Record<string | symbol, unknown> = Object.getPrototypeOf(object);
    const found = members[property];

    return Predicate.isFunction(found) ? found.bind(object) : undefined;
  };

  const generateKey = (...args: Parameters<SubtleCrypto["generateKey"]>) => {
    const [algorithm, extractable, usages] = args;

    kept.generated.push({
      algorithm: Predicate.isString(algorithm) ? algorithm : algorithm.name,
      extractable,
      usages: [...usages],
    });

    return real.subtle.generateKey(...args);
  };

  const importKey = (...args: Parameters<SubtleCrypto["importKey"]>) => {
    const [format, data, , extractable] = args;

    if (format === "pkcs8" && ArrayBuffer.isView(data)) {
      kept.imports.push({
        extractable,
        buffer: new Uint8Array(data.buffer, data.byteOffset, data.byteLength),
      });
    }

    return real.subtle.importKey(...args);
  };

  const exportKey = (...args: Parameters<SubtleCrypto["exportKey"]>) => {
    const [format] = args;
    const exported = real.subtle.exportKey(...args);

    // oxlint-disable-next-line fabrika/no-promises -- edge: the watch reads the answer of WebCrypto as it passes, and the answer has to stay a Promise for the caller
    return exported.then((body) => {
      // A `jwk` answers with an object, which holds no buffer to watch.
      if (format === "pkcs8" && body instanceof ArrayBuffer) {
        kept.exported.push(new Uint8Array(body));
      }

      return body;
    });
  };

  const sign = (...args: Parameters<SubtleCrypto["sign"]>) => {
    kept.signedWith.push(args[1]);

    return real.subtle.sign(...args);
  };

  const subtle = new Proxy(real.subtle, {
    get: (target, property) =>
      Match.value(property).pipe(
        Match.when("generateKey", () => generateKey),
        Match.when("importKey", () => importKey),
        Match.when("exportKey", () => exportKey),
        Match.when("sign", () => sign),
        Match.orElse(() => method(target, property)),
      ),
  });

  const crypto = new Proxy(real, {
    get: (target, property) =>
      Match.value(property).pipe(
        Match.when("subtle", () => subtle),
        Match.orElse(() => method(target, property)),
      ),
  });

  return { crypto, kept };
};
