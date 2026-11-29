import { notFound } from "next/navigation";
import { canManageFromProfile, getViewerContext, isViewerProfile, resolveProfileAccess } from "@/lib/utils/server/visibility";
import { findEntityByHandle } from "@/lib/utils/server/handle";
import { getUserByHandle } from "@/lib/utils/server/user";
import { getPageByHandle } from "@/lib/utils/server/page";
import { CenteredLayout } from "@/lib/components/layout/CenteredLayout";
import { Breadcrumb } from "@/lib/components/layout/Breadcrumb";
import { ProfilePicture } from "@/lib/components/profile/ProfilePicture";
import { AboutPageClient } from "@/lib/components/profile/AboutPageClient";
import { PUBLIC_PROFILE } from "@/lib/const/routes";
import { getUserDisplayName } from "@/lib/types/user";
import { getPageDisplayName } from "@/lib/types/page";
import type { CardEntity } from "@/lib/types/card";

type Props = { params: Promise<{ handle: string }> };

export default async function HandleAboutPage({ params }: Props) {
	const { handle } = await params;

	const entity = await findEntityByHandle(handle);
	if (!entity) notFound();

	// Edit controls follow the profile you're on, matching the profile page itself.
	const viewer = await getViewerContext();

	let canEdit: boolean;
	let aboutContent: string | null;
	let displayName: string;
	let avatarEntity: CardEntity;
	let entityType: "user" | "page";
	let entityId: string;

	if (entity.user) {
		const user = await getUserByHandle(handle);
		if (!user) notFound();
		// About content is body content, not an identity stub — only FULL access may see it.
		if ((await resolveProfileAccess("USER", user, viewer)) !== "FULL") notFound();
		canEdit = isViewerProfile(viewer, { type: "USER", id: user.id });
		aboutContent = user.aboutContent;
		displayName = getUserDisplayName(user);
		entityType = "user";
		entityId = user.id;
		avatarEntity = {
			id: user.id,
			handle: user.handle,
			displayName: user.displayName,
			avatarImageId: user.avatarImageId,
			avatarImage: user.avatarImage,
		};
	} else if (entity.page) {
		const page = await getPageByHandle(handle);
		if (!page) notFound();
		if ((await resolveProfileAccess("PAGE", page, viewer)) !== "FULL") notFound();
		canEdit = await canManageFromProfile(viewer, page.id);
		aboutContent = page.aboutContent;
		displayName = getPageDisplayName(page);
		entityType = "page";
		entityId = page.id;
		avatarEntity = {
			id: page.id,
			name: page.name,
			handle: page.handle,
			avatarImageId: page.avatarImageId,
			avatarImage: page.avatarImage,
		};
	} else {
		notFound();
	}

	if (!canEdit && !aboutContent) notFound();

	return (
		<CenteredLayout maxWidth="3xl" breadcrumb={<Breadcrumb href={PUBLIC_PROFILE(handle)} label={`Back to ${displayName}`} />}>
			<div className="flex flex-col gap-8">
				<div className="flex items-center gap-3">
					<ProfilePicture entity={avatarEntity} size="sm" asLink={false} />
					<div>
						<p className="font-medium">{displayName}</p>
						<p className="text-sm text-dusty-grey">@{handle}</p>
					</div>
				</div>

				<div>
					{canEdit ? (
						<AboutPageClient
							entityType={entityType}
							entityId={entityId}
							handle={handle}
							aboutContent={aboutContent}
							canEdit
						/>
					) : (
						<div className="whitespace-pre-wrap leading-relaxed">{aboutContent}</div>
					)}
				</div>
			</div>
		</CenteredLayout>
	);
}
