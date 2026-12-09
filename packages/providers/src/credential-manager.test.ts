import { describe, expect, it } from "vitest";
import {
	credentialScript,
	encodedCommand,
	powershellPath,
	readCredential,
	secretOf,
} from "./credential-manager.ts";
import type { RunResult } from "./process.ts";

describe("Windows Credential Manager lookups", () => {
	it("should read the generic credential named like the Keychain entry, as a quoted literal", () => {
		// GIVEN a target with a quote in it
		// WHEN the lookup's script is built
		const script = credentialScript("it's-key");

		// THEN it reads a generic credential (type 1) and passes the name with the quote doubled
		expect(script).toContain("CredReadW(target, 1, 0, out found)");
		expect(script).toContain("[ShortsStudioCredential]::Read('it''s-key')");
	});

	it("should encode the script as PowerShell's -EncodedCommand expects: base64 of UTF-16LE", () => {
		// GIVEN a script with a non-ASCII character
		const script = "Write-Output 'é'";

		// WHEN it's encoded
		const encoded = encodedCommand(script);

		// THEN decoding it as UTF-16LE gives the script back
		expect(Buffer.from(encoded, "base64").toString("utf16le")).toBe(script);
	});

	it("should read only a successful lookup that printed something as a key", () => {
		// GIVEN a found secret, an empty answer and a failed PowerShell
		// WHEN each is read
		// THEN only the first is a key, trimmed
		expect(secretOf({ code: 0, stdout: "abc123\r\n" })).toBe("abc123");
		expect(secretOf({ code: 0, stdout: "" })).toBeUndefined();
		expect(secretOf({ code: 1, stdout: "abc123" })).toBeUndefined();
	});

	it("should run PowerShell without a profile, and read a PowerShell that can't start as unset", async () => {
		// GIVEN a run that records its arguments, and one with no PowerShell
		const calls: Array<{ file: string; args: ReadonlyArray<string> }> = [];
		const found = async (file: string, args: ReadonlyArray<string>): Promise<RunResult> => {
			calls.push({ file, args });
			return { code: 0, stdout: "secret", stderr: "" };
		};
		const missing = () => Promise.reject(new Error("spawn ENOENT"));

		// WHEN a key is looked up with each
		const shell = "C:\\Windows\\System32\\WindowsPowerShell\\v1.0\\powershell.exe";
		const key = await readCredential(found, "fal-key", shell);
		const none = await readCredential(missing, "fal-key", shell);

		// THEN the first gives the key, from that PowerShell with -NoProfile, and the second none
		expect(key).toBe("secret");
		expect(calls[0]?.file).toBe(shell);
		expect(calls[0]?.args.slice(0, 3)).toEqual([
			"-NoProfile",
			"-NonInteractive",
			"-EncodedCommand",
		]);
		expect(none).toBeUndefined();
	});

	it("should name PowerShell by its full path under the Windows folder", () => {
		// GIVEN Windows on D:, and an environment with no Windows folder named
		// WHEN PowerShell's path is worked out
		// THEN it's under SystemRoot, or C:\Windows by default, never a bare name
		expect(powershellPath({ SystemRoot: "D:\\Windows" })).toBe(
			"D:\\Windows\\System32\\WindowsPowerShell\\v1.0\\powershell.exe",
		);
		expect(powershellPath({})).toBe(
			"C:\\Windows\\System32\\WindowsPowerShell\\v1.0\\powershell.exe",
		);
	});
});
