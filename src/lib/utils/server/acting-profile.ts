// The acting profile. One cookie, read with cookies() so the render that follows a
// switch sees the new profile. NextAuth's token is read from headers(), which stay
// stale for that render. No permission import and no `server-only`: auth.ts calls
// clearActingPage, and importing either would cycle.

import { cookies } from "next/headers";

const COOKIE = "acting_page";

function options() {
	return {
		httpOnly: true,
		sameSite: "lax" as const,
		secure: process.env.NODE_ENV === "production",
		path: "/",
	};
}

/** The page id this user is acting as, or null for their own profile. A value that isn't theirs is ignored. */
export async function readActingPageId(userId: string): Promise<string | null> {
	const raw = (await cookies()).get(COOKIE)?.value;
	if (!raw) return null;
	const sep = raw.indexOf(":");
	if (sep < 1) return null;
	const owner = raw.slice(0, sep);
	const pageId = raw.slice(sep + 1);
	if (owner !== userId || !pageId) return null;
	return pageId;
}

/** Remember the page, or forget it (null = own profile). No maxAge: it ends with the browser session. */
export async function writeActingPage(userId: string, pageId: string | null): Promise<void> {
	const jar = await cookies();
	if (!pageId) {
		jar.delete(COOKIE);
		return;
	}
	jar.set(COOKIE, `${userId}:${pageId}`, options());
}

/** Drop the cookie. Signing in and signing out both start you on your own profile. */
export async function clearActingPage(): Promise<void> {
	(await cookies()).delete(COOKIE);
}
