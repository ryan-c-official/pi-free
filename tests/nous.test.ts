/**
 * Nous Welcome anonymous tier.
 *
 * Pins:
 * - static catalog is one authoritatively-free model with the published limits
 * - keyless auth placeholder (no apiKey.check) keeps the provider visible
 * - anon mint persists the token (0600) BEFORE exchange, reuses a persisted
 *   token across modules, and caches the 900 s JWT
 * - dead anon token re-mints once; 428 challenge cooldown; host allowlist
 * - the stream wrapper swaps the placeholder for the JWT and applies the
 *   server-supplied inference base URL
 */
import {
	existsSync,
	mkdirSync,
	mkdtempSync,
	readFileSync,
	rmSync,
	statSync,
} from "node:fs";
import { resolve } from "node:path";
import type {
	AssistantMessage,
	AssistantMessageEventStream,
	Model,
	ProviderStreams,
	StreamOptions,
} from "@earendil-works/pi-ai/compat";
import { afterEach, describe, expect, it, vi } from "vitest";
import { createAssistantMessageEventStream } from "../lib/assistant-message-event-stream.ts";
import { fetchNousCatalog } from "../providers/nous/nous-models.ts";

const TOKEN_A = `anon_${"a".repeat(32)}`;
const TOKEN_B = `anon_${"b".repeat(32)}`;

let home: string | undefined;

afterEach(() => {
	vi.useRealTimers();
	vi.unstubAllGlobals();
	vi.unstubAllEnvs();
	if (home) rmSync(home, { recursive: true, force: true });
	home = undefined;
});

function pinHome(): void {
	const artifacts = resolve(".smoke-artifacts");
	mkdirSync(artifacts, { recursive: true });
	home = mkdtempSync(resolve(artifacts, "nous-"));
	vi.stubEnv("HOME", home);
	vi.stubEnv("USERPROFILE", home);
}

function json(body: unknown, status = 200): Response {
	return new Response(JSON.stringify(body), {
		status,
		headers: { "content-type": "application/json" },
	});
}

function stubFetch(
	handler: (url: string, init: RequestInit | undefined) => Response | undefined,
) {
	const calls: {
		url: string;
		method: string | undefined;
		userAgent: string | null;
		body: unknown;
	}[] = [];
	const fetchMock = vi.fn(async (input: string | URL | Request, init?: RequestInit) => {
		const url = input instanceof Request ? input.url : String(input);
		const headers = new Headers(
			init?.headers ?? (input instanceof Request ? input.headers : undefined),
		);
		calls.push({
			url,
			method: init?.method,
			userAgent: headers.get("user-agent"),
			body: typeof init?.body === "string" ? JSON.parse(init.body) : undefined,
		});
		const response = handler(url, init);
		if (!response) throw new Error(`Unexpected fetch: ${url}`);
		return response;
	});
	vi.stubGlobal("fetch", fetchMock);
	return { fetchMock, calls };
}

function exchangeResponse(token: string, baseUrl = "https://welcome-api.nousresearch.com/v1") {
	return json({
		access_token: token,
		token_type: "Bearer",
		expires_in: 900,
		inference_base_url: baseUrl,
	});
}

describe("Nous catalog", () => {
	it("publishes nous/welcome as a single authoritatively free model", () => {
		const { all, free } = fetchNousCatalog();
		expect(all).toHaveLength(1);
		expect(free).toHaveLength(1);
		expect(all[0]).toMatchObject({
			id: "nous/welcome",
			name: "Nous: Welcome",
			reasoning: true,
			contextWindow: 1_000_000,
			maxTokens: 65_536,
			_freeKnown: true,
			_isFree: true,
		});
	});
});

describe("Nous auth", () => {
	it("resolves keyless auth with a placeholder and no check", async () => {
		vi.resetModules();
		const { nousAuth } = await import("../providers/nous/nous-auth.ts");
		const result = await nousAuth.apiKey?.resolve({
			ctx: {} as never,
			credential: undefined,
			signal: new AbortController().signal,
		} as never);
		expect(result?.auth.apiKey).toBeTruthy();
		expect(nousAuth.apiKey).not.toHaveProperty("check");
	});

	it("mints, persists at 0600, exchanges, and caches the JWT", async () => {
		pinHome();
		const { calls } = stubFetch((url) => {
			if (url.endsWith("/api/anonymous/create")) {
				return json({ token: TOKEN_A, idle_ttl_days: 14 }, 201);
			}
			if (url.endsWith("/api/anonymous/token")) {
				return exchangeResponse("jwt-one");
			}
			return undefined;
		});
		vi.resetModules();
		const { ensureNousSession } = await import("../providers/nous/nous-auth.ts");

		const session = await ensureNousSession();
		expect(session).toEqual({
			jwt: "jwt-one",
			inferenceBaseUrl: "https://welcome-api.nousresearch.com/v1",
		});
		expect(calls).toHaveLength(2);
		expect(calls[0]?.method).toBe("POST");
		expect(calls[0]?.userAgent).toContain("hermes-agent");
		expect(calls[1]?.body).toMatchObject({ token: TOKEN_A, purpose: "inference" });

		const statePath = resolve(home as string, ".pi", "nous-anon.json");
		expect(existsSync(statePath)).toBe(true);
		expect(JSON.parse(readFileSync(statePath, "utf8"))).toEqual({ token: TOKEN_A });
		expect(statSync(statePath).mode & 0o777).toBe(0o600);

		// Cached JWT: no additional network.
		await expect(ensureNousSession()).resolves.toEqual(session);
		expect(calls).toHaveLength(2);

		// A fresh module reuses the persisted anon token (exchange only).
		vi.resetModules();
		const fresh = await import("../providers/nous/nous-auth.ts");
		await expect(fresh.ensureNousSession()).resolves.toEqual(session);
		expect(calls).toHaveLength(3);
		expect(calls[2]?.url).toContain("/api/anonymous/token");
		expect(calls[2]?.body).toMatchObject({ token: TOKEN_A });
	});

	it("re-mints once when the anon token is dead", async () => {
		pinHome();
		let createCount = 0;
		let exchangeCount = 0;
		stubFetch((url) => {
			if (url.endsWith("/api/anonymous/create")) {
				createCount += 1;
				return json({ token: createCount === 1 ? TOKEN_A : TOKEN_B }, 201);
			}
			if (url.endsWith("/api/anonymous/token")) {
				exchangeCount += 1;
				return exchangeCount === 1
					? json({ error: "invalid_request" }, 400)
					: exchangeResponse("jwt-fresh");
			}
			return undefined;
		});
		vi.resetModules();
		const { ensureNousSession } = await import("../providers/nous/nous-auth.ts");
		await expect(ensureNousSession()).resolves.toMatchObject({ jwt: "jwt-fresh" });
		expect(createCount).toBe(2);
		expect(exchangeCount).toBe(2);
	});

	it("stops at an unusable 428 browser challenge without retry-storming", async () => {
		pinHome();
		const { fetchMock } = stubFetch((url) => {
			if (url.endsWith("/api/anonymous/create")) {
				return json({ token: TOKEN_A }, 201);
			}
			if (url.endsWith("/api/anonymous/token")) {
				return json({ error: "challenge_required", challenges: [] }, 428);
			}
			return undefined;
		});
		vi.resetModules();
		const { ensureNousSession } = await import("../providers/nous/nous-auth.ts");
		await expect(ensureNousSession()).rejects.toThrow(/browser challenge/);
		const callsAfterChallenge = fetchMock.mock.calls.length;
		await expect(ensureNousSession()).rejects.toThrow(
			/browser (challenge|check)/,
		);
		expect(fetchMock.mock.calls.length).toBe(callsAfterChallenge);
	});

	it("presents a 428 browser challenge, polls status, then retries the exchange once", async () => {
		pinHome();
		vi.stubEnv("SSH_CONNECTION", "test"); // never spawn a browser in tests
		const statuses = ["pending", "none"];
		let tokenCalls = 0;
		const { calls } = stubFetch((url) => {
			if (url.endsWith("/api/anonymous/create")) {
				return json({ token: TOKEN_A }, 201);
			}
			if (url.endsWith("/api/anonymous/challenge/status")) {
				return json({ status: statuses.shift() ?? "none" });
			}
			if (url.endsWith("/api/anonymous/token")) {
				tokenCalls += 1;
				return tokenCalls === 1
					? json(
							{
								error: "challenge_required",
								message: "A quick check first.",
								challenges: [
									{
										type: "browser",
										url: "https://portal.nousresearch.com/challenge?code=ticket",
										required: true,
										expires_in: 60,
										interval: 1,
									},
								],
							},
							428,
						)
					: exchangeResponse("jwt-after-check");
			}
			return undefined;
		});
		vi.useFakeTimers();
		vi.resetModules();
		const auth = await import("../providers/nous/nous-auth.ts");
		const presented: { url: string; message: string }[] = [];
		auth.setNousChallengePresenter((challenge) => {
			presented.push({ url: challenge.url, message: challenge.message });
		});

		const pending = auth.ensureNousSession();
		await vi.advanceTimersByTimeAsync(0);
		expect(presented).toEqual([
			{
				url: "https://portal.nousresearch.com/challenge?code=ticket",
				message: "A quick check first.",
			},
		]);
		expect(calls[1]?.body).toMatchObject({
			token: TOKEN_A,
			client: { capabilities: ["browser-v1"] },
		});

		await vi.advanceTimersByTimeAsync(1000);
		await expect(pending).resolves.toMatchObject({ jwt: "jwt-after-check" });
		expect(tokenCalls).toBe(2);
		expect(
			calls.filter((call) => call.url.endsWith("/api/anonymous/challenge/status")),
		).toHaveLength(2);
		expect(
			calls.find((call) => call.url.endsWith("/api/anonymous/challenge/status"))
				?.body,
		).toEqual({ token: TOKEN_A });
	});

	it("skips presentation when the challenge already cleared before the first poll", async () => {
		pinHome();
		vi.stubEnv("SSH_CONNECTION", "test");
		let tokenCalls = 0;
		stubFetch((url) => {
			if (url.endsWith("/api/anonymous/create")) {
				return json({ token: TOKEN_A }, 201);
			}
			if (url.endsWith("/api/anonymous/challenge/status")) {
				return json({ status: "none" });
			}
			if (url.endsWith("/api/anonymous/token")) {
				tokenCalls += 1;
				return tokenCalls === 1
					? json(
							{
								error: "challenge_required",
								challenges: [
									{
										type: "browser",
										url: "https://portal.nousresearch.com/challenge?code=ticket",
										expires_in: 60,
										interval: 1,
									},
								],
							},
							428,
						)
					: exchangeResponse("jwt-cleared");
			}
			return undefined;
		});
		vi.useFakeTimers();
		vi.resetModules();
		const auth = await import("../providers/nous/nous-auth.ts");
		const presented: string[] = [];
		auth.setNousChallengePresenter((challenge) => presented.push(challenge.url));

		const pending = auth.ensureNousSession();
		await vi.advanceTimersByTimeAsync(0);
		await expect(pending).resolves.toMatchObject({ jwt: "jwt-cleared" });
		expect(presented).toEqual([]);
		expect(tokenCalls).toBe(2);
	});

	it("rejects an off-origin challenge URL without presenting or polling", async () => {
		pinHome();
		const { calls } = stubFetch((url) => {
			if (url.endsWith("/api/anonymous/create")) {
				return json({ token: TOKEN_A }, 201);
			}
			if (url.endsWith("/api/anonymous/token")) {
				return json(
					{
						error: "challenge_required",
						challenges: [
							{
								type: "browser",
								url: "https://evil.example/challenge?code=ticket",
							},
						],
					},
					428,
				);
			}
			return undefined;
		});
		vi.resetModules();
		const auth = await import("../providers/nous/nous-auth.ts");
		const presented: string[] = [];
		auth.setNousChallengePresenter((challenge) => presented.push(challenge.url));

		await expect(auth.ensureNousSession()).rejects.toThrow(
			/no usable browser URL/,
		);
		expect(presented).toEqual([]);
		expect(calls.some((call) => call.url.includes("/challenge/status"))).toBe(
			false,
		);
	});

	it("fails fast with the challenge link after a second 428 without looping", async () => {
		pinHome();
		vi.stubEnv("SSH_CONNECTION", "test");
		const statuses = ["pending", "failed"];
		let tokenCalls = 0;
		const { fetchMock } = stubFetch((url) => {
			if (url.endsWith("/api/anonymous/create")) {
				return json({ token: TOKEN_A }, 201);
			}
			if (url.endsWith("/api/anonymous/challenge/status")) {
				return json({ status: statuses.shift() ?? "pending" });
			}
			if (url.endsWith("/api/anonymous/token")) {
				tokenCalls += 1;
				return json(
					{
						error: "challenge_required",
						challenges: [
							{
								type: "browser",
								url: "https://portal.nousresearch.com/challenge?code=ticket",
								expires_in: 60,
								interval: 1,
							},
						],
					},
					428,
				);
			}
			return undefined;
		});
		vi.useFakeTimers();
		vi.resetModules();
		const auth = await import("../providers/nous/nous-auth.ts");
		const presented: string[] = [];
		auth.setNousChallengePresenter((challenge) => presented.push(challenge.url));

		const outcome = auth.ensureNousSession().then(
			() => undefined,
			(error: unknown) => error,
		);
		await vi.advanceTimersByTimeAsync(0);
		expect(presented).toHaveLength(1);
		await vi.advanceTimersByTimeAsync(1000);
		const error = await outcome;
		expect(error).toBeInstanceOf(Error);
		expect((error as Error).message).toContain(
			"Open https://portal.nousresearch.com/challenge?code=ticket",
		);
		expect(tokenCalls).toBe(2);

		const callsAfterFailure = fetchMock.mock.calls.length;
		await expect(auth.ensureNousSession()).rejects.toThrow(
			/Open https:\/\/portal\.nousresearch\.com\/challenge\?code=ticket/,
		);
		expect(fetchMock.mock.calls.length).toBe(callsAfterFailure);
	});

	it("rejects a non-allowlisted inference_base_url", async () => {
		pinHome();
		stubFetch((url) => {
			if (url.endsWith("/api/anonymous/create")) {
				return json({ token: TOKEN_A }, 201);
			}
			if (url.endsWith("/api/anonymous/token")) {
				return exchangeResponse("jwt-evil", "https://evil.example/v1");
			}
			return undefined;
		});
		vi.resetModules();
		const { ensureNousSession } = await import("../providers/nous/nous-auth.ts");
		await expect(ensureNousSession()).rejects.toThrow(/allowlisted/);
	});

	it("swaps the placeholder apiKey for the anonymous JWT and applies the server base URL", async () => {
		pinHome();
		stubFetch((url) => {
			if (url.endsWith("/api/anonymous/create")) {
				return json({ token: TOKEN_A }, 201);
			}
			if (url.endsWith("/api/anonymous/token")) {
				return exchangeResponse("jwt-stream");
			}
			return undefined;
		});
		vi.resetModules();
		const { createNousStreams } = await import("../providers/nous/nous-streams.ts");
		let seen: { apiKey?: string | undefined; baseUrl?: string | undefined } = {};
		const base: ProviderStreams = {
			stream: (model, _context, options) => {
				seen = { apiKey: options?.apiKey, baseUrl: model.baseUrl };
				const inner = createAssistantMessageEventStream();
				const message: AssistantMessage = {
					role: "assistant",
					content: [],
					api: model.api,
					provider: model.provider,
					model: model.id,
					usage: {
						input: 0,
						output: 0,
						cacheRead: 0,
						cacheWrite: 0,
						totalTokens: 0,
						cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 },
					},
					stopReason: "stop",
					timestamp: Date.now(),
				};
				queueMicrotask(() => inner.push({ type: "done", reason: "stop", message }));
				// SAFETY: local shell forwards the same event protocol as the
				// pi-ai class whose private field the declared type carries.
				const stream = inner as unknown as AssistantMessageEventStream;
				return stream;
			},
			streamSimple: () => {
				throw new Error("not used");
			},
		};
		const streams = createNousStreams(base);
		const model = {
			id: "nous/welcome",
			name: "Nous: Welcome",
			api: "openai-completions",
			provider: "nous",
			baseUrl: "https://placeholder.invalid/v1",
			reasoning: true,
			input: ["text"],
			cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 },
			contextWindow: 1_000_000,
			maxTokens: 65_536,
		} as Model<"openai-completions">;
		const options: StreamOptions = { apiKey: "pi-free-nous-anon" };
		const result = await streams
			.stream(model, { messages: [] } as never, options)
			.result();
		expect(result.stopReason).toBe("stop");
		expect(seen).toEqual({
			apiKey: "jwt-stream",
			baseUrl: "https://welcome-api.nousresearch.com/v1",
		});
	});
});
