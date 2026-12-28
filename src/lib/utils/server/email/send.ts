// ⚠️ SERVER-ONLY
//
// The single choke point for all outbound email. Every feature that sends mail
// goes through sendEmail() — no one calls the Resend client directly. This is
// the swappable seam: change the provider here and nothing upstream changes.

import { render } from "@react-email/components";
import type { ReactElement } from "react";
import { getFromAddress, getResendClient } from "./client";
import { logAction } from "@/lib/utils/server/log";
import { chunk } from "@/lib/utils/chunk";
import { EMAIL_BATCH_LIMIT } from "@/lib/const/email";

export interface SendEmailArgs {
	to: string;
	subject: string;
	react: ReactElement;
}

export type SendEmailResult = { ok: true } | { ok: false; error: string };

/**
 * Send a transactional email.
 *
 * Dev/test fallback: when RESEND_API_KEY is unset, the email is rendered to
 * plain text and logged to the console instead of sent — mirroring the
 * Supabase-optional-in-dev upload pattern, so local runs and the test suite
 * need no credentials. The rendered text includes any action link, so you can
 * complete verify/reset flows locally straight from the terminal.
 */
export async function sendEmail({ to, subject, react }: SendEmailArgs): Promise<SendEmailResult> {
	const resend = getResendClient();
	// Always ship a plain-text part next to the HTML. Resend renders only HTML from `react`,
	// and a text alternative reads as ordinary mail to inbox classifiers (Gmail tabs).
	const text = await render(react, { plainText: true });

	if (!resend) {
		logDevEmail(to, subject, text);
		return { ok: true };
	}

	try {
		const { error } = await resend.emails.send({
			from: getFromAddress(),
			to,
			subject,
			react,
			text,
		});

		if (error) {
			// Provider rejected the send (bad address, domain not verified, etc.)
			console.error("sendEmail: Resend returned an error", error);
			recordSendFailure({ to, subject }, error.message);
			return { ok: false, error: error.message };
		}

		return { ok: true };
	} catch (err) {
		// Network/transport failure or unexpected throw.
		console.error("sendEmail: unexpected failure", err);
		return { ok: false, error: recordSendFailure({ to, subject }, err) };
	}
}

/**
 * Send several distinct emails through Resend's batch API, so a burst — e.g. a page admin's
 * email invites — stays under the per-second rate limit. Sent in chunks of 100; each chunk is
 * all-or-nothing at the provider. A failed chunk doesn't stop the rest; the result carries the
 * first error.
 */
export async function sendEmailBatch(emails: SendEmailArgs[]): Promise<SendEmailResult> {
	if (emails.length === 0) return { ok: true };
	const resend = getResendClient();
	const rendered = await Promise.all(
		emails.map(async (e) => ({ ...e, text: await render(e.react, { plainText: true }) })),
	);

	if (!resend) {
		for (const e of rendered) logDevEmail(e.to, e.subject, e.text);
		return { ok: true };
	}

	const from = getFromAddress();
	let firstError: string | null = null;
	for (const batch of chunk(rendered, EMAIL_BATCH_LIMIT)) {
		try {
			const { error } = await resend.batch.send(
				batch.map(({ to, subject, react, text }) => ({ from, to, subject, react, text })),
			);
			if (error) {
				console.error("sendEmailBatch: Resend returned an error", error);
				// Log every failed chunk; `??=` alone would skip the log once one is set.
				const message = recordSendFailure({ count: batch.length }, error.message);
				firstError ??= message;
			}
		} catch (err) {
			console.error("sendEmailBatch: unexpected failure", err);
			const message = recordSendFailure({ count: batch.length }, err);
			firstError ??= message;
		}
	}
	return firstError ? { ok: false, error: firstError } : { ok: true };
}

/** Log a failed send (one email's to/subject, or a batch's count) and return its message. */
function recordSendFailure(meta: Record<string, unknown>, err: unknown): string {
	const message = typeof err === "string" ? err : err instanceof Error ? err.message : String(err);
	// TODO: route to richer alerting (e.g. Sentry) once observability lands.
	logAction("email.send_failed", undefined, { ...meta, error: message });
	return message;
}

function logDevEmail(to: string, subject: string, text: string) {
	console.log(
		`\n📧 [email:dev] No RESEND_API_KEY — not sending. Would send:\n` +
			`   To:      ${to}\n` +
			`   Subject: ${subject}\n` +
			`   ----\n${text}\n   ----\n`
	);
}
