// Desktop notifications through what each system already has: `osascript` on macOS, `notify-send`
// on Linux, a PowerShell toast on Windows. The text goes in as arguments or base64, never into a
// script's source, so no title can run as code. Best effort: a notification that fails is dropped.

import type { Check } from "@shorts-studio/kernel";
import { tryRun } from "@shorts-studio/kernel";
import type { ProviderContext } from "@shorts-studio/manifest";
import { ProviderEnv } from "@shorts-studio/manifest";
import { Notifier } from "@shorts-studio/usecases/review/ports";
import { Effect, Layer } from "effect";

/** The program and arguments that show a notification here, or undefined on another system. */
export const notifyCommand = (
	platform: NodeJS.Platform,
	title: string,
	body: string,
): { readonly file: string; readonly args: ReadonlyArray<string> } | undefined => {
	switch (platform) {
		case "darwin":
			return {
				file: "osascript",
				args: [
					"-e",
					"on run argv",
					"-e",
					"display notification (item 2 of argv) with title (item 1 of argv)",
					"-e",
					"end run",
					title,
					body,
				],
			};
		case "linux":
			return { file: "notify-send", args: ["--app-name=shorts-studio", title, body] };
		case "win32":
			return {
				file: "powershell",
				args: ["-NoProfile", "-NonInteractive", "-Command", toastScript(title, body)],
			};
		default:
			return undefined;
	}
};

const fromBase64 = (text: string): string =>
	`[Text.Encoding]::UTF8.GetString([Convert]::FromBase64String('${Buffer.from(text).toString("base64")}'))`;

/** A Windows toast shown as PowerShell's own, with text set as text nodes, never parsed as XML. */
const toastScript = (title: string, body: string): string =>
	[
		"$m=[Windows.UI.Notifications.ToastNotificationManager,Windows.UI.Notifications,ContentType=WindowsRuntime]",
		"$x=$m::GetTemplateContent([Windows.UI.Notifications.ToastTemplateType]::ToastText02)",
		"$t=$x.GetElementsByTagName('text')",
		`[void]$t.Item(0).AppendChild($x.CreateTextNode(${fromBase64(title)}))`,
		`[void]$t.Item(1).AppendChild($x.CreateTextNode(${fromBase64(body)}))`,
		"$m::CreateToastNotifier('{1AC14E77-02E7-4E5D-B744-2EB1AE5198B7}\\WindowsPowerShell\\v1.0\\powershell.exe').Show([Windows.UI.Notifications.ToastNotification]::new($x))",
	].join(";");

/** What `doctor` checks: that the program this system notifies with starts. */
const PROBES: Partial<
	Record<NodeJS.Platform, { readonly file: string; readonly args: ReadonlyArray<string> }>
> = {
	darwin: { file: "osascript", args: ["-e", "return 1"] },
	linux: { file: "notify-send", args: ["--version"] },
	win32: { file: "powershell", args: ["-NoProfile", "-NonInteractive", "-Command", "exit 0"] },
};

const notifierCheck = async (ctx: ProviderContext): Promise<Check> => {
	const probe = PROBES[ctx.host.platform];
	const found = probe === undefined ? undefined : await tryRun(ctx, probe.file, probe.args);
	return found === undefined || found.code !== 0
		? {
				name: "notifications",
				status: "warn",
				detail: "none found: the review page won't tell you when new decisions wait",
				...(ctx.host.platform === "linux" ? { fix: "Install notify-send (libnotify)." } : {}),
			}
		: { name: "notifications", status: "ok", detail: `${probe?.file} shows them` };
};

const notifier = (ctx: ProviderContext): Notifier["Service"] => ({
	provider: "system",
	keys: [],
	checks: Effect.promise(() => notifierCheck(ctx).then((check) => [check])),
	notify: (title, body) => {
		const command = notifyCommand(ctx.host.platform, title, body);
		return command === undefined
			? Effect.void
			: Effect.promise(() => tryRun(ctx, command.file, command.args)).pipe(Effect.asVoid);
	},
});

export const notifierLayer = Layer.effect(Notifier, ProviderEnv.useSync(notifier));
