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
    rmSync(join(state, "v3", "d1"), { recursive: true, force: true });
    migrate();
    load("db/seed.sql");
    load("db/demo.sql");
  },
};
const command = commands[process.argv[2]];
if (!command) throw new Error("Use: migrate, seed, demo or fresh");
command();