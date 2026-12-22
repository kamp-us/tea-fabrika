// A stand-in for macOS's `/usr/bin/security` and one person's login keychain. No test may call the real one. It takes the
// few commands kalfa may use, each written exactly so, and throws on every other: `-d`, `sudo` or another keychain is a
// failed law. What it prints follows Apple's source and published examples, not a run on a Mac.
import { X509Certificate } from "node:crypto";
import { appendFileSync, existsSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";

/** One person's keychain and trust settings. It is plain JSON, so a stand-in program can keep it in a file. */
export interface Keychain {
  readonly certificates: string[];
  /** By a certificate's SHA-1: the XML of its `trustSettings`, or nothing where the entry has none. */
  readonly settings: Record<string, string>;
}
interface Answer {
  readonly code: number | undefined;
  readonly out: string;
  readonly error: string;
  readonly file?: string;
}
/** How far a command comes: as far as it should, only one of its halves, or nowhere. */
export type Reach = "all" | "certificate only" | "setting only" | "none";

export const sha1 = (pem: string) => new X509Certificate(pem).fingerprint.replaceAll(":", "");
const setting = (result: string, policy = "KoZIhvdjZAED", name = "sslServer") => `<dict>
	<key>kSecTrustSettingsPolicy</key>
	<data>
	${policy}
	</data>
	<key>kSecTrustSettingsPolicyName</key>
	<string>${name}</string>${result}
</dict>`;
const result = (value: number) => `
	<key>kSecTrustSettingsResult</key>
	<integer>${value}</integer>`;
const list = (...all: readonly string[]) => `<array>${all.join("\n")}</array>`;
/** What `add-trusted-cert -r trustRoot -p ssl` leaves. */
export const yes = list(setting(result(1)));
/** Every kind of setting a person can have on a certificate, and whether a browser may trust it then. */
export const kinds: Readonly<Record<string, { readonly xml: string; readonly trusts: boolean }>> = {
  "yes for the web": { xml: yes, trusts: true },
  // Apple leaves the whole list out when it would be empty.
  "always, with no list": { xml: "", trusts: true },
  "always, with an empty list": { xml: "<array/>", trusts: true },
  "no result, which means yes": { xml: list(setting("")), trusts: true },
  "yes for everything": { xml: list(`<dict>${result(1)}\n</dict>`), trusts: true },
  "yes, and yes for an expired one": {
    xml: list(
      setting(result(1)),
      setting(
        "\n\t<key>kSecTrustSettingsAllowedError</key>\n\t<integer>-2147409654</integer>" +
          result(1),
      ),
    ),
    trusts: true,
  },
  never: { xml: list(setting(result(3))), trusts: false },
  "as the system says": { xml: list(setting(result(4))), trusts: false },
  "yes and never": { xml: list(setting(result(1)), setting(result(3))), trusts: false },
  "never for anything": { xml: list(`<dict>${result(3)}\n</dict>`), trusts: false },
  "yes for mail alone": { xml: list(setting(result(1), "KoZIhvdjZAEI", "SMIME")), trusts: false },
  "yes for one name alone": {
    xml: list(
      setting(
        "\n\t<key>kSecTrustSettingsPolicyString</key>\n\t<string>other.local</string>" + result(1),
      ),
    ),
    trusts: false,
  },
};
const plist = (settings: Keychain["settings"]) => `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
	<key>trustList</key>
	<dict>${Object.entries(settings)
    .map(
      ([hash, xml]) => `
		<key>${hash}</key>
		<dict>
			<key>issuerName</key>
			<data>
			MCAxHjAcBgNVBAMM
			</data>
			<key>modDate</key>
			<date>2026-12-22T12:00:00Z</date>
			<key>serialNumber</key>
			<data>
			FThf
			</data>
${xml && `			<key>trustSettings</key>\n			${xml}\n`}		</dict>`,
    )
    .join("")}
	</dict>
	<key>trustVersion</key>
	<integer>1</integer>
</dict>
</plist>
`;
const answer = (code: number, error = "", out = ""): Answer => ({ code, out, error });
const missing = answer(
  44,
  "security: SecKeychainSearchCopyNext: The specified item could not be found in the keychain.\n",
);

/** Whether a command may change what the Mac trusts. */
export const changes = (args: readonly string[]) =>
  !["find-certificate", "trust-settings-export"].includes(args[0] ?? "");

/** Runs one command. `path` is this person's login keychain, and `text` the file that the command reads. */
export const security = (
  keychain: Keychain,
  path: string,
  args: readonly string[],
  text?: string,
  reach: Reach = "all",
  none = "No Trust Settings were found.",
): Answer => {
  const { certificates, settings } = keychain;
  const canceled = answer(1, "security: The authorization was canceled by the user.\n");
  switch (args.join(" ")) {
    case `find-certificate -a -p ${path}`:
      return answer(0, "", certificates.join(""));
    case "trust-settings-export":
      return Object.keys(settings).length
        ? { ...answer(0), file: plist(settings) }
        : answer(1, `SecTrustSettingsCreateExternalRepresentation: ${none}\n`);
    case `add-trusted-cert -r trustRoot -p ssl -k ${path}`: {
      if (reach === "none" || text === undefined) return canceled;
      const pem = new X509Certificate(text).toString();
      if (reach !== "setting only" && !certificates.includes(pem)) certificates.push(pem);
      if (reach !== "certificate only") settings[sha1(pem)] = yes;
      return reach === "all" ? answer(0) : canceled;
    }
    case "remove-trusted-cert": {
      if (reach !== "all" || text === undefined) return canceled;
      const hash = sha1(text);
      if (!(hash in settings)) return missing;
      delete settings[hash];
      return answer(0);
    }
    default: {
      const hash = args[3] ?? "";
      if (
        args.join(" ") !== `delete-certificate -t -Z ${hash} ${path}` ||
        !/^[0-9A-F]{40}$/u.test(hash)
      )
        throw new Error("kalfa may not run: security " + args.join(" "));
      if (reach === "none") return canceled;
      const index = certificates.findIndex((pem) => sha1(pem) === hash);
      if (index < 0) return missing;
      if (reach !== "setting only") certificates.splice(index, 1);
      if (reach !== "certificate only") delete settings[hash];
      return reach === "all" ? answer(0) : canceled;
    }
  }
};

/**
 * The same as a program, for the installed command. `KEYCHAIN` is a folder of the law's own: `keychain.json`, `calls`
 * with each command and the home it was given, and `wait`: while that file is there, a change waits for the password.
 */
if (import.meta.main) {
  const folder = process.env["KEYCHAIN"]!;
  const file = join(folder, "keychain.json");
  const args = process.argv.slice(2);
  const home = process.env["HOME"]!;
  const keychain = JSON.parse(readFileSync(file, "utf8")) as Keychain;
  const takesFile = ["add-trusted-cert", "remove-trusted-cert", "trust-settings-export"];
  const path = takesFile.includes(args[0]!) ? args.pop()! : undefined;
  appendFileSync(join(folder, "calls"), JSON.stringify({ args, home, pid: process.pid }) + "\n");
  const text = path && changes(args) ? readFileSync(path, "utf8") : undefined;
  const run = (reach: Reach) => {
    const said = security(
      keychain,
      `${home}/Library/Keychains/login.keychain-db`,
      args,
      text,
      reach,
    );
    writeFileSync(file, JSON.stringify(keychain));
    return said;
  };
  if (changes(args) && existsSync(join(folder, "wait"))) {
    // macOS saves a new certificate first, and asks for the password before it sets the trust.
    if (args[0] === "add-trusted-cert") run("certificate only");
    writeFileSync(join(folder, "waiting"), String(process.pid));
    setInterval(() => {}, 1000);
  } else {
    const said = run("all");
    if (said.file !== undefined) writeFileSync(path!, said.file);
    process.stdout.write(said.out);
    process.stderr.write(said.error);
    process.exitCode = said.code ?? 1;
  }
}
