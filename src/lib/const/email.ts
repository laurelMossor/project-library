// Resend's limits, shared by the app's batch sends and the send scripts.

/** Resend's batch API takes at most 100 emails per call. */
export const EMAIL_BATCH_LIMIT = 100;

/** Pause between batches when sending many: Resend rate-limits per second. */
export const EMAIL_BATCH_PAUSE_MS = 600;
