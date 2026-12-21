/**
 * #609: bespoke providers must publish stored.complete.
 *
 * `stored.complete` ("stored.all is the whole catalog, not a restored
 * subset") was written only by the shared factory's own callbacks, so the
 * bespoke providers (cline, kilo, ollama, zenmux) never set it and their
 * toggle always under-reported ("restored ... full catalog not yet
 * fetched"). Drives ZenMux's real refreshModels and observes the shared
 * `stored` record through the provider handle. Nous Portal now uses the
 * shared native OpenAI factory, whose callbacks already write the flag.
 */

import { describe, expect, it } from "vitest";
import type {
	ModelsPublication,
	RefreshModelsContext,
} from "@earendil-works/pi-ai/compat";
import { createZenmuxProvider } from "../providers/zenmux/zenmux-provider.ts";

/**
 * Minimal production-faithful refresh context: Pi's generation-checked
 * publication runs the update when the generation is current.
 */
function refreshContext(): RefreshModelsContext {
	return {
		allowNetwork: true,
		signal: new AbortController().signal,
		publish: async ({ update }: ModelsPublication) => {
			update?.();
			return true;
		},
	};
}

describe("bespoke stored.complete (#609)", () => {
	it("marks the catalog complete after a successful fetch", async () => {
		const { provider, stored } = createZenmuxProvider();
		await provider.refreshModels?.(refreshContext());
		expect(stored.all.length).toBeGreaterThan(0);
		// Pre-fix this is undefined: the bespoke callbacks assign stored.all/free
		// but nothing ever sets the complete flag.
		expect(stored.complete).toBe(true);
	});

	it("marks a restored-only catalog incomplete", async () => {
		const { provider, stored } = createZenmuxProvider();
		const restored = [
			{
				id: "vendor/restored-probe",
				name: "Restored Probe",
				provider: "zenmux",
				api: "openai-completions",
				baseUrl: "https://zenmux.ai/api/v1",
				reasoning: true,
				input: ["text" as const],
				cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 },
				contextWindow: 128_000,
				maxTokens: 8_192,
			},
		];
		await provider.refreshModels?.({
			...refreshContext(),
			allowNetwork: false,
			stored: { models: restored, checkedAt: Date.now() },
		});
		// Restore publishes a possibly-partial subset: the toggle must not
		// present subset counts as catalog totals. Pre-fix this stays
		// undefined (indistinguishable from complete by the === true check
		// only by accident — the explicit false is the contract).
		expect(stored.all.length).toBeGreaterThan(0);
		expect(stored.complete).toBe(false);
	});
});
