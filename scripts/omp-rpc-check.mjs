#!/usr/bin/env node
/**
 * OMP RPC smoke check: boot OMP with pi-free as an extension and verify
 * it loads cleanly, registers the expected commands, answers model
 * queries, and survives session replacement.
 *
 * Wire framing/helpers mirror scripts/lib/rpc-driver.mjs, but this driver
 * spawns the `omp` binary directly instead of node + pi's cli.js.
 */

import { spawn } from "node:child_process";

const EXPECTED_COMMANDS = [
	"toggle-free",
	"free-providers",
	"pi-free-health",
	"pi-free-settings",
	"hide-provider",
	"show-provider",
];

const TOTAL_TIMEOUT_MS = 60_000;

const omp = spawn(
	"omp",
	["--mode", "rpc", "--no-session", "--no-extensions", "-e", "./index.ts"],
	{
		cwd: process.cwd(),
		stdio: ["pipe", "pipe", "inherit"],
		env: process.env,
		shell: false,
	},
);

const state = {
	buffer: "",
	commands: [],
	extensionErrors: [],
	pending: null,
	finished: false,
	timer: null,
};

function finish(code, message) {
	if (state.finished) return;
	state.finished = true;
	clearTimeout(state.timer);
	if (message) console.log(message);
	try {
		omp.kill("SIGKILL");
	} catch {
		// The process may already have exited.
	}
	process.exit(code);
}

state.timer = setTimeout(() => {
	finish(2, "TIMEOUT: OMP RPC checks exceeded 60s");
}, TOTAL_TIMEOUT_MS);
if (state.timer.unref) state.timer.unref();

function handleLine(line) {
	let message;
	try {
		message = JSON.parse(line);
	} catch {
		return;
	}
	if (
		(message.type === "event" && message.event === "extension_error") ||
		message.type === "extension_error"
	) {
		state.extensionErrors.push(message);
		console.log("extension_error:", JSON.stringify(message).slice(0, 500));
		finish(
			1,
			`FAIL: extension_error events observed: ${JSON.stringify(message).slice(0, 500)}`,
		);
		return;
	}
	if (
		message.type === "available_commands_update" &&
		Array.isArray(message.commands)
	) {
		state.commands = message.commands;
		return;
	}
	if (message.type !== "response" || !state.pending) return;
	if (message.command !== state.pending.command) return;
	const current = state.pending;
	state.pending = null;
	if (message.error) {
		current.reject(new Error(`${message.command}: ${message.error}`));
	} else {
		current.resolve(message.data);
	}
}

omp.stdout.on("data", (data) => {
	state.buffer += data.toString();
	let newline;
	while ((newline = state.buffer.indexOf("\n")) >= 0) {
		const line = state.buffer.slice(0, newline).replace(/\r$/, "");
		state.buffer = state.buffer.slice(newline + 1);
		if (line.trim()) handleLine(line);
	}
});

omp.on("error", (error) => {
	finish(1, `FAIL: could not start OMP: ${error.message}`);
});

omp.on("exit", (code) => {
	if (state.finished) return;
	finish(1, `FAIL: OMP exited early (code ${code ?? "unknown"})`);
});

function send(command, stepTimeoutMs = 20_000) {
	return new Promise((resolveSend, rejectSend) => {
		const stepTimer = setTimeout(
			() => rejectSend(new Error(`timed out waiting for ${command.type}`)),
			stepTimeoutMs,
		);
		if (stepTimer.unref) stepTimer.unref();
		state.pending = {
			command: command.type,
			resolve: (data) => {
				clearTimeout(stepTimer);
				resolveSend(data);
			},
			reject: (error) => {
				clearTimeout(stepTimer);
				rejectSend(error);
			},
		};
		try {
			omp.stdin.write(`${JSON.stringify(command)}\n`);
		} catch (error) {
			state.pending = null;
			clearTimeout(stepTimer);
			rejectSend(error);
		}
	});
}

const sleep = (ms) =>
	new Promise((resolveSleep) => setTimeout(resolveSleep, ms));

async function waitFor(fn, { timeoutMs: budgetMs, intervalMs = 2000, label }) {
	const deadline = Date.now() + budgetMs;
	let lastError;
	for (;;) {
		try {
			const value = await fn();
			if (value) return value;
		} catch (error) {
			lastError = error;
		}
		if (Date.now() >= deadline) {
			throw new Error(
				`timed out waiting for ${label} after ${budgetMs}ms${lastError ? `: ${lastError.message}` : ""}`,
			);
		}
		await sleep(intervalMs);
	}
}

async function waitCommands(phase) {
	return waitFor(
		() => {
			const commands = state.commands ?? [];
			const names = new Set(commands.map((command) => command.name));
			const missing = EXPECTED_COMMANDS.filter((name) => !names.has(name));
			if (missing.length > 0) {
				throw new Error(
					`${phase}: missing pi-free command(s): ${missing.join(", ")}`,
				);
			}
			console.log(`${phase}: commands ok (${names.size} total)`);
			return commands;
		},
		{ timeoutMs: 25_000, intervalMs: 500, label: `${phase} pi-free commands` },
	);
}

try {
	await waitCommands("boot");

	const models = (await send({ type: "get_available_models" })).models;
	if (!Array.isArray(models)) {
		throw new Error(
			`get_available_models returned non-array models (${typeof models})`,
		);
	}
	console.log(`boot: models ok (${models.length} total)`);

	const replaced = await send({ type: "new_session" });
	if (replaced?.cancelled) {
		throw new Error("new_session was cancelled by an extension");
	}
	console.log("new_session ok (replacement settled)");

	await waitCommands("post-replacement");

	if (state.extensionErrors.length > 0) {
		throw new Error(
			`${state.extensionErrors.length} extension_error event(s) observed`,
		);
	}

	finish(0, "PASS: OMP boot + commands + models ok");
} catch (error) {
	finish(1, `FAIL: ${error instanceof Error ? error.message : String(error)}`);
}
