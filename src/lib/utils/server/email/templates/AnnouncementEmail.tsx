import { Button, Heading, Text } from "@react-email/components";
import { Layout, brand, buttonStyle, headingStyle } from "./Layout";

// A one-off note to all members, sent by scripts/send-announcement.ts with the title and body
// typed at send time.

// Resend swaps this placeholder for each recipient's own link when a broadcast is sent.
const UNSUBSCRIBE_PLACEHOLDER = "{{{RESEND_UNSUBSCRIBE_URL}}}";

interface AnnouncementEmailProps {
	title: string;
	paragraphs: string[];
	/** Absolute link to the site, for the button. */
	siteUrl: string;
}

export function AnnouncementEmail({ title, paragraphs, siteUrl }: AnnouncementEmailProps) {
	return (
		<Layout preview={paragraphs[0]?.slice(0, 90) ?? title} unsubscribeUrl={UNSUBSCRIBE_PLACEHOLDER}>
			<Heading style={headingStyle}>{title}</Heading>
			{paragraphs.map((p, i) => (
				<Text key={i} style={text}>
					{p}
				</Text>
			))}
			<Button style={buttonStyle} href={siteUrl}>
				Visit The Project Library
			</Button>
			<Text style={signoff}>Love, Laurel</Text>
		</Layout>
	);
}

const text: React.CSSProperties = {
	color: brand.richBrown,
	fontSize: "15px",
	lineHeight: "22px",
	margin: "0 0 16px",
	// Keeps single line breaks typed inside a paragraph.
	whiteSpace: "pre-line",
};

const signoff: React.CSSProperties = {
	...text,
	margin: "24px 0 0",
};
