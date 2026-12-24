/**
 * Point HOME at a temp dir before any repo module resolves `PI_DATA_DIR`.
 *
 * `lib/paths.ts` computes `PI_DATA_DIR = join(resolveHomeDir(), ".pi")` at
 * module load, and the session-start refresh nudge defers to an on-disk
 * lock in that directory. Against the real `~/.pi` these tests are not
 * repeatable: a run leaves `free-refresh-sync.lock` behind, and the next
 * run reads it as "a peer is mid-round" and skips the refresh it asserts
 * on. Vitest loads a `setupFiles` entry ahead of the test module, which is
 * the only place early enough to win that race.
 *
 * Sets `process.env.HOME` directly rather than `vi.stubEnv`, which needs a
 * test context that setup files do not have.
 */
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const home = mkdtempSync(join(tmpdir(), "pi-free-home-"));
process.env.HOME = home;
process.env.USERPROFILE = home;
