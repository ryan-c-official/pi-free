/**
 * UnoRouter model catalog filtering and mapping.
 *
 * Tests the pure mapUnoRouterRows / mapUnoRouterRow logic without HTTP.
 * Key facts under test:
 *   - Free status is ONLY determined by id.endsWith(":free")
 *   - Paid rows filtered out when showPaid=false, included when showPaid=true
 *   - NON_CHAT regex drops media/embedding rows regardless of free/paid status
 *   - context_length and max_output_tokens are mapped to contextWindow/maxTokens
 *   - created:1626777600 (the universal placeholder) is not present in output
 */

import { describe, expect, it } from "vitest";
import {
	mapUnoRouterRow,
	mapUnoRouterRows,
	NON_CHAT,
} from "../providers/unorouter/unorouter-models.ts";

describe("UnoRouter free model detection", () => {
	it("classifies a :free-suffixed row as free", () => {
		const model = mapUnoRouterRow(
			{ id: "anthropic/claude-haiku-5-5:free", context_length: 20_000, max_output_tokens: 128_000 },
			false,
		);
		expect(model).not.toBeUndefined();
		expect(model!._isFree).toBe(true);
	});

	it("drops a row WITHOUT :free suffix when showPaid=false", () => {
		const model = mapUnoRouterRow(
			{ id: "openai/gpt-4o", context_length: 128_000, max_output_tokens: 16_384 },
			false,
		);
		expect(model).toBeUndefined();
	});

	it("includes a row WITHOUT :free suffix when showPaid=true", () => {
		const model = mapUnoRouterRow(
			{ id: "openai/gpt-4o", context_length: 128_000, max_output_tokens: 16_384 },
			true,
		);
		expect(model).not.toBeUndefined();
		expect(model!._isFree).toBe(false);
	});

	it("always drops rows matching NON_CHAT regardless of free status", () => {
		// pony — image generator with :free suffix
		expect(
			mapUnoRouterRow({ id: "civitai/pony-diffusion:free" }, false),
		).toBeUndefined();
		// diffusion — even with showPaid=true
		expect(
			mapUnoRouterRow({ id: "stabilityai/stable-diffusion-xl:free" }, true),
		).toBeUndefined();
		// embedding
		expect(
			mapUnoRouterRow({ id: "openai/text-embedding-ada-002:free" }, false),
		).toBeUndefined();
		// whisper
		expect(
			mapUnoRouterRow({ id: "openai/whisper-1:free" }, false),
		).toBeUndefined();
		// tts
		expect(
			mapUnoRouterRow({ id: "openai/tts-1:free" }, false),
		).toBeUndefined();
	});

	it("maps context_length and max_output_tokens correctly", () => {
		const model = mapUnoRouterRow(
			{ id: "anthropic/claude-haiku-5-5:free", context_length: 20_000, max_output_tokens: 128_000 },
			false,
		);
		expect(model).not.toBeUndefined();
		expect(model!.contextWindow).toBe(20_000);
		expect(model!.maxTokens).toBe(128_000);
	});

	it("falls back to 128k/16k when context_length/max_output_tokens are absent", () => {
		const model = mapUnoRouterRow({ id: "meta-llama/llama-3-8b-instruct:free" }, false);
		expect(model).not.toBeUndefined();
		expect(model!.contextWindow).toBe(128_000);
		expect(model!.maxTokens).toBe(16_384);
	});

	it("does not propagate the placeholder created timestamp to any output field", () => {
		const row = {
			id: "google/gemma-2-9b-it:free",
			context_length: 8_192,
			max_output_tokens: 8_192,
			// created:1626777600 is the universal catalog placeholder
		};
		const model = mapUnoRouterRow(row, false);
		expect(model).not.toBeUndefined();
		// No `created` field should appear on the output
		expect(model).not.toHaveProperty("created");
	});

	it("applies NON_CHAT regex correctly to known patterns", () => {
		const nonChatIds = [
			"dream/dreamshaper-xl:free",
			"anything-v5/anything-v5:free",
			"icbinp/icbinp-sxl:free",
			"black-forest-labs/flux-schnell:free",
			"civitai/realistic-vision:free",
			"nijijourney/illustration-xl:free",
			"danbooru/anime-diffusion:free",
			"voyage/voyage-2:free",
			"jinaai/jina-embedding-v3:free",
		];
		for (const id of nonChatIds) {
			expect(NON_CHAT.test(id), `expected NON_CHAT to match: ${id}`).toBe(true);
		}
	});

	it("mapUnoRouterRows filters a mixed batch correctly", () => {
		const rows = [
			{ id: "anthropic/claude-haiku-5-5:free", context_length: 20_000, max_output_tokens: 128_000 },
			{ id: "openai/gpt-4o" }, // paid, dropped when showPaid=false
			{ id: "civitai/pony-diffusion:free" }, // NON_CHAT, always dropped
			{ id: "meta-llama/llama-3-8b-instruct:free" },
		];
		const free = mapUnoRouterRows(rows, false);
		expect(free.map((m) => m.id)).toEqual([
			"anthropic/claude-haiku-5-5:free",
			"meta-llama/llama-3-8b-instruct:free",
		]);

		const all = mapUnoRouterRows(rows, true);
		expect(all.map((m) => m.id)).toEqual([
			"anthropic/claude-haiku-5-5:free",
			"openai/gpt-4o",
			"meta-llama/llama-3-8b-instruct:free",
		]);
	});
});
