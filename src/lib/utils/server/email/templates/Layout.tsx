import {
	Body,
	Container,
	Head,
	Hr,
	Html,
	Link,
	Preview,
	Section,
	Text,
} from "@react-email/components";
import type { ReactNode } from "react";

// Brand palette (mirrors src/app/globals.css — email HTML needs inline hex,
// Tailwind classes don't survive email clients).
export const brand = {
	richBrown: "#291F1E",
	mossGreen: "#475841",
	melonGreen: "#C4D6B0",
	ashGreen: "#CBD2C2",
	mistyForest: "#626D5E",
	greyWhite: "#E6E8E6",
	white: "#FFFFFF",
} as const;

// Card title and call-to-action, shared by the templates that use the branded shell.
export const headingStyle: React.CSSProperties = {
	color: brand.richBrown,
	fontSize: "20px",
	fontWeight: 700,
	margin: "0 0 12px",
};

export const buttonStyle: React.CSSProperties = {
	backgroundColor: brand.mossGreen,
	color: brand.white,
	fontSize: "15px",
	fontWeight: 600,
	borderRadius: "8px",
	padding: "12px 22px",
	textDecoration: "none",
	display: "inline-block",
};

interface LayoutProps {
	/** Short inbox-preview snippet shown before the email is opened. */
	preview: string;
	/** When set, the footer shows a "Manage email preferences" link (notification emails). */
	managePrefsUrl?: string;
	/** When set, the footer shows an "Unsubscribe" link (announcement emails). */
	unsubscribeUrl?: string;
	/**
	 * Letter style: no grey canvas, wordmark header, or card — just text on white, so the
	 * email reads like a note from a person (keeps invites out of Gmail's Promotions tab).
	 */
	plain?: boolean;
	children: ReactNode;
}

/** Shared shell for all transactional emails — wordmark header + footer. */
export function Layout({ preview, managePrefsUrl, unsubscribeUrl, plain = false, children }: LayoutProps) {
	return (
		<Html>
			<Head />
			<Preview>{preview}</Preview>
			<Body style={plain ? plainBody : body}>
				<Container style={container}>
					{plain ? (
						<Section>{children}</Section>
					) : (
						<>
							<Section style={header}>
								<Text style={wordmark}>The Project Library</Text>
							</Section>
							<Section style={card}>{children}</Section>
						</>
					)}
					<Hr style={hr} />
					<Text style={footer}>
						The Project Library ~ creativity, mutuality, and lifelong learning ~
					</Text>
					{managePrefsUrl ? (
						<Text style={footer}>
							<Link href={managePrefsUrl} style={footerLink}>
								Manage email preferences
							</Link>
						</Text>
					) : null}
					{unsubscribeUrl ? (
						<Text style={footer}>
							<Link href={unsubscribeUrl} style={footerLink}>
								Unsubscribe
							</Link>
						</Text>
					) : null}
				</Container>
			</Body>
		</Html>
	);
}

const body: React.CSSProperties = {
	backgroundColor: brand.greyWhite,
	fontFamily:
		"-apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, Helvetica, Arial, sans-serif",
	margin: 0,
	padding: "32px 0",
};

const plainBody: React.CSSProperties = {
	...body,
	backgroundColor: brand.white,
	padding: "16px 0",
};

const container: React.CSSProperties = {
	maxWidth: "480px",
	margin: "0 auto",
	padding: "0 16px",
};

const header: React.CSSProperties = {
	padding: "8px 0 16px",
};

const wordmark: React.CSSProperties = {
	color: brand.mossGreen,
	fontSize: "18px",
	fontWeight: 700,
	letterSpacing: "0.02em",
	margin: 0,
};

const card: React.CSSProperties = {
	backgroundColor: brand.white,
	borderRadius: "10px",
	border: `1px solid ${brand.ashGreen}`,
	padding: "28px 28px 32px",
};

const hr: React.CSSProperties = {
	borderColor: brand.ashGreen,
	margin: "24px 0 12px",
};

const footer: React.CSSProperties = {
	color: brand.mistyForest,
	fontSize: "12px",
	lineHeight: "18px",
	margin: "0 0 4px",
};

const footerLink: React.CSSProperties = {
	color: brand.mossGreen,
	textDecoration: "underline",
};
