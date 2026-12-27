"use client";

import { deletePostAction } from "@/lib/actions/post";
import { useAction } from "@/lib/hooks/useAction";
import { LocalDate } from "@/lib/components/ui/LocalDate";

/**
 * An update whose author deleted their account: "Deleted user" and no text, in its place in the
 * thread (§5.5). The event's hosts may remove it (`removePost` checks).
 */
export function DeletedUpdate({ id, createdAt, canModerate }: { id: string; createdAt: Date; canModerate: boolean }) {
	const { run: remove, pending, error } = useAction(deletePostAction);
	return (
		<div className="border-l-2 border-soft-grey pl-4 py-2">
			<div className="flex items-center gap-2">
				<span className="text-xs text-dusty-grey italic">Deleted user</span>
				<span className="text-xs text-dusty-grey"><LocalDate value={createdAt} mode="absolute" /></span>
				{canModerate && (
					<button
						type="button"
						disabled={pending}
						onClick={() => void remove({ id })}
						className="text-xs text-dusty-grey hover:text-novel-red transition-colors cursor-pointer"
					>
						Remove
					</button>
				)}
			</div>
			{error && <p className="text-xs text-novel-red mt-1">{error}</p>}
		</div>
	);
}
