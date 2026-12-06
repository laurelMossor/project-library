import { execSync } from "child_process";

/** After the database tests, put the dev seed back. Running test:db resets dev data, as e2e does. */
export async function teardown() {
  execSync("npm run db:seed:dev", { stdio: "inherit" });
}
