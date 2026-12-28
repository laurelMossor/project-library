import { NextResponse } from "next/server";
import { getSessionContext } from "@/lib/utils/server/session";
import { unauthorized, badRequest, serverError } from "@/lib/utils/errors";
import { fileToImageBytes } from "@/lib/utils/server/storage";
import { storeImage } from "@/lib/utils/server/image-attachment";
import { isUploadFolder, validateImageFile } from "@/lib/utils/image";

/**
 * POST /api/upload
 * Upload an image file to Supabase and create an Image record
 * Protected endpoint
 *
 * Body: FormData with "file" field
 * Query param: folder, one of UPLOAD_FOLDERS
 * Returns: { id, url, path }
 */
export async function POST(request: Request) {
	try {
		const ctx = await getSessionContext();
		if (!ctx) {
			return unauthorized();
		}

		const formData = await request.formData();
		const file = formData.get("file");

		if (!file || !(file instanceof File)) {
			return badRequest("No file provided");
		}

		// The same type and size rule the browser checks before it sends.
		const check = validateImageFile(file);
		if (!check.valid) return badRequest(check.error ?? "Invalid image");

		// The client names the folder, so only the app's own folders are accepted (no "../").
		const folder = new URL(request.url).searchParams.get("folder");
		if (!isUploadFolder(folder)) return badRequest("Unknown upload folder");

		const stored = await storeImage(await fileToImageBytes(file), { folder, uploadedByUserId: ctx.userId });
		if ("error" in stored) return serverError(stored.error || "Upload failed");
		const { image } = stored;

		return NextResponse.json(
			{
				id: image.id,
				url: image.url,
				path: image.path,
			},
			{ status: 201 }
		);
	} catch (error) {
		console.error("POST /api/upload error:", error);
		return serverError();
	}
}
