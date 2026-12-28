import { auth } from "@/lib/auth";
import { notFound } from "next/navigation";
import { getImagesForTarget } from "@/lib/utils/server/image-attachment";
import { getPostComments } from "@/lib/utils/server/comment";
import { PostPageClient } from "@/lib/components/post/PostPageClient";
import { getPostVisibleTo, getUpdates } from "@/lib/utils/server/post";
import { getViewerContext, postedOnProfileFor, voicesThatCanView } from "@/lib/utils/server/visibility";
import { canEditContent, canModerateContent, contentAuthority } from "@/lib/utils/server/permission";
import { isTopLevelDraft } from "@/lib/const/content-visibility";

type Props = {
	params: Promise<{ id: string }>;
};

export default async function PostDetailPage({ params }: Props) {
	const { id } = await params;
	const [session, viewer] = await Promise.all([auth(), getViewerContext()]);

	const found = await getPostVisibleTo(id, viewer);
	// A tombstoned update has no page of its own: it shows only in its event's updates.
	if (!found || found.userId === null) notFound();
	const post = { ...found, userId: found.userId };

	// Once it's visible, the edit controls come from the person's roles.
	const isLoggedIn = !!session?.user?.id;
	// Carries eventId, so an event's hosts get Delete on its updates.
	const authority = contentAuthority(post);
	const [canEdit, canModerate] = session?.user?.id
		? await Promise.all([
			canEditContent(session.user.id, authority),
			canModerateContent(session.user.id, authority),
		])
		: [false, false];

	// Published posts carry a comment thread; drafts can't be commented on yet.
	const isPublished = post.status === "PUBLISHED";
	const topLevelDraft = canEdit && isTopLevelDraft(post);
	const [images, comments, commentVoices, postedOn, updates] = await Promise.all([
		getImagesForTarget("POST", id),
		isPublished ? getPostComments(id) : Promise.resolve([]),
		isPublished && session?.user?.id ? voicesThatCanView(session.user.id, { type: "POST", id }) : Promise.resolve([]),
		topLevelDraft ? postedOnProfileFor(post, viewer) : Promise.resolve(null),
		isPublished && post.parentPostId === null
			? getUpdates({ type: "POST", id }, viewer).then((u) => u ?? [])
			: Promise.resolve([]),
	]);

	return (
		<PostPageClient
			post={post}
			images={images}
			comments={comments}
			canEdit={canEdit}
			canModerate={canModerate}
			isLoggedIn={isLoggedIn}
			commentVoices={commentVoices}
			postedOn={postedOn}
			updates={updates}
		/>
	);
}
