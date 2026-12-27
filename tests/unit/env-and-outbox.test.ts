/**
 * Two guards for running local code on prod data:
 * - loadEnv is the one owner of env file order, and production never reads .env.local
 *   (that file points things at the laptop).
 * - EMAIL_OUTBOX_DISABLED keeps dev:remote from queueing notification email that prod's
 *   flush would send to real people.
 */
import { describe, test, expect, vi, beforeEach, afterEach } from "vitest";
import { mkdtempSync, writeFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

vi.mock("@/lib/utils/server/prisma", () => ({ prisma: { emailOutbox: { createMany: vi.fn() } } }));

import { loadEnv, envFilesFor } from "../../scripts/lib/env";
import { enqueueEmails, type EmailOutboxEntry } from "@/lib/utils/server/email-outbox";
import { prisma } from "@/lib/utils/server/prisma";

const KEY = "PL_TEST_ENV_ORDER";

describe("loadEnv", () => {
	let dir: string;
	beforeEach(() => {
		dir = mkdtempSync(join(tmpdir(), "pl-env-"));
		writeFileSync(join(dir, ".env"), `${KEY}=base\n`);
		writeFileSync(join(dir, ".env.development"), `${KEY}=development\n`);
		writeFileSync(join(dir, ".env.production"), `${KEY}=production\n`);
		writeFileSync(join(dir, ".env.local"), `${KEY}=local\n`);
		delete process.env[KEY];
	});
	afterEach(() => {
		rmSync(dir, { recursive: true, force: true });
		delete process.env[KEY];
	});

	test("production: the prod file overrides .env, and .env.local is never read", () => {
		loadEnv("production", dir);
		expect(process.env[KEY]).toBe("production");
		expect(envFilesFor("production")).not.toContain(".env.local");
	});

	test("development: .env.local is applied last", () => {
		loadEnv("development", dir);
		expect(process.env[KEY]).toBe("local");
	});

	test("with no mode, anything but NODE_ENV=production is development", () => {
		expect(loadEnv(undefined, dir).mode).toBe(process.env.NODE_ENV === "production" ? "production" : "development");
	});

	test("reports missing files", () => {
		rmSync(join(dir, ".env.production"));
		expect(loadEnv("production", dir).missing).toEqual([".env.production"]);
	});
});

describe("enqueueEmails", () => {
	const entry = { recipientUserId: "u1", contextPageId: null, sourceId: "s1" } as unknown as EmailOutboxEntry;
	beforeEach(() => vi.mocked(prisma.emailOutbox.createMany).mockReset());
	afterEach(() => vi.unstubAllEnvs());

	test("queues rows normally", async () => {
		await enqueueEmails([entry]);
		expect(prisma.emailOutbox.createMany).toHaveBeenCalledWith({ data: [entry] });
	});

	test("queues nothing when EMAIL_OUTBOX_DISABLED=1 (dev:remote)", async () => {
		vi.stubEnv("EMAIL_OUTBOX_DISABLED", "1");
		vi.spyOn(console, "log").mockImplementation(() => {});
		await enqueueEmails([entry]);
		expect(prisma.emailOutbox.createMany).not.toHaveBeenCalled();
	});
});
