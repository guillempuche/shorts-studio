// API keys from Windows Credential Manager, read the way the macOS Keychain is: a generic
// credential whose target is the key's Keychain name (`fal-key`), saved with
// `cmdkey /generic:fal-key /user:shorts-studio /pass`. Windows has no command that prints a saved
// secret, so PowerShell calls CredReadW itself. Only the secret reaches stdout.

import { win32 } from "node:path";
import type { runProcess } from "./process.ts";

/** A lookup that takes longer than this reads as unset, so a hung PowerShell can't stall a command. */
const LOOKUP_DEADLINE_MS = 10_000;

/** A string as a PowerShell single-quoted literal, where only `'` needs doubling. */
const quoted = (text: string): string => `'${text.replaceAll("'", "''")}'`;

/** The PowerShell that prints generic credential `target`'s secret, or nothing when there's none. */
export const credentialScript = (target: string): string =>
	[
		"$ErrorActionPreference = 'Stop'",
		"Add-Type -TypeDefinition @'",
		"using System;",
		"using System.Runtime.InteropServices;",
		"public static class ShortsStudioCredential {",
		"  [StructLayout(LayoutKind.Sequential, CharSet = CharSet.Unicode)]",
		"  private struct CREDENTIAL {",
		"    public int Flags; public int Type; public string TargetName; public string Comment;",
		"    public System.Runtime.InteropServices.ComTypes.FILETIME LastWritten;",
		"    public int CredentialBlobSize; public IntPtr CredentialBlob; public int Persist;",
		"    public int AttributeCount; public IntPtr Attributes; public string TargetAlias; public string UserName;",
		"  }",
		'  [DllImport("advapi32.dll", CharSet = CharSet.Unicode, SetLastError = true)]',
		"  private static extern bool CredReadW(string target, int type, int flags, out IntPtr credential);",
		'  [DllImport("advapi32.dll")]',
		"  private static extern void CredFree(IntPtr credential);",
		"  public static string Read(string target) {",
		"    IntPtr found;",
		// 1 is CRED_TYPE_GENERIC, the kind cmdkey /generic saves.
		'    if (!CredReadW(target, 1, 0, out found)) return "";',
		"    try {",
		"      var credential = (CREDENTIAL)Marshal.PtrToStructure(found, typeof(CREDENTIAL));",
		// cmdkey saves the secret as UTF-16, two bytes a character.
		'      return credential.CredentialBlobSize == 0 ? "" : Marshal.PtrToStringUni(credential.CredentialBlob, credential.CredentialBlobSize / 2);',
		"    } finally { CredFree(found); }",
		"  }",
		"}",
		"'@",
		`[Console]::Out.Write([ShortsStudioCredential]::Read(${quoted(target)}))`,
	].join("\n");

/**
 * `script` for `powershell -EncodedCommand`: base64 of its UTF-16LE bytes, so no quoting of the
 * command line can change it.
 */
export const encodedCommand = (script: string): string =>
	Buffer.from(script, "utf16le").toString("base64");

/** The secret a lookup printed, or undefined when it failed or printed nothing. */
export const secretOf = (result: { readonly code: number | null; readonly stdout: string }) =>
	result.code === 0 ? result.stdout.trim() || undefined : undefined;

/**
 * Windows PowerShell by its full path. By bare name, Windows would look in the folder
 * shorts-studio runs in first, where any `powershell.exe` would be run and its output taken as a key.
 */
export const powershellPath = (env: NodeJS.ProcessEnv): string =>
	win32.join(
		env["SystemRoot"] || env["windir"] || "C:\\Windows",
		"System32",
		"WindowsPowerShell",
		"v1.0",
		"powershell.exe",
	);

/** Generic credential `target`'s secret, or undefined when there's none or it can't be read. */
export const readCredential = async (
	run: typeof runProcess,
	target: string,
	powershell: string,
): Promise<string | undefined> => {
	try {
		const result = await run(
			powershell,
			[
				"-NoProfile",
				"-NonInteractive",
				"-EncodedCommand",
				encodedCommand(credentialScript(target)),
			],
			{ signal: AbortSignal.timeout(LOOKUP_DEADLINE_MS) },
		);
		return secretOf(result);
	} catch {
		return undefined;
	}
};
