"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { setFollow, type FollowState } from "@/lib/actions/follow";
import { useActiveProfile } from "@/lib/contexts/ActiveProfileContext";
import { useAction } from "./useAction";

/**
 * The follow/request toggle. The label is the server's `initial` for this profile, unless this
 * profile just clicked, in which case it's that result until the next server value arrives.
 * An unknown label (no `initial`, or a switch still in flight) shows "…" and cannot be clicked.
 */
export function useFollowState(
	entityId: string,
	entityType: "user" | "page",
	enabled = true,
	initial?: FollowState,
) {
	const router = useRouter();
	const { activePageId, loading: switching } = useActiveProfile();
	const { run, pending } = useAction(setFollow);
	const key = `${entityType}:${entityId}:${activePageId ?? ""}:${initial ?? ""}`;
	const [clicked, setClicked] = useState<{ key: string; state: FollowState } | null>(null);
	const state = clicked?.key === key ? clicked.state : initial;
	const unknown = switching || state === undefined;

	const toggle = async () => {
		if (!enabled || pending || unknown || state === undefined) return;
		const result = await run({ target: { type: entityType, id: entityId }, follow: state === "none", as: activePageId });
		if (result.ok) setClicked({ key, state: result.data });
		else if (result.error === "conflict") router.refresh();
	};

	return { state: state ?? "none", loading: unknown, toggling: pending, toggle };
}
