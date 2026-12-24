import { defineConfig } from "vitest/config";

// Two files need settings the rest of the suite must not inherit:
//  - native-openai-provider resolves `PI_DATA_DIR` from HOME at module load
//    (see tests/helpers/isolated-home.ts); a global setupFiles entry would
//    rewrite HOME for every test, including worker-threaded and chdir-
//    dependent ones (defect shape 12).
//  - openrouter-free-view and opencode-readiness boot a real Pi runtime, a
//    refresh cycle, or a real relay child process: well over 10s on a phone
//    while passing in seconds on CI.
// Both are project splits rather than global config for that reason.
const isolatedHomeFile = "tests/native-openai-provider.test.ts";
const slowBootFiles = [
	"tests/openrouter-free-view.test.ts",
	"tests/opencode-readiness.test.ts",
];
const shared = {
	globals: true,
	environment: "node" as const,
};
const excluded = ["node_modules", ".pi-lens", ".claude"];

export default defineConfig({
	test: {
		coverage: {
			provider: "v8",
			reporter: ["text", "json", "html"],
			exclude: [
				"node_modules/",
				".pi-lens/",
				".claude/",
				"**/*.d.ts",
				"**/*.test.ts",
			],
		},
		projects: [
			{
				test: {
					...shared,
					name: "default",
					include: ["**/*.test.ts"],
					// .claude holds agent worktrees: full repo copies whose tests must not run here.
					exclude: [...excluded, isolatedHomeFile, ...slowBootFiles],
					testTimeout: 10000,
				},
			},
			{
				test: {
					...shared,
					name: "isolated-home",
					setupFiles: ["./tests/helpers/isolated-home.ts"],
					include: [isolatedHomeFile],
					exclude: excluded,
					testTimeout: 10000,
				},
			},
			{
				test: {
					...shared,
					name: "slow-boot",
					include: slowBootFiles,
					exclude: excluded,
					testTimeout: 40000,
				},
			},
		],
	},
	resolve: {
		alias: {
			"@": ".",
		},
	},
});
