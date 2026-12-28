/**
 * `npm run telegram:takeover` hands the real bot back to the live site. Every rule here is
 * about order; getting one wrong means prod redoes messages, or the bot stays pointed at a
 * laptop, or local code keeps running on prod data.
 */
import { describe, test, expect, vi } from "vitest";
import { checkProdAcceptsSecret, handBack, type HandBackState, type HandBackSteps } from "../../scripts/lib/takeover-handback";
import { TELEGRAM_SECRET_HEADER } from "@/lib/const/telegram";

/** Steps that record the order they ran in. `fail` makes the named steps reject. */
function recordingSteps(fail: Partial<Record<"confirm" | "drain" | "restore", boolean>> = {}) {
	const calls: string[] = [];
	const step = (name: "confirm" | "drain" | "restore") => async (arg?: unknown) => {
		calls.push(arg === undefined ? name : `${name}(${arg})`);
		if (fail[name]) throw new Error(`${name} failed`);
	};
	const steps: HandBackSteps = {
		confirm: step("confirm"),
		drain: step("drain"),
		restore: step("restore"),
		stopServer: () => calls.push("stopServer"),
		forgetState: () => calls.push("forgetState"),
		log: () => {},
		logError: () => {},
	};
	return { calls, steps };
}

const takenOver: HandBackState = { tookOver: true, lastConfirmed: 41, quick: false, serverGone: false };

describe("handBack", () => {
	test("confirms what was relayed first, then waits, restores, and stops the server", async () => {
		const { calls, steps } = recordingSteps();
		expect(await handBack("Ctrl-C", takenOver, steps)).toEqual({ ok: true });
		expect(calls).toEqual(["confirm(42)", "drain", "restore", "stopServer"]);
	});

	test("nothing relayed → nothing to confirm", async () => {
		const { calls, steps } = recordingSteps();
		await handBack("Ctrl-C", { ...takenOver, lastConfirmed: undefined }, steps);
		expect(calls).toEqual(["drain", "restore", "stopServer"]);
	});

	test("terminal closed (quick) → no wait, and confirm still comes before restore", async () => {
		const { calls, steps } = recordingSteps();
		await handBack("Terminal closed", { ...takenOver, quick: true }, steps);
		expect(calls).toEqual(["confirm(42)", "restore", "stopServer"]);
	});

	test("local server already gone → no wait", async () => {
		const { calls, steps } = recordingSteps();
		await handBack("The local server exited", { ...takenOver, serverGone: true }, steps);
		expect(calls).toEqual(["confirm(42)", "restore", "stopServer"]);
	});

	test("restore fails → the server is still stopped and the result says so", async () => {
		const { calls, steps } = recordingSteps({ restore: true });
		expect(await handBack("Crashed", takenOver, steps)).toEqual({ ok: false });
		expect(calls).toEqual(["confirm(42)", "drain", "restore", "stopServer"]);
	});

	test("confirm or drain failing doesn't stop the hand-back", async () => {
		const { calls, steps } = recordingSteps({ confirm: true, drain: true });
		expect(await handBack("Ctrl-C", takenOver, steps)).toEqual({ ok: true });
		expect(calls).toEqual(["confirm(42)", "drain", "restore", "stopServer"]);
	});

	test("stopped before taking the bot → forget the saved state, restore nothing", async () => {
		const { calls, steps } = recordingSteps();
		await handBack("Ctrl-C", { ...takenOver, tookOver: false }, steps);
		expect(calls).toEqual(["forgetState", "stopServer"]);
	});
});

describe("checkProdAcceptsSecret", () => {
	const URL = "https://example.test/api/telegram/webhook";
	const answering = (status: number) => vi.fn(async () => new Response("{}", { status })) as unknown as typeof fetch;

	test("sends an empty update with the secret header, and passes on 200", async () => {
		const fetchImpl = answering(200);
		await expect(checkProdAcceptsSecret(URL, "s3cret", fetchImpl)).resolves.toBeUndefined();
		const [url, init] = vi.mocked(fetchImpl).mock.calls[0];
		expect(url).toBe(URL);
		expect(init).toMatchObject({ method: "POST", body: "{}" });
		expect((init!.headers as Record<string, string>)[TELEGRAM_SECRET_HEADER]).toBe("s3cret");
	});

	test("401 → refuses, naming the secret", async () => {
		await expect(checkProdAcceptsSecret(URL, "wrong", answering(401))).rejects.toThrow(/TELEGRAM_WEBHOOK_SECRET/);
	});

	test("a server error → refuses as unverified", async () => {
		await expect(checkProdAcceptsSecret(URL, "s3cret", answering(500))).rejects.toThrow(/Couldn't verify/);
	});

	test("unreachable → refuses", async () => {
		const down = vi.fn(async () => {
			throw new Error("ECONNREFUSED");
		}) as unknown as typeof fetch;
		await expect(checkProdAcceptsSecret(URL, "s3cret", down)).rejects.toThrow(/Couldn't reach/);
	});
});
