/**
 * FreePI auth.
 *
 * The free tier is anonymous: any unauthenticated caller can chat, so the
 * provider is visible without a login (#697). `getApiKey` is a real member
 * because pi-free's legacy OMP bridge reads it to satisfy the host's
 * registration gate; without it OMP sends its `placeholder` sentinel.
 */

import type {
	ApiKeyAuth,
	ApiKeyCredential,
	AuthResult,
	ProviderAuth,
} from "@earendil-works/pi-ai/compat";
import { getFreepiKey } from "../../config.ts";

/** What the upstream accepts for an unauthenticated free-tier caller. */
export const FREEPI_ANONYMOUS_KEY = "anonymous";

/** `ApiKeyAuth` plus the member pi-free's OMP bridge probes for. */
type LegacyKeyAuth = ApiKeyAuth & { getApiKey(): string };

const apiKey: LegacyKeyAuth = {
	name: "FreePI",
	async login(interaction): Promise<ApiKeyCredential> {
		const key = await interaction.prompt({
			type: "secret",
			message: "FreePI API key (leave blank for the anonymous free tier)",
		});
		return { type: "api_key", key: key.trim() || FREEPI_ANONYMOUS_KEY };
	},
	getApiKey(): string {
		return getFreepiKey() ?? FREEPI_ANONYMOUS_KEY;
	},
	async resolve({ credential }): Promise<AuthResult> {
		const stored = credential?.key?.trim();
		const key = stored || getFreepiKey() || FREEPI_ANONYMOUS_KEY;
		return {
			auth: { apiKey: key },
			source: key === FREEPI_ANONYMOUS_KEY ? "anonymous free tier" : "stored API key",
		};
	},
};

export const freepiAuth: ProviderAuth = { apiKey };
