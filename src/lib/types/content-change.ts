// What a post or event save may send. The text half and the placement half are checked
// separately (`validatePostUpdateData`/`validateEventUpdateData` and `validateContentChange`).
import type { ContentVisibility } from "@prisma/client";

/** A post's text. An event's text adds its time and place (`EventText`, server-side, with parsed dates). */
export type PostText = {
	title?: string | null;
	content?: string;
	tags?: string[];
	topics?: string[];
};

/** Where it's posted, its status, pin and visibility: what a save may send besides text. Types are checked by `validateContentChange`. */
export type ContentChange = {
	pageId?: string | null;
	asPageId?: string | null;
	showOnAuthorProfile?: boolean;
	status?: "DRAFT" | "PUBLISHED";
	/** The server sets the time. True pins; false unpins. */
	pinned?: boolean;
	/** A draft's visibility, as the form shows it. */
	contentVisibility?: ContentVisibility;
};
