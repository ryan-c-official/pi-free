/**
 * Free models must sort before paid models in the "all" catalog view.
 *
 * Recurrence this prevents: toggling a native provider to all listed the paid
 * catalog with free models buried at upstream order positions (Kilo served
 * 14 free models across 450 rows), so the free entries looked hidden in the
 * picker. Free-only view remains exactly the free subset.
 */
import { describe, expect, it, vi } from "vitest";

const mockView = vi.hoisted(() => ({ current: "all" as "free" | "all" }));

vi.mock("../config.ts", async (importOriginal) => {
	const actual = await importOriginal<Record<string, unknown>>();
	return { ...actual, applyHidden: (models: unknown[]) => models };
});

vi.mock("../lib/registry.ts", async (importOriginal) => {
	const actual = await importOriginal<Record<string, unknown>>();
	return { ...actual, resolveModelView: () => mockView.current };
});

import { filterNativeModels } from "../lib/native-provider.ts";

const model = (id: string): { id: string } => ({ id });

describe("filterNativeModels view ordering", () => {
	const paidA = model("paid-a");
	const freeA = model("free-a");
	const paidB = model("paid-b");
	const freeB = model("free-b");
	const models = [paidA, freeA, paidB, freeB];
	const freeModels = [{ id: "free-a" }, { id: "free-b" }] as never;

	it("orders free models before paid in all view, preserving relative order", () => {
		mockView.current = "all";
		const visible = filterNativeModels("probe", models as never, {
			freeModels,
		}) as unknown as { id: string }[];
		expect(visible.map((m) => m.id)).toEqual([
			"free-a",
			"free-b",
			"paid-a",
			"paid-b",
		]);
	});

	it("keeps only free models in free view", () => {
		mockView.current = "free";
		const visible = filterNativeModels("probe", models as never, {
			freeModels,
		}) as unknown as { id: string }[];
		expect(visible.map((m) => m.id)).toEqual(["free-a", "free-b"]);
	});
});
