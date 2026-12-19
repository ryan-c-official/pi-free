/**
 * Mistral Vibe auth.
 *
 * OAuth is the canonical description: pi-free's native path reads
 * `apiKey.resolve`, and the legacy OMP bridge builds its `oauth` block from
 * `auth.oauth`. Declaring both keeps one flow working on both hosts.
 */

import type {
	ApiKeyAuth,
	AuthResult,
	ModelAuth,
	OAuthAuth,
	OAuthCredential,
	ProviderAuth,
} from "@earendil-works/pi-ai/compat";
import { startDeviceFlow, pollDeviceFlow, type Tokens } from "./oauth-device.ts";
import { ensureFresh, readStoredToken, persistToken } from "./token-store.ts";

const SOURCE = "OAuth (Mistral Vibe device flow)";

function toCredential(tokens: Tokens): OAuthCredential {
	return {
		type: "oauth",
		refresh: tokens.refreshToken,
		access: tokens.accessToken,
		expires: tokens.expiresAt,
	};
}

function fromCredential(credential: OAuthCredential): Tokens {
	return {
		accessToken: credential.access,
		refreshToken: credential.refresh,
		expiresAt: credential.expires,
	};
}

const oauth: OAuthAuth = {
	name: "Mistral (Vibe)",
	isSubscription: true,
	loginLabel: "Sign in with a Mistral Vibe plan",
	async login(interaction) {
		const grant = await startDeviceFlow(interaction.signal);
		interaction.notify({
			type: "device_code",
			userCode: grant.user_code,
			verificationUri: grant.verification_uri_complete ?? grant.verification_uri,
			expiresInSeconds: grant.expires_in,
			intervalSeconds: grant.interval,
		});
		const tokens = await pollDeviceFlow(grant, interaction.signal);
		await persistToken(tokens);
		return toCredential(tokens);
	},
	async refresh(credential) {
		const fresh = await ensureFresh(fromCredential(credential));
		return toCredential(fresh);
	},
	async toAuth(credential): Promise<ModelAuth> {
		const fresh = await ensureFresh(fromCredential(credential));
		return { apiKey: fresh.accessToken };
	},
};

const apiKey: ApiKeyAuth = {
	name: "Mistral (Vibe OAuth)",
	// No interactive key login: `oauth` above owns sign-in.
	async resolve({ credential }): Promise<AuthResult | undefined> {
		if (credential?.key) {
			return { auth: { apiKey: credential.key }, source: SOURCE };
		}
		const stored = await readStoredToken();
		// No token yet: hide the provider instead of failing every turn (#530).
		if (!stored) return undefined;
		return { auth: { apiKey: stored.accessToken }, source: SOURCE };
	},
};

export const mistralVibeAuth: ProviderAuth = { oauth, apiKey };
