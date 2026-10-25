"use client";

import { useState, useEffect } from "react";
import { setFollow, type FollowState } from "@/lib/actions/follow";
import { useAction } from "./useAction";

/**
 * The follow/request toggle. The label arrives from the server (`initial`); a click runs `setFollow`
 * and shows what it returned. Switching profile refreshes the page, which delivers a new `initial`.
 */
export function useFollowState(
	entityId: string,
	entityType: "user" | "page",
	enabled = true,
	initial?: FollowState,
) {
	const [state, setState] = useState<FollowState>(initial ?? "none");
	const { run, pending } = useAction(setFollow);

	useEffect(() => {
		if (initial !== undefined) setState(initial);
	}, [initial]);

	const toggle = async () => {
		if (!enabled || pending) return;
		const result = await run({ target: { type: entityType, id: entityId }, follow: state === "none" });
		if (result.ok) setState(result.data);
	};

	return { state, loading: false, toggling: pending, toggle };
}
