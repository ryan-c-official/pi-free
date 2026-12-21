/**
 * Nous Portal provider (keyed).
 *
 * Pins:
 * - the catalog fetcher reads Portal's OpenRouter-shaped rows, keeps chat
 *   models, and publishes real per-token pricing so the free view is decided
 *   by `isFreeModel` rather than a curated table
 * - auth resolves undefined without a key, keeping the provider hidden (#697)
 * - the retired anonymous welcome tier is gone: no credential file, no
 *   portal mint/exchange, no browser-challenge handling
 */
import { describe, expect, it, vi } from "vitest";
import type { OpenRouterCatalogRow } from "../lib/model-map.ts";

vi.mock("../config.ts", async (importOriginal) => ({
	...(await importOriginal<typeof import("../config.ts")>()),
	getNousApiKey: () => undefined,
	getNousShowPaid: () => false,
}));

import { nousAuth } from "../providers/nous/nous-auth.ts";
import { fetchNousModels } from "../providers/nous/nous-models.ts";

function json(body: unknown, status = 200): Response {
	return new Response(JSON.stringify(body), {
		status,
		headers: { "content-type": "application/json" },
	});
}

/** One Portal catalog row, OpenRouter-shaped. */
function row(
	id: string,
	pricing: { prompt: string; completion: string },
	extra: Partial<OpenRouterCatalogRow> = {},
): unknown {
	return {
		id,
		name: id,
		context_length: 524_288,
		top_provider: { max_completion_tokens: 131_072 },
		pricing,
		architecture: { input_modalities: ["text"], output_modalities: ["text"] },
		supported_parameters: ["tools", "reasoning"],
		...extra,
	};
}

function stubCatalog(rows: unknown[]) {
	const fetchMock = vi.fn(async (input: string | URL | Request) => {
		const url = input instanceof Request ? input.url : String(input);
		if (url.includes("inference-api.nousresearch.com")) {
			return json({ data: rows });
		}
		// models.dev enrichment (lib/model-metadata) answers nothing useful here.
		return json({}, 404);
	});
	vi.stubGlobal("fetch", fetchMock);
	return fetchMock;
}

describe("Nous Portal catalog", () => {
	it("keeps a priced sibling so zero-cost rows classify free", async () => {
		const fetchMock = stubCatalog([
			row("upstage/solar-mini-4-5:free", { prompt: "0", completion: "0" }),
			row("mistralai/mistral-5-flash", {
				prompt: "0.0000002",
				completion: "0.0000006",
			}),
		]);
		const models = await fetchNousModels("sk-portal");
		expect(models.map((m) => m.id).sort()).toEqual([
			"mistralai/mistral-5-flash",
			"upstage/solar-mini-4-5:free",
		]);
		const free = models.find((m) => m.id.endsWith(":free"));
		expect(free?.cost).toMatchObject({ input: 0, output: 0 });
		// Per-token Portal pricing converts to USD per million (convention 20).
		const paid = models.find((m) => m.id === "mistralai/mistral-5-flash");
		expect(paid?.cost.input).toBeCloseTo(0.2);
		expect(paid?.cost.output).toBeCloseTo(0.6);
		const catalogCall = fetchMock.mock.calls.find(([input]) =>
			String(input).includes("inference-api.nousresearch.com"),
		) as unknown as [string, RequestInit];
		expect(catalogCall[0]).toBe(
			"https://inference-api.nousresearch.com/v1/models",
		);
		expect((catalogCall[1].headers as Record<string, string>).Authorization).toBe(
			"Bearer sk-portal",
		);
	});

	it("drops aliases, batch variants, and non-text outputs", async () => {
		stubCatalog([
			row("google/gemini-helium", { prompt: "0.1", completion: "0.4" }),
			row("~google/gemini-helium-latest", { prompt: "0.1", completion: "0.4" }),
			row("deepseek/deepseek-v4.1-flash-1214:batch", {
				prompt: "0.1",
				completion: "0.4",
			}),
			row(
				"some/image-generator",
				{ prompt: "0.1", completion: "0.4" },
				{
					architecture: {
						input_modalities: ["text"],
						output_modalities: ["image"],
					},
				},
			),
			row(
				"some/text-and-image",
				{ prompt: "0.1", completion: "0.4" },
				{
					architecture: {
						input_modalities: ["text"],
						output_modalities: ["image", "text"],
					},
				},
			),
			row(
				"some/vision-chat",
				{ prompt: "0.1", completion: "0.4" },
				{
					architecture: {
						input_modalities: ["text", "image"],
						output_modalities: ["text"],
					},
				},
			),
		]);
		const models = await fetchNousModels("sk-portal");
		expect(models.map((m) => m.id).sort()).toEqual([
			"google/gemini-helium",
			"some/vision-chat",
		]);
	});

	it("falls back to sane limits when a row publishes none", async () => {
		// 0 is Portal's "not published" shape (`firstPositiveLimit` rule).
		stubCatalog([
			row(
				"acme/no-limits",
				{ prompt: "0.1", completion: "0.4" },
				{ context_length: 0, top_provider: { max_completion_tokens: 0 } },
			),
		]);
		const [model] = await fetchNousModels("sk-portal");
		// ProviderModelConfig is a chat/image union; these are chat rows.
		expect(model).toMatchObject({ contextWindow: 128_000, maxTokens: 32_000 });
	});
});

describe("Nous Portal auth", () => {
	const signal = new AbortController().signal;

	it("resolves undefined without a key so Pi hides the provider (#697)", async () => {
		await expect(
			nousAuth.apiKey?.resolve({ ctx: {} as never, signal }),
		).resolves.toBeUndefined();
	});

	it("prefers a stored credential over the ambient key", async () => {
		const result = await nousAuth.apiKey?.resolve({
			ctx: {} as never,
			signal,
			credential: { type: "api_key", key: "sk-stored" },
		});
		expect(result).toEqual({
			auth: { apiKey: "sk-stored" },
			source: "stored API key",
		});
	});
});
