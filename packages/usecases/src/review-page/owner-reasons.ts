// Why this computer can't ask its owner to confirm, in the words the page, a refusal and `doctor`
// use.

import type { NoOwnerPrompt } from "@shorts-studio/kernel";

/** Each a sentence without its capital, so it can follow others. */
const WHY: Readonly<Record<NoOwnerPrompt, string>> = {
	"not-a-mac": "only a Mac can ask for Touch ID or its password.",
	"over-ssh": "the page runs over SSH, where this Mac can't ask who you are.",
	"switched-off": "asking for Touch ID is switched off here (SHORTS_NO_OWNER_PROMPT).",
	"no-password": "this Mac's account has no login password, so it can't ask who you are.",
	"cannot-ask":
		"macOS can't ask who you are from here: there's no screen, or the app that started the page keeps it in a sandbox.",
	broken: "the program that asks for Touch ID doesn't run.",
};

/** What the person can do about it, for the reasons that are a problem to solve. */
const FIX: Partial<Readonly<Record<NoOwnerPrompt, string>>> = {
	"no-password":
		"Set one in System Settings, under Touch ID & Password (Login Password on some Macs).",
	"cannot-ask":
		"Start review serve from another app at the Mac's own screen, or decide in your own terminal.",
	broken: "Decide in your own terminal meanwhile, and report this as a bug.",
};

export const whyItCantAsk = (reason: NoOwnerPrompt): string => WHY[reason];
export const howToAsk = (reason: NoOwnerPrompt): string | undefined => FIX[reason];
