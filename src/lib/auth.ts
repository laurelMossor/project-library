import NextAuth, { CredentialsSignin } from "next-auth";
import Credentials from "next-auth/providers/credentials";
import bcrypt from "bcryptjs";
import { prisma } from "./utils/server/prisma";
import { LOGIN } from "./const/routes";
import { logAction } from "./utils/server/log";
import { normalizeEmail } from "./validations";
import { resolveSession } from "./utils/server/resolve-session";
import { clearActingPage } from "./utils/server/acting-profile";

/**
 * Thrown when credentials are valid but the account's email isn't verified.
 * The `code` surfaces to the client (signIn result) so the login page can show
 * a targeted "verify your email" message + resend affordance. Login is blocked.
 */
export class EmailNotVerifiedError extends CredentialsSignin {
	code = "email_not_verified";
}

// The acting profile is the `acting_page` cookie, not this token. A throw while clearing it
// must not block login: NextAuth awaits signIn inside the login try, and a throw there is a
// failed login.
async function clearActingPageSafely() {
	try {
		await clearActingPage();
	} catch (error) {
		console.error("[auth] clearActingPage failed:", error);
	}
}

export const { handlers, signIn, signOut, auth } = NextAuth({
	secret: process.env.AUTH_SECRET || process.env.NEXTAUTH_SECRET,
	providers: [
		Credentials({
			// Fields shown on the default sign-in page (we use custom pages instead)
			credentials: {
				email: { label: "Email", type: "email" },
				password: { label: "Password", type: "password" },
			},
			// Validate credentials against the database
			async authorize(credentials) {
				try {
					const email = credentials?.email as string;
					const password = credentials?.password as string;

					if (!email || !password) return null;

					// Normalize email to lowercase for case-insensitive login
					const normalizedEmail = normalizeEmail(email);

					const user = await prisma.user.findUnique({ where: { email: normalizedEmail } });
					if (!user) return null;

					const passwordMatch = await bcrypt.compare(password, user.passwordHash);
					if (!passwordMatch) return null;

					// Block login until the email is verified. Existing users were
					// grandfathered to verified in the adding migration.
					if (!user.emailVerified) {
						throw new EmailNotVerifiedError();
					}

					logAction("user.login", user.id);

					// Return user object (excluding password) for session
					// Note: name field removed in v2, use firstName/lastName if needed
					return {
						id: user.id,
						email: user.email,
						// Stamped into the JWT so the session callback can detect a stale
						// epoch (bumped on password reset) and force re-login.
						tokenVersion: user.tokenVersion,
						// name field removed - use firstName/lastName from user profile if needed
					};
				} catch (error) {
					// Let Auth.js handle credential-signin errors (e.g. unverified
					// email) so their `code` reaches the client; only swallow
					// unexpected failures into a generic null (failed login).
					if (error instanceof CredentialsSignin) throw error;
					console.error("Authorization error:", error);
					return null;
				}
			},
		}),
	],
	pages: {
		signIn: LOGIN,
	},
	events: {
		signIn: clearActingPageSafely,
		signOut: clearActingPageSafely,
	},
	callbacks: {
		// Include user.id in the session. Extracted to resolveSession so the stale-epoch /
		// no-user behavior is unit-testable. The acting profile is not part of this token.
		session: ({ session, token }) => resolveSession(session, token),
		async jwt({ token, user }) {
			if (user) {
				token.sub = user.id as string;
				token.tokenVersion = user.tokenVersion ?? 0;
			}
			// Old tokens still carry this. Drop it so a tab from before the cookie can't act as a page.
			delete (token as { activePageId?: string }).activePageId;
			return token;
		},
	},
});
