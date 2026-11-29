// Extend NextAuth types. The acting profile is the acting_page cookie, not the session.
import "next-auth";
import "next-auth/jwt";

declare module "next-auth" {
	// `authorize()` returns this; tokenVersion is stamped into the JWT.
	interface User {
		tokenVersion?: number;
	}
	interface Session {
		user: {
			id: string;
			email: string;
			needsSetup?: boolean; // true until the user finishes /setup
		};
	}
}

declare module "next-auth/jwt" {
	interface JWT {
		sub: string; // user id
		tokenVersion?: number; // session epoch; mismatch vs DB → forced re-login
	}
}
