import { prisma } from "@/lib/utils/server/prisma";
import { auth } from "@/lib/auth";
import { notFound } from "next/navigation";
import { postWithUserFields } from "@/lib/utils/server/fields";
import { getImagesForTarget } from "@/lib/utils/server/image-attachment";
import { getPostComments } from "@/lib/utils/server/comment";
import { PostPageClient } from "@/lib/components/post/PostPageClient";
import { getViewerContext, isPostViewable, voicesThatCanView } from "@/lib/utils/server/visibility";
import { canEditContent, canModerateContent } from "@/lib/utils/server/permission";

type Props = {
	params: Promise<{ id: string }>;
};

export default async function PostDetailPage({ params }: Props) {
	const { id } = await params;
	const [session, viewer] = await Promise.all([auth(), getViewerContext()]);

	const post = await prisma.post.findUnique({
		where: { id },
		select: postWithUserFields,
	});

	if (!post) {
		notFound();
	}

	// The one detail gate, as the profile the viewer is on: a DRAFT only to a profile that may edit
	// it, then the content's own visibility. Not viewable → 404.
	if (!(await isPostViewable(post, viewer))) {
		notFound();
	}

	// Once it's visible, the edit controls come from the person's roles.
	const isLoggedIn = !!session?.user?.id;
	const authority = { userId: post.userId, asPageId: post.asPageId, pageId: post.pageId };
	const [canEdit, canModerate] = session?.user?.id
		? await Promise.all([
			canEditContent(session.user.id, authority),
			canModerateContent(session.user.id, authority),
		])
		: [false, false];

	// Published posts carry a comment thread; drafts can't be commented on yet.
	const isPublished = post.status === "PUBLISHED";
	const [images, comments, commentVoices] = await Promise.all([
		getImagesForTarget("POST", id),
		isPublished ? getPostComments(id) : Promise.resolve([]),
		isPublished && session?.user?.id ? voicesThatCanView(session.user.id, { type: "POST", id }) : Promise.resolve([]),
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
		/>
	);
}
