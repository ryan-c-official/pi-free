/**
 * #572 / settings menu: hide/show and API-key edits from the providers page
 * persist to the real config module against an isolated temp HOME.
 *
 * The TUI workbench is replaced by a scripted fake: the first call captures
 * `options.onEdit`, runs the edit under test, and returns a non-terminal
 * action so the page loops; the second call closes it.
 */
import {
	mkdirSync,
	mkdtempSync,
	readFileSync,
	rmSync,
	writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
	showWorkbench: vi.fn(),
	panelConfirm: vi.fn(async () => true),
}));

vi.mock("../lib/registry.ts", () => ({
	resolveModelView: vi.fn(() => "free"),
	getGlobalFreeOnly: vi.fn(() => true),
	applyGlobalFilter: vi.fn(),
}));

vi.mock("../lib/ui/workbench.ts", () => ({
	showWorkbench: mocks.showWorkbench,
	workbenchState: (value?: string) => ({
		query: "",
		value,
		focus: "list",
		detail: 0,
		scroll: 0,
		action: 0,
	}),
}));

vi.mock("../lib/ui/panel.ts", () => ({
	panelConfirm: mocks.panelConfirm,
}));

let testHome = "";

beforeEach(() => {
	testHome = mkdtempSync(join(tmpdir(), "pi-free-settings-"));
	mkdirSync(join(testHome, ".pi"), { recursive: true });
	vi.stubEnv("HOME", testHome);
	vi.stubEnv("USERPROFILE", testHome);
	vi.resetModules();
	mocks.showWorkbench.mockReset();
	mocks.panelConfirm.mockReset();
	mocks.panelConfirm.mockResolvedValue(true);
});

afterEach(() => {
	vi.unstubAllEnvs();
	rmSync(testHome, { recursive: true, force: true });
});

function readConfig(home: string): Record<string, unknown> {
	try {
		return JSON.parse(
			readFileSync(join(home, ".pi", "free.json"), "utf8"),
		) as Record<string, unknown>;
	} catch {
		return {};
	}
}

type FakeItem = {
	value: string;
	details?: Array<{
		title: string;
		fields?: Array<{
			label: string;
			value: string;
			action?: string;
			editor?: unknown;
		}>;
	}>;
};

function findField(
	item: FakeItem,
	action: string,
): NonNullable<NonNullable<FakeItem["details"]>[number]["fields"]>[number] {
	for (const section of item.details ?? []) {
		for (const field of section.fields ?? []) {
			if (field.action === action) return field;
		}
	}
	throw new Error(`field action "${action}" not found on ${item.value}`);
}

/** Run `edit` once against the providers page, then close the loop. */
async function runProvidersEdit(
	edit: (
		onEdit: (
			item: FakeItem,
			field: unknown,
			value: string,
		) => Promise<string | undefined>,
		items: FakeItem[],
	) => Promise<void>,
): Promise<void> {
	let calls = 0;
	let editDone: Promise<void> | undefined;
	mocks.showWorkbench.mockImplementation(
		async (
			_ctx: unknown,
			options: {
				items: FakeItem[] | (() => FakeItem[]);
				onEdit: (
					item: FakeItem,
					field: unknown,
					value: string,
				) => Promise<string | undefined>;
			},
		) => {
			calls += 1;
			if (calls === 1) {
				// The page passes a getter so edits re-render fresh rows.
				const items =
					typeof options.items === "function" ? options.items() : options.items;
				editDone = edit(options.onEdit, items);
				await editDone;
				return { action: "noop" };
			}
			return { action: "close" };
		},
	);

	// Static import cannot work: config.ts resolves CONFIG_PATH from HOME at
	// module load, so the module must load after the temp HOME is stubbed.
	const { showProvidersPage } = await import("../lib/settings-menu.ts");
	const nav = await showProvidersPage({} as never, {} as never);
	expect(nav).toBe("close");
	expect(calls).toBe(2);
}

describe("settings-menu providers page", () => {
	it("hides a provider and persists the wildcard marker", async () => {
		await runProvidersEdit(async (onEdit, items) => {
			const item = items.find((i) => i.value === "zenmux");
			expect(item).toBeDefined();
			const field = findField(item!, "hidden");
			await onEdit(item!, field, "hide");
		});

		const cfg = readConfig(testHome);
		expect(cfg.hidden_models).toContain("zenmux/*");
	});

	it("shows a hidden provider and removes the wildcard marker", async () => {
		writeFileSync(
			join(testHome, ".pi", "free.json"),
			JSON.stringify({ hidden_models: ["zenmux/*"] }, null, 2),
		);

		await runProvidersEdit(async (onEdit, items) => {
			const item = items.find((i) => i.value === "zenmux");
			expect(item).toBeDefined();
			const field = findField(item!, "hidden");
			expect(field.value).toBe("hidden");
			await onEdit(item!, field, "show");
		});

		const cfg = readConfig(testHome);
		expect(cfg.hidden_models).not.toContain("zenmux/*");
	});

	it("saves an API key to config", async () => {
		await runProvidersEdit(async (onEdit, items) => {
			const item = items.find((i) => i.value === "zenmux");
			expect(item).toBeDefined();
			const field = findField(item!, "api_key");
			await onEdit(item!, field, "mytestapikey");
		});

		const cfg = readConfig(testHome);
		expect(cfg.zenmux_api_key).toBe("mytestapikey");
	});

	it("ignores an empty API key submission", async () => {
		await runProvidersEdit(async (onEdit, items) => {
			const item = items.find((i) => i.value === "zenmux");
			expect(item).toBeDefined();
			const field = findField(item!, "api_key");
			await onEdit(item!, field, "");
		});

		const cfg = readConfig(testHome);
		expect(cfg.zenmux_api_key ?? "").toBe("");
	});

	it("saves an Ollama Cloud key under ollama_api_key", async () => {
		await runProvidersEdit(async (onEdit, items) => {
			const item = items.find((i) => i.value === "ollama-cloud");
			expect(item).toBeDefined();
			const field = findField(item!, "api_key");
			await onEdit(item!, field, "myollamakey");
		});

		const cfg = readConfig(testHome);
		expect(cfg.ollama_api_key).toBe("myollamakey");
		expect(cfg.ollama_cloud_api_key).toBeUndefined();
	});

	it("host-managed providers (opencode-free) have no Hidden field", async () => {
		await runProvidersEdit(async (_onEdit, items) => {
			const item = items.find((i) => i.value === "opencode-free");
			expect(item).toBeDefined();
			const hiddenField = item!.details
				?.flatMap((s) => s.fields ?? [])
				.find((f) => f.action === "hidden");
			expect(hiddenField).toBeUndefined();
		});
	});
});
