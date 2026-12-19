/**
 * freeloader lanes — mistral-vibe and freepi.
 *
 * Covers the parts that only exist in this fork:
 *   - both lanes appear in the provider table alongside the stock catalog
 *   - both register on a native host AND on the OMP legacy bridge
 *   - the OMP bridge gets a usable credential for each lane. This is the
 *     regression that matters: the legacy bridge emits an `oauth` block only
 *     when `auth.oauth` exists and only emits `apiKey` when something resolves,
 *     so a lane that forgets either silently registers unusable on OMP.
 *   - the free/paid classification each lane applies before publication
 */

import { beforeEach, describe, expect, it, vi } from "vitest";

const mockGetFreepiShowPaid = vi.hoisted(() => vi.fn(() => false));
const mockGetMistralVibeShowPaid = vi.hoisted(() => vi.fn(() => false));
const mockGetMistralVibeFreeModels = vi.hoisted(() =>
	vi.fn((): string[] | null => null),
);
const mockGetFreepiKey = vi.hoisted(() =>
	vi.fn((): string | undefined => undefined),
);
const mockFetch = vi.hoisted(() => vi.fn());

// Partial mock: pi-free's registry and native-provider modules read many
// config exports at module scope, so only the lane getters are replaced.
vi.mock("../config.ts", async (importOriginal) => {
	const actual = await importOriginal<Record<string, unknown>>();
	return {
		...actual,
		getFreepiShowPaid: () => mockGetFreepiShowPaid(),
		getFreepiKey: () => mockGetFreepiKey(),
		getMistralVibeShowPaid: () => mockGetMistralVibeShowPaid(),
		getMistralVibeFreeModels: () => mockGetMistralVibeFreeModels(),
		getMistralVibeClientId: () => "test-client",
	};
});

vi.stubGlobal("fetch", mockFetch);

import freepi from "../providers/freepi/freepi.ts";
import mistralVibe from "../providers/mistral-vibe/mistral-vibe.ts";

interface LegacyCall {
	name: string;
	config: Record<string, unknown>;
}

/** A host shape that takes the native single-arg path. */
function nativeHost() {
	const ids: string[] = [];
	const commands: string[] = [];
	return {
		ids,
		commands,
		host: {
			on() {},
			registerCommand(name: string) {
				commands.push(name);
			},
			registerNativeProvider(p: { id?: string }) {
				ids.push(String(p?.id));
			},
			// pi-free's native path calls registerProvider(provider) with the
			// visible-catalog view; the host must accept both arities.
			registerProvider(p: { id?: string }) {
				ids.push(String(p?.id));
			},
		} as never,
	};
}

/** A host shape that takes pi-free's OMP legacy two-arg path. */
function ompHost() {
	const legacy: LegacyCall[] = [];
	const commands: string[] = [];
	return {
		legacy,
		commands,
		host: {
			on() {},
			registerCommand(name: string) {
				commands.push(name);
			},
			registerProvider(name: string, config: Record<string, unknown>) {
				legacy.push({ name, config });
			},
			registerFileWriteFallback() {},
			arktype: {},
		} as never,
	};
}

beforeEach(() => {
	mockFetch.mockReset();
	mockGetFreepiShowPaid.mockReturnValue(false);
	mockGetMistralVibeShowPaid.mockReturnValue(false);
	mockGetMistralVibeFreeModels.mockReturnValue(null);
	mockGetFreepiKey.mockReturnValue(undefined);
});

describe("mistral-vibe registration", () => {
	it("registers on a native host with its toggle", async () => {
		const { host, ids, commands } = nativeHost();
		await mistralVibe(host);
		expect(ids).toContain("mistral-vibe");
		expect(commands).toContain("toggle-mistral-vibe");
	});

	it("registers on OMP with an oauth block", async () => {
		const { host, legacy } = ompHost();
		await mistralVibe(host);
		const call = legacy.find((c) => c.name === "mistral-vibe");
		expect(call).toBeDefined();
		const oauth = call!.config.oauth as Record<string, unknown>;
		expect(oauth).toBeTruthy();
		// All three members the bridge forwards must be callable.
		expect(oauth.login).toBeTypeOf("function");
		expect(oauth.refreshToken).toBeTypeOf("function");
		expect(oauth.getApiKey).toBeTypeOf("function");
	});
});

describe("freepi registration", () => {
	it("registers on a native host with its toggle", async () => {
		const { host, ids, commands } = nativeHost();
		await freepi(host);
		expect(ids).toContain("freepi");
		expect(commands).toContain("toggle-freepi");
	});

	it("registers on OMP with the anonymous bearer, not a placeholder", async () => {
		const { host, legacy } = ompHost();
		await freepi(host);
		const call = legacy.find((c) => c.name === "freepi");
		expect(call).toBeDefined();
		expect(call!.config.apiKey).toBe("anonymous");
	});

	it("uses a configured key on OMP when one is set", async () => {
		mockGetFreepiKey.mockReturnValue("sk-live");
		const { host, legacy } = ompHost();
		await freepi(host);
		expect(legacy.find((c) => c.name === "freepi")!.config.apiKey).toBe("sk-live");
	});
});

describe("catalog classification", () => {
	it("freepi treats unpriced models as free and priced ones as paid", async () => {
		const { isFreeFreepiModel, toFreepiModel } = await import("../providers/freepi/freepi.ts");
		expect(isFreeFreepiModel({ id: "a", pricing: null })).toBe(true);
		expect(isFreeFreepiModel({ id: "b" })).toBe(true);
		expect(isFreeFreepiModel({ id: "c-free" })).toBe(true);
		expect(
			isFreeFreepiModel({ id: "d", pricing: { prompt: 0.5, completion: 1.5 } }),
		).toBe(false);
		// A zero-priced row is free even though pricing is published.
		expect(
			isFreeFreepiModel({ id: "e", pricing: { prompt: 0, completion: 0 } }),
		).toBe(true);

		// Published config carries the upstream's window/max and the chat shape.
		const cfg = toFreepiModel({
			id: "m",
			context_length: 128_000,
			max_completion_tokens: 4_096,
		});
		expect(cfg.contextWindow).toBe(128_000);
		expect(cfg.maxTokens).toBe(4_096);
		expect(cfg.cost).toEqual({ input: 0, output: 0, cacheRead: 0, cacheWrite: 0 });
	});

	it("freepi media id pattern matches generators only", async () => {
		const { MEDIA_ID_PATTERN } = await import("../providers/freepi/freepi.ts");
		expect(MEDIA_ID_PATTERN.test("flux-image")).toBe(true);
		expect(MEDIA_ID_PATTERN.test("some-tts")).toBe(true);
		expect(MEDIA_ID_PATTERN.test("sdxl-diffusion")).toBe(true);
		expect(MEDIA_ID_PATTERN.test("video-gen")).toBe(true);
		expect(MEDIA_ID_PATTERN.test("deepseek-chat")).toBe(false);
	});

	it("mistral-vibe classifies against the built-in table by default", async () => {
		const { isFreeMistralModel } = await import("../providers/mistral-vibe/mistral-vibe.ts");
		mockGetMistralVibeFreeModels.mockReturnValue(null);
		expect(isFreeMistralModel("mistral-small-latest")).toBe(true);
		expect(isFreeMistralModel("codestral-latest")).toBe(true);
		expect(isFreeMistralModel("mistral-large-latest")).toBe(false);
	});

	it("mistral-vibe honours an explicit allowlist, and only that list", async () => {
		const { isFreeMistralModel } = await import("../providers/mistral-vibe/mistral-vibe.ts");
		mockGetMistralVibeFreeModels.mockReturnValue(["keep-me"]);
		expect(isFreeMistralModel("keep-me")).toBe(true);
		// Not in the allowlist: no ruling, so it is hidden by default.
		expect(isFreeMistralModel("drop-me")).toBeNull();
	});

	it("mistral-vibe maps vision capability and upstream limits", async () => {
		const { toMistralModel } = await import("../providers/mistral-vibe/mistral-vibe.ts");
		const vision = toMistralModel({
			id: "v",
			max_context_length: 128_000,
			max_output_tokens: 8_192,
			capabilities: { vision: true },
		});
		expect(vision.input).toEqual(["text", "image"]);
		expect(vision.contextWindow).toBe(128_000);
		expect(vision.maxTokens).toBe(8_192);

		const textOnly = toMistralModel({ id: "t" });
		expect(textOnly.input).toEqual(["text"]);
		// Missing upstream limits fall back rather than publish 0.
		expect(textOnly.contextWindow).toBe(32_000);
		expect(textOnly.maxTokens).toBe(16_384);
	});
});
