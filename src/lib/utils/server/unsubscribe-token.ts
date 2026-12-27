// ⚠️ SERVER-ONLY: stateless unsubscribe tokens.
//
// A signed (not stored) token identifying the email identity `{recipientUserId, contextPageId}`. Stored
// one-time tokens (auth-tokens.ts) can't be used here: email link-scanners PREFETCH links and would burn
// a one-time token before the human clicks. An HMAC token is idempotent — verifying it changes nothing —
// so a prefetch is harmless, and the mutation happens only on a deliberate confirm POST.
//
// Sign/verify live in signed-token.ts. Unsubscribe uses an empty purpose so existing tokens stay
// byte-identical.

import { signToken, verifyToken } from "./signed-token";

export type UnsubscribeTarget = { recipientUserId: string; contextPageId: string | null };

/** Build a `<payload>.<sig>` token for one identity's email master. */
export function signUnsubscribeToken(target: UnsubscribeTarget): string {
	return signToken("", { u: target.recipientUserId, p: target.contextPageId ?? null });
}

/** Verify + decode a token; returns the target, or null if malformed/tampered/unconfigured. */
export function verifyUnsubscribeToken(token: string): UnsubscribeTarget | null {
	const obj = verifyToken<{ u?: unknown; p?: unknown }>("", token);
	if (!obj || typeof obj.u !== "string") return null;
	return { recipientUserId: obj.u, contextPageId: typeof obj.p === "string" ? obj.p : null };
}
