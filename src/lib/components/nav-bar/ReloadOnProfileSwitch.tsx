"use client";

import { useEffect, useRef } from "react";
import { useActiveProfile } from "@/lib/contexts/ActiveProfileContext";

/**
 * Not found stays on screen until the URL changes, so a switch that only refreshes
 * the layout cannot clear it. Reload once the server has rendered a different profile.
 */
export function ReloadOnProfileSwitch() {
	const { activePageId } = useActiveProfile();
	const seen = useRef<{ ready: boolean; pageId: string | null }>({ ready: false, pageId: activePageId });

	useEffect(() => {
		if (!seen.current.ready) {
			seen.current = { ready: true, pageId: activePageId };
			return;
		}
		if (seen.current.pageId !== activePageId) {
			window.location.reload();
		}
	}, [activePageId]);

	return null;
}
