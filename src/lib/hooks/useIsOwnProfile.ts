"use client";

import { useActiveProfile } from "@/lib/contexts/ActiveProfileContext";
import { isCardPage } from "@/lib/types/card";

/**
 * Is the profile on screen the one the viewer is on? Acting as a page while looking at your
 * personal profile is not "own" — that page may follow you.
 */
export function useIsOwnProfile(entityId: string, entityType: "user" | "page"): boolean {
	const { activeEntity } = useActiveProfile();
	if (!activeEntity) return false;
	if (isCardPage(activeEntity)) return entityType === "page" && activeEntity.id === entityId;
	return entityType === "user" && activeEntity.id === entityId;
}
