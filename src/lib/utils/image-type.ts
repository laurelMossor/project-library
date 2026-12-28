// Client-safe: work out an image's MIME type.
//
// Servers don't always say. Telegram serves photo downloads as application/octet-stream,
// and anything stored with that type is refused by the model ("Unsupported MIME type").
// So a header is trusted only when it actually names an image; otherwise the file
// extension decides.

const BY_EXTENSION: Record<string, string> = {
	jpg: "image/jpeg",
	jpeg: "image/jpeg",
	png: "image/png",
	webp: "image/webp",
	gif: "image/gif",
	heic: "image/heic",
	heif: "image/heif",
};

/** The extension of a file name, path, or URL path ("photos/file_1.JPG" → "jpg"). Null if none. */
export function extensionOf(name: string | null | undefined): string | null {
	const match = name?.match(/\.([a-z0-9]+)$/i);
	return match ? match[1].toLowerCase() : null;
}

/** MIME type for an image extension (with or without the dot), or null if it isn't a known image type. */
export function imageTypeFromExtension(ext: string | null | undefined): string | null {
	if (!ext) return null;
	return BY_EXTENSION[ext.replace(/^\./, "").toLowerCase()] ?? null;
}

/**
 * The image type to store or send: the header when it names an image (parameters like
 * "; charset" dropped), otherwise the type its extension implies, otherwise null.
 */
export function resolveImageType(header: string | null | undefined, ext: string | null | undefined): string | null {
	const type = header?.split(";")[0].trim().toLowerCase();
	if (type?.startsWith("image/")) return type;
	return imageTypeFromExtension(ext);
}

/**
 * A file name's stored extension and MIME type: its own extension (no extension → "jpg") and the
 * type that implies (unknown → image/jpeg). For files we name; a fetched image's header wins
 * through `resolveImageType` instead.
 */
export function fileImageType(name: string): { extension: string; contentType: string } {
	const extension = extensionOf(name) || "jpg";
	return { extension, contentType: imageTypeFromExtension(extension) ?? "image/jpeg" };
}

/** The extension to store an image type under: its subtype, with jpeg as "jpg" ("image/png" → "png"). */
export function extensionForImageType(type: string): string {
	const subtype = type.split("/")[1]?.split(";")[0].trim().toLowerCase() || "jpg";
	return subtype === "jpeg" ? "jpg" : subtype;
}
