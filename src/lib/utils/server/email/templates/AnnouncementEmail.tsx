import { Heading, Link, Text } from "@react-email/components";
import { Layout, brand, headingStyle } from "./Layout";

// A one-off note to all members, sent by scripts/send-announcement.ts with the title and body
// typed at send time. Not an email category, so it carries no unsubscribe link.

interface AnnouncementEmailProps {
	title: string;
	paragraphs: string[];
	/** Absolute link to the site. */
	siteUrl: string;
}

export function AnnouncementEmail({ title, paragraphs, siteUrl }: AnnouncementEmailProps) {
	return (
		<Layout preview={paragraphs[0]?.slice(0, 90) ?? title}>
			<Heading style={headingStyle}>{title}</Heading>
			{paragraphs.map((p, i) => (
				<Text key={i} style={text}>
					{p}
				</Text>
			))}
			{/* A plain link, not a button: big call-to-action buttons push mail into Gmail's Promotions tab. */}
			<Text style={text}>
				<Link style={link} href={siteUrl}>
					Visit the Project Library
				</Link>
			</Text>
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

const link: React.CSSProperties = {
	color: brand.mossGreen,
	textDecoration: "underline",
};

const signoff: React.CSSProperties = {
	...text,
	margin: "24px 0 0",
};
