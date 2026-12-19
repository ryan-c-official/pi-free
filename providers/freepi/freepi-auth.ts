/**
 * FreePI auth.
 *
 * FreePI has NO anonymous tier: `/me` answers 401 and chat answers 401
 * without a bearer. A credential is a JWT minted through the upstream's own
 * GitHub device flow (`POST /auth/github/device` → authorize at
 * github.com/login/device → poll `POST /auth/token`). The JWT is valid for
 * 90 days; there is no refresh endpoint, so an expired token means running
 * the login again.
 *
 * Because a key is mandatory, this provider stays hidden from `/model` until
 * login completes, matching every other keyed provider (#530).
 */

import type {
	ApiKeyAuth,
	ApiKeyCredential,
	AuthResult,
	ProviderAuth,
} from "@earendil-works/pi-ai/compat";
import { getFreepiKey } from "../../config.ts";
import { startFreepiDeviceFlow, pollFreepiDeviceFlow } from "./freepi-device.ts";

/** `ApiKeyAuth` plus the member pi-free's OMP bridge probes for. */
type LegacyKeyAuth = ApiKeyAuth & { getApiKey(): string | undefined };

const apiKey: LegacyKeyAuth = {
	name: "FreePI (GitHub device login)",
	async login(interaction): Promise<ApiKeyCredential> {
		const grant = await startFreepiDeviceFlow(interaction.signal);
		interaction.notify({
			type: "device_code",
			userCode: grant.user_code,
			verificationUri: grant.verification_uri,
			expiresInSeconds: grant.expires_in,
			intervalSeconds: grant.interval,
		});
		const token = await pollFreepiDeviceFlow(grant, interaction.signal);
		return { type: "api_key", key: token };
	},
	getApiKey(): string | undefined {
		return getFreepiKey();
	},
	async resolve({ credential }): Promise<AuthResult | undefined> {
		const key = credential?.key ?? getFreepiKey();
		// No key: hide the provider rather than offer an unusable catalog.
		if (!key) return undefined;
		return { auth: { apiKey: key }, source: "FreePI JWT" };
	},
};

export const freepiAuth: ProviderAuth = { apiKey };
