import { LetterEmail } from "./LetterEmail";

export interface EventInviteEmailProps {
	inviterName: string;
	eventTitle: string;
	/** Absolute event page URL. The link is the invitation. */
	url: string;
}

export function eventInviteSubject(inviterName: string, eventTitle: string): string {
	return `${inviterName} invited you to ${eventTitle} on The Project Library`;
}

export function EventInviteEmail({ inviterName, eventTitle, url }: EventInviteEmailProps) {
	const title = eventTitle.trim() || "an event";
	return (
		<LetterEmail
			preview={`${inviterName} invited you to ${title}`}
			paragraphs={[
				`Hi! ${inviterName} invited you to ${title} on The Project Library.`,
				"You don't need an account to look it over and RSVP.",
			]}
			url={url}
			linkLead="Open the event with this link, or paste it into your browser:"
			expiryNote="This link opens the event."
		/>
	);
}
