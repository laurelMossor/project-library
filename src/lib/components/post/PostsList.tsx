import Link from "next/link";
import { PostItem } from "@/lib/types/post";
import { LocalDate } from "@/lib/components/ui/LocalDate";
import { resolveCardIdentity } from "@/lib/types/card";
import { ProfilePicture } from "@/lib/components/profile/ProfilePicture";
import { contentIdentity } from "@/lib/utils/content-identity";
import { POST_DETAIL, PUBLIC_PROFILE } from "@/lib/const/routes";
import { DeletedUpdate } from "./DeletedUpdate";

type PostsListProps = {
	/** Updates, newest first, already gated by the server page (`getUpdates`). */
	posts: PostItem[];
	/** The viewer may remove updates here (an event's hosts): shown on a deleted user's update. */
	canModerate?: boolean;
};

/** The updates on an event or post. Each update's date opens its own page. */
export function PostsList({ posts, canModerate = false }: PostsListProps) {
	if (posts.length === 0) return null;

	return (
		<div className="mt-6">
			<h3 className="text-lg font-semibold mb-4">Updates</h3>
			<div className="space-y-4">
				{posts.map((post) => {
					if (post.deletedAs) {
						return <DeletedUpdate key={post.id} id={post.id} createdAt={post.createdAt} canModerate={canModerate} />;
					}
					// Resolve the posting identity — a page takes precedence over the author.
					const identityItem = post.user ? contentIdentity({ user: post.user, page: post.page ?? null, asPageId: post.asPageId ?? null }) : null;
					const identity = identityItem ? resolveCardIdentity(identityItem.voice) : null;
					const placedIn = identityItem?.placedIn ?? null;
					const date = (
						<Link href={POST_DETAIL(post.id)} className="text-xs text-dusty-grey hover:underline">
							<LocalDate value={post.createdAt} mode="absolute" />
						</Link>
					);

					return (
						<div key={post.id} className="border-l-2 border-soft-grey pl-4 py-2">
							{/* Attribution */}
							{identity && identityItem && (
								<div className="flex items-center gap-2 mb-2">
									<ProfilePicture entity={identityItem.voice} size="sm" />
									<div className="flex items-center gap-1">
										<Link
											href={identity.href}
											className="text-xs text-rich-brown hover:underline font-medium"
										>
											{identity.name}
										</Link>
										{placedIn && (
											<Link href={PUBLIC_PROFILE(placedIn.handle)} className="text-xs text-dusty-grey hover:underline">
												{" › "}{placedIn.name}
											</Link>
										)}
									</div>
									{date}
								</div>
							)}
							{post.title && (
								<h4 className="font-medium text-rich-brown mb-1">{post.title}</h4>
							)}
							<p className="text-sm text-warm-grey whitespace-pre-wrap break-words">{post.content}</p>
							{!identity && <div className="mt-1">{date}</div>}
						</div>
					);
				})}
			</div>
		</div>
	);
}
