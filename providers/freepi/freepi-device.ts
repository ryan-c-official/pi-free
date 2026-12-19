/**
 * FreePI GitHub device-flow login.
 *
 * FreePI mints its JWT through GitHub's device flow, but wraps it in its own
 * endpoints — it is not GitHub's device grant:
 *
 *   1. POST /auth/github/device {poll_secret:true}
 *        → { session_id, user_code, verification_uri, interval,
 *            expires_in, poll_secret }
 *   2. POST /auth/consent {session_id, consent_version:"4"}
 *        Consent is recorded BEFORE polling; every poll without it is
 *        403 consent_required.
 *   3. POST /auth/token {session_id, poll_secret, …} every `interval`s
 *        until the JWT is returned. The poll must echo `poll_secret` — a
 *        poll without it is 404 "unknown session".
 *
 * Verified live 2026-12-19. The JWT is valid 90 days; there is no refresh
 * endpoint, so expiry means logging in again.
 */

import { BASE_URL_FREEPI } from "../../constants.ts";

/** Bumped by the upstream when the consent text changes. */
const CONSENT_VERSION = "4";

export interface FreePiDeviceGrant {
	session_id: string;
	user_code: string;
	verification_uri: string;
	interval: number;
	expires_in: number;
	poll_secret: string;
	startedAt: number;
}

function sleep(ms: number, signal?: AbortSignal): Promise<void> {
	return new Promise((resolve, reject) => {
		const timer = setTimeout(resolve, ms);
		signal?.addEventListener(
			"abort",
			() => {
				clearTimeout(timer);
				reject(signal.reason);
			},
			{ once: true },
		);
	});
}

async function postJson(
	path: string,
	body: Record<string, unknown>,
	signal?: AbortSignal,
): Promise<{ status: number; json: Record<string, unknown> }> {
	const init: RequestInit = {
		method: "POST",
		headers: { "Content-Type": "application/json" },
		body: JSON.stringify(body),
	};
	if (signal) init.signal = signal;
	const res = await fetch(`${BASE_URL_FREEPI}${path}`, init);
	let json: Record<string, unknown> = {};
	try {
		json = (await res.json()) as Record<string, unknown>;
	} catch {
		// A non-JSON body is treated as an empty payload; status carries the verdict.
	}
	return { status: res.status, json };
}

export async function startFreepiDeviceFlow(
	signal?: AbortSignal,
): Promise<FreePiDeviceGrant> {
	const { status, json } = await postJson(
		"/auth/github/device",
		{ poll_secret: true },
		signal,
	);
	if (status !== 200 || typeof json["session_id"] !== "string") {
		throw new Error(`freepi device start ${status}`);
	}

	const grant: FreePiDeviceGrant = {
		session_id: json["session_id"],
		user_code: String(json["user_code"] ?? ""),
		verification_uri: String(
			json["verification_uri"] ?? "https://github.com/login/device",
		),
		interval: Number(json["interval"] ?? 5),
		expires_in: Number(json["expires_in"] ?? 900),
		poll_secret: String(json["poll_secret"] ?? ""),
		startedAt: Date.now(),
	};

	// Consent must be recorded before the first poll or every poll is 403.
	const consent = await postJson(
		"/auth/consent",
		{ session_id: grant.session_id, consent_version: CONSENT_VERSION },
		signal,
	);
	if (consent.status !== 200) {
		throw new Error(`freepi consent ${consent.status}`);
	}

	return grant;
}

export async function pollFreepiDeviceFlow(
	grant: FreePiDeviceGrant,
	signal?: AbortSignal,
): Promise<string> {
	const deadline = grant.startedAt + grant.expires_in * 1000;
	let interval = grant.interval * 1000;

	for (;;) {
		if (Date.now() >= deadline) {
			throw new Error("freepi device code expired");
		}
		await sleep(interval, signal);
		if (Date.now() >= deadline) {
			throw new Error("freepi device code expired");
		}

		const { status, json } = await postJson(
			"/auth/token",
			{ session_id: grant.session_id, poll_secret: grant.poll_secret },
			signal,
		);

		// Success: the JWT. The upstream has used `token` and `access_token`;
		// both are accepted so a rename does not break login.
		const token =
			typeof json["token"] === "string"
				? json["token"]
				: typeof json["access_token"] === "string"
					? json["access_token"]
					: undefined;
		if (status === 200 && token) return token;

		const code = String(json["code"] ?? json["error"] ?? "");
		if (code === "authorization_pending" || status === 202 || status === 404) {
			// 404 "unknown session" is transient while GitHub's authorization
			// propagates; keep polling until the deadline.
			continue;
		}
		if (code === "slow_down") {
			interval += 5000;
			continue;
		}
		if (code === "access_denied") {
			throw new Error("freepi login denied");
		}
		if (code === "expired_token") {
			throw new Error("freepi device code expired");
		}
		throw new Error(`freepi token ${status}`);
	}
}
