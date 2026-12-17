// The ports the spending context needs, and what a provider says about the models it offers and
// what they cost.

import type { Model } from "@shorts-studio/domain/models";

/**
 * A paid provider's own models, by name. The use case picks one, merged with config.json's
 * `models`, and hands the whole model back, so a model added in config.json needs no code.
 */
export interface OwnModels {
	readonly models: Readonly<Record<string, Model>>;
	/** The model used when neither the command nor config.json names one. */
	readonly defaultModel: string;
}
