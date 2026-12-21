/**
 * Nous "Welcome" provider extension.
 *
 * Keyless anonymous tier: mints a temporary anonymous credential and serves
 * exactly one free model, `nous/welcome` (1M context, 65,536 max output).
 * No user API key or config is required; the anonymous token is persisted
 * under ~/.pi/nous-anon.json (0600) after minting.
 */

import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";
import { PROVIDER_NOUS } from "../../constants.ts";
import {
	registerNativeProvider,
	registerNativeProviderRefresh,
	registerNativeProviderToggle,
} from "../../lib/native-provider.ts";
import { registerWithGlobalToggle } from "../../lib/registry.ts";
import { safeNotify } from "../../lib/stale-ctx.ts";
import {
	formatNousChallengeNotice,
	setNousChallengePresenter,
} from "./nous-auth.ts";
import { createNousProvider } from "./nous-provider.ts";

export default async function nousProvider(pi: ExtensionAPI): Promise<void> {
	const { provider, stored } = createNousProvider();

	pi.on("session_start", (_event, ctx) => {
		setNousChallengePresenter((challenge) => {
			safeNotify(ctx, formatNousChallengeNotice(challenge), "warning");
		});
	});

	registerNativeProvider(pi, provider);

	const reRegister = () => {
		registerNativeProvider(pi, provider);
	};

	registerWithGlobalToggle(PROVIDER_NOUS, stored, reRegister, false, {
		native: true,
		invalidate: reRegister,
	});

	registerNativeProviderToggle(pi, {
		providerId: PROVIDER_NOUS,
		stored,
		reRegister,
	});

	registerNativeProviderRefresh(pi, PROVIDER_NOUS);
}
