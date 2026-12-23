/**
 * Run the local code against PROD data (prod DB + Supabase storage).
 *
 * Usage:
 *   npm run dev:remote             # email off: nothing is sent or queued
 *   npm run dev:remote -- --email  # really send emails (to real users!)
 *
 * Refuses unless this branch's migrations exactly match prod's.
 * Everything you click here changes real data.
 */
import { startRemoteServer } from "./lib/remote-server";

let stopServer: () => void = () => {};
const shutdown = () => {
	stopServer();
	process.exit(0);
};
// Registered before the server starts, so Ctrl-C mid-startup can't leave next dev running.
// SIGHUP is a closed terminal: next dev runs detached and wouldn't get it on its own.
process.on("SIGINT", shutdown);
process.on("SIGTERM", shutdown);
process.on("SIGHUP", shutdown);

startRemoteServer({ email: process.argv.includes("--email"), onSpawn: (stop) => (stopServer = stop) })
	.then((server) => server.child.on("exit", (code) => process.exit(code ?? 0)))
	.catch((err) => {
		console.error(err instanceof Error ? err.message : err);
		process.exit(1);
	});
