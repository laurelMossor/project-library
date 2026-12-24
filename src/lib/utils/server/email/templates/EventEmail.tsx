import { Heading, Link, Text } from "@react-email/components";
import { Layout, brand } from "./Layout";

// One template for every event email sent to an address: confirmation, spot opened,
// update, change, cancellation, reminder. Members hear about the same moments as
// in-app notifications; this is the account-less path.

export type EventEmailKind =
	| "confirmation"
	| "spot_opened"
	| "update"
	| "changed"
	| "cancelled"
	| "reminder";

export type EventEmailStatus = "GOING" | "MAYBE" | "CANT_MAKE_IT" | "WAITLIST";

export interface EventEmailProps {
	kind: EventEmailKind;
	eventTitle: string;
	when: string;
	location?: string | null;
	/** The event page. For a guest, the signed link that recognizes them there. */
	eventUrl: string;
	/** Who it's for ("Hi {name},"). Set on confirmation and spot-opened emails. */
	name?: string | null;
	/** Google calendar URL. The calendar line shows only when both calendar URLs are set. */
	googleUrl?: string | null;
	/** .ics download URL (signed calendar token). */
	icsUrl?: string | null;
	/** Extra body (an update's text, or what changed). */
	body?: string | null;
	status?: EventEmailStatus;
	waitlistPosition?: number;
	/** Anonymous manage link. Members get a "change it on the event page" line instead. */
	manageUrl?: string | null;
	isMember?: boolean;
}

function headingFor(props: EventEmailProps): string {
	const title = props.eventTitle || "the event";
	switch (props.kind) {
		case "confirmation":
			if (props.status === "MAYBE") return `You're a maybe for ${title}`;
			if (props.status === "CANT_MAKE_IT") return `You're not going to ${title}`;
			if (props.status === "WAITLIST") {
				return props.waitlistPosition
					? `You're #${props.waitlistPosition} on the waitlist for ${title}`
					: `You're on the waitlist for ${title}`;
			}
			return `You're going to ${title}`;
		case "spot_opened":
			return `A spot opened — you're going to ${title}`;
		case "update":
			return `Update on ${title}`;
		case "changed":
			return `${title} changed its time or place`;
		case "cancelled":
			return `${title} was cancelled`;
		case "reminder":
			return `Reminder: ${title} is coming up`;
	}
}

export function eventEmailSubject(props: EventEmailProps): string {
	return headingFor(props);
}

export function EventEmail(props: EventEmailProps) {
	const heading = headingFor(props);
	const title = props.eventTitle || "the event";
	const name = props.name?.trim();

	return (
		<Layout preview={heading}>
			<Heading style={headingStyle}>{heading}</Heading>
			{name ? <Text style={text}>Hi {name},</Text> : null}
			{props.body ? <Text style={text}>{props.body}</Text> : null}
			<Text style={text}>
				{title}
				<br />
				{props.when}
				{props.location ? (
					<>
						<br />
						{props.location}
					</>
				) : null}
			</Text>
			<Text style={text}>
				<Link style={link} href={props.eventUrl}>
					View the event
				</Link>
			</Text>
			{props.googleUrl && props.icsUrl ? (
				<Text style={muted}>
					Add to calendar:{" "}
					<Link style={link} href={props.googleUrl!}>
						Google
					</Link>
					{" · "}
					<Link style={link} href={props.icsUrl!}>
						Apple / Outlook
					</Link>
				</Text>
			) : null}
			{props.manageUrl ? (
				<Text style={muted}>
					<Link style={link} href={props.manageUrl}>
						Change your RSVP
					</Link>
				</Text>
			) : props.isMember ? (
				<Text style={muted}>Change it on the event page.</Text>
			) : null}
		</Layout>
	);
}

const headingStyle: React.CSSProperties = {
	color: brand.richBrown,
	fontSize: "20px",
	fontWeight: 700,
	margin: "0 0 12px",
};

const text: React.CSSProperties = {
	color: brand.richBrown,
	fontSize: "15px",
	lineHeight: "22px",
	margin: "0 0 16px",
};

const muted: React.CSSProperties = {
	color: brand.mistyForest,
	fontSize: "13px",
	lineHeight: "19px",
	margin: "16px 0 0",
};

const link: React.CSSProperties = {
	color: brand.mossGreen,
	fontSize: "13px",
	wordBreak: "break-all",
};
