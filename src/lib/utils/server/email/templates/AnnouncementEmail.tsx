import { LetterEmail } from "./LetterEmail";

// A one-off note to all members, sent by scripts/send-announcement.ts. Same letter style as
// InviteEmail, with the title and body typed at send time.

// Resend swaps this placeholder for each recipient's own link when a broadcast is sent.
const UNSUBSCRIBE_PLACEHOLDER = "{{{RESEND_UNSUBSCRIBE_URL}}}";

interface AnnouncementEmailProps {
	title: string;
	paragraphs: string[];
}

export function AnnouncementEmail({ title, paragraphs }: AnnouncementEmailProps) {
	return (
		<LetterEmail
			preview={paragraphs[0]?.slice(0, 90) ?? title}
			title={title}
			paragraphs={paragraphs}
			signoff="Love, Laurel"
			unsubscribeUrl={UNSUBSCRIBE_PLACEHOLDER}
		/>
	);
}
