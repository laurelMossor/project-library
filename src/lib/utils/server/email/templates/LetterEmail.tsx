import { Heading, Link, Text } from "@react-email/components";
import { Layout, brand } from "./Layout";

// Shared shape for "a note from a person" emails (signup invites, page invites, announcements).
// No button, link written into the sentence: big CTA buttons and marketing-style headings are
// what push mail into Gmail's Promotions tab, so invites pass no title. Action emails (verify,
// reset) stay on ActionEmail.
export interface LetterEmailProps {
	/** Inbox-preview snippet (passed through to Layout). */
	preview: string;
	/** Optional heading above the paragraphs. */
	title?: string;
	/** Body paragraphs, in order, above the link. */
	paragraphs: string[];
	/** Optional quoted note from the sender, shown after the paragraphs. */
	quote?: { attribution: string; text: string };
	/** Signup link, written out in full with its expiry sentence. Invites only. */
	invite?: { url: string; expiryNote: string };
	/** Optional closing line. */
	signoff?: string;
	/** Footer unsubscribe link (bulk mail). */
	unsubscribeUrl?: string;
}

export function LetterEmail({ preview, title, paragraphs, quote, invite, signoff, unsubscribeUrl }: LetterEmailProps) {
	return (
		<Layout preview={preview} unsubscribeUrl={unsubscribeUrl} plain>
			{title ? <Heading style={heading}>{title}</Heading> : null}
			{paragraphs.map((p, i) => (
				<Text key={i} style={text}>
					{p}
				</Text>
			))}
			{quote ? (
				<>
					<Text style={text}>{quote.attribution}</Text>
					<Text style={quoteStyle}>{quote.text}</Text>
				</>
			) : null}
			{invite ? (
				<>
					<Text style={text}>
						Sign up using this link, or paste it into your browser:{" "}
						<Link style={link} href={invite.url}>
							{invite.url}
						</Link>
					</Text>
					<Text style={muted}>{invite.expiryNote}</Text>
				</>
			) : null}
			{signoff ? <Text style={text}>{signoff}</Text> : null}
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

const heading: React.CSSProperties = {
	color: brand.richBrown,
	fontSize: "20px",
	fontWeight: 700,
	margin: "0 0 16px",
};

const quoteStyle: React.CSSProperties = {
	...text,
	borderLeft: `3px solid ${brand.ashGreen}`,
	paddingLeft: "12px",
	whiteSpace: "pre-wrap",
};

const link: React.CSSProperties = {
	color: brand.mossGreen,
	wordBreak: "break-all",
};

const muted: React.CSSProperties = {
	color: brand.mistyForest,
	fontSize: "13px",
	lineHeight: "19px",
	margin: "0 0 16px",
};
