/**
 * Openference catalog filtering.
 *
 * Openference's `/v1/models` response carries real pricing, so the standard
 * Route A zero-price classifier decides the free view. Only HTTP and the
 * show_paid getter are stubbed: the real `fetchOpenferenceModels` runs
 * `fetchOpenAICompatibleModels` and `isFreeModel`.
 */

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const state = vi.hoisted(() => ({ showPaid: false }));

vi.mock("../config.ts", async (importOriginal) => {
	const actual = await importOriginal<Record<string, unknown>>();
	return {
		...actual,
		getOpenferenceShowPaid: () => state.showPaid,
	};
});

import { fetchOpenferenceModels } from "../providers/openference/openference-models.ts";

const FREE_IDS = [
	"DeepSeek-V4.1-Flash-1214-Free",
	"DeepSeek-V4.1-Flash-1017-Free",
	"Inkling-2-Mini-Uncensored-Free",
	"Qwen4-35B-A3B-Uncensored-Free",
];

function row(id: string, prompt: string, completion: string) {
	return {
		id,
		object: "model",
		created: 1_766_000_000,
		owned_by: "openference",
		context_length: 131_072,
		max_completion_tokens: 16_384,
		pricing: { prompt, completion },
	};
}

const CATALOG = {
	object: "list",
	data: [
		...FREE_IDS.map((id) => row(id, "0", "0")),
		row("DeepSeek-V4.1-Flash-1214", "0.0000003", "0.0000012"),
		row("Qwen4-72B-Instruct", "0.000001", "0.000002"),
	],
};

beforeEach(() => {
	state.showPaid = false;
	vi.stubGlobal(
		"fetch",
		vi.fn(async (input: string | URL | Request) => {
			const url = new URL(input instanceof Request ? input.url : String(input));
			if (url.hostname !== "api.openference.com") {
				return new Response(null, { status: 503 });
			}
			return Response.json(CATALOG);
		}),
	);
});

afterEach(() => {
	vi.unstubAllGlobals();
});

describe("Openference catalog", () => {
	it("publishes only the zero-priced -Free models by default", async () => {
		const models = await fetchOpenferenceModels("sk-fixture");
		expect(models.map((m) => m.id).sort()).toEqual([...FREE_IDS].sort());
	});

	it("keeps priced models when the paid view is on", async () => {
		state.showPaid = true;
		const models = await fetchOpenferenceModels("sk-fixture");
		expect(models.map((m) => m.id).sort()).toEqual(
			[...FREE_IDS, "DeepSeek-V4.1-Flash-1214", "Qwen4-72B-Instruct"].sort(),
		);
	});
});
