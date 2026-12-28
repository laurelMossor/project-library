// ⚠️ SERVER-ONLY: Prisma + crypto

import { prisma } from "./prisma";
import { generateRawToken, hashToken } from "./auth-tokens";
import { NEW_PROFILE_VISIBILITY } from "@/lib/const/content-visibility";

/** Default validity for new invites (script / future admin UI). */
export const SIGNUP_INVITE_TTL_DAYS = 14;

/**
 * Create a pending invite. Returns the raw token once — store only hashToken(rawToken) in DB.
 */
export async function createSignupInvite(
	email: string,
	options?: { expiresInDays?: number }
): Promise<{ id: string; rawToken: string; expiresAt: Date }> {
	const normalizedEmail = email.toLowerCase().trim();
	const rawToken = generateRawToken();
	const tokenHash = hashToken(rawToken);
	const days = options?.expiresInDays ?? SIGNUP_INVITE_TTL_DAYS;
	const expiresAt = new Date(Date.now() + days * 24 * 60 * 60 * 1000);

	const { id } = await prisma.signupInvite.create({
		data: {
			email: normalizedEmail,
			tokenHash,
			expiresAt,
		},
		select: { id: true },
	});

	return { id, rawToken, expiresAt };
}

export type ConsumeInviteResult =
	// `signupInviteId`: the link the account was created from (a page's email invite may have sent it).
	| { ok: true; userId: string; signupInviteId: string }
	// `handleConflict` marks the P2002 handle race specifically, so an auto-generated-handle
	// caller can retry with a fresh handle instead of surfacing a dead-end error.
	| { ok: false; error: string; handleConflict?: boolean };

/**
 * Validates invite token, marks it used, and creates the user (with
 * companion Handle row) in one transaction.
 *
 * The handle is lowercased here (canonical storage form — INV-7). Caller is still
 * responsible for:
 *   - Running `validateHandle` + `isReservedHandle` + `isHandleTaken` first
 *     (the `isHandleTaken` check is a UX pre-check; the DB unique constraint
 *     on `handles.handle` is the actual guarantee).
 *
 * Email uniqueness is checked here inside the transaction; handle uniqueness
 * is enforced by the DB constraint and surfaces as Prisma `P2002`. If a
 * concurrent registration claims the handle between `isHandleTaken` and this
 * insert, the constraint throws and the catch block returns the friendly
 * "handle already taken" error instead of leaking the Prisma error.
 */
export async function consumeInviteAndCreateUser(args: {
	normalizedEmail: string;
	handle: string;
	passwordHash: string;
	rawInviteToken: string;
	displayName?: string | null;
}): Promise<ConsumeInviteResult> {
	const tokenHash = hashToken(args.rawInviteToken);
	// Handles are always stored lowercase (INV-7) — canonicalize here, not at the caller.
	const handle = args.handle.toLowerCase();

	try {
		return await prisma.$transaction(async (tx) => {
			const invite = await tx.signupInvite.findUnique({
				where: { tokenHash },
			});

			if (
				!invite ||
				invite.usedAt !== null ||
				invite.expiresAt < new Date() ||
				invite.email !== args.normalizedEmail
			) {
				return { ok: false, error: "Invalid or expired invitation" };
			}

			// Email uniqueness pre-check inside the tx. Handle uniqueness is
			// enforced by the cross-entity `handles.handle @unique` constraint
			// (caught below via P2002).
			const existingUser = await tx.user.findFirst({
				where: { email: args.normalizedEmail },
			});
			if (existingUser) {
				return {
					ok: false,
					error: "User with this email already exists",
				};
			}

			await tx.signupInvite.update({
				where: { id: invite.id },
				data: { usedAt: new Date() },
			});

			const user = await tx.user.create({
				data: {
					email: args.normalizedEmail,
					handle,
					passwordHash: args.passwordHash,
					firstName: null,
					middleName: null,
					lastName: null,
					displayName: args.displayName ?? null,
					// New accounts default to open distribution; explicit since the column no longer
					// carries a DB default.
					contentVisibility: NEW_PROFILE_VISIBILITY.contentVisibility,
					handleRecord: { create: { handle } },
				},
				select: { id: true },
			});

			return { ok: true, userId: user.id, signupInviteId: invite.id };
		});
	} catch (error) {
		const message =
			error instanceof Error ? error.message : String(error);
		// Prisma unique-constraint violation (P2002) when the handle was
		// claimed concurrently between isHandleTaken pre-check and write.
		if (
			typeof error === "object" &&
			error !== null &&
			"code" in error &&
			(error as { code?: string }).code === "P2002"
		) {
			return { ok: false, error: "That handle is already taken", handleConflict: true };
		}
		console.error("consumeInviteAndCreateUser:", message, error);
		return { ok: false, error: "Failed to create account" };
	}
}
