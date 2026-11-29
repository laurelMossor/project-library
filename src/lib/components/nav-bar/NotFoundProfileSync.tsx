"use client";

import { useEffect, useRef } from "react";
import { usePathname, useRouter } from "next/navigation";
import { EXPLORE_PAGE } from "@/lib/const/routes";
import { useActiveProfile } from "@/lib/contexts/ActiveProfileContext";
import { markProfileSync, takeProfileSync } from "@/lib/utils/profile-sync";

/**
 * Not found stays on screen until the URL changes, so a switch that only refreshes the layout
 * cannot clear it. And a sync that lands here — an action, or that reload — means the browsing
 * profile cannot see this page, so go to Explore instead of leaving the dead end on screen.
 */
export function NotFoundProfileSync() {
	const pathname = usePathname();
	const router = useRouter();
	const { activePageId } = useActiveProfile();
	const seen = useRef<{ ready: boolean; pageId: string | null }>({ ready: false, pageId: activePageId });

	useEffect(() => {
		if (takeProfileSync(pathname)) router.replace(`${EXPLORE_PAGE}?notice=hidden`);
	}, [pathname, router]);

	useEffect(() => {
		if (!seen.current.ready) {
			seen.current = { ready: true, pageId: activePageId };
			return;
		}
		if (seen.current.pageId !== activePageId) {
			markProfileSync();
			window.location.reload();
		}
	}, [activePageId]);

	return null;
}
