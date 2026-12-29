import { spawnSync } from "node:child_process";
import { rmSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";

const state = join(homedir(), ".cache", "victoria-hotel", "wrangler");
function wrangler(...args) {
  const run = spawnSync(process.execPath,
    ["node_modules/wrangler/bin/wrangler.js", "d1", ...args, "--local", "--persist-to", state],
    { stdio: "inherit" });
  if (run.status !== 0) process.exit(run.status ?? 1);
}
const migrate = () => wrangler("migrations", "apply", "victoria-hotel-db");
const load = (file) => wrangler("execute", "victoria-hotel-db", "--file", file);
const commands = {
  migrate,
  seed: () => load("db/seed.sql"),
  demo: () => load("db/demo.sql"),
  fresh: () => {
        try {
      rmSync(join(state, "v3", "d1"), { recursive: true, force: true });
    } catch (error) {
      console.error("Could not delete the local database. Stop pnpm dev first.", error.message);
      process.exit(1);
    }
    migrate();
    load("db/seed.sql");
    load("db/demo.sql");
  },
};
const command = commands[process.argv[2]];
if (!command) {
  console.error("Use: migrate, seed, demo or fresh");
  process.exit(1);
}
command();
