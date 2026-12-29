"use client";

import { useEffect, useState } from "react";
import { useSearchParams } from "next/navigation";
import { Notice } from "@/lib/components/ui/Notice";

/** "That page isn't available…", after a redirect here with `?notice=hidden`. */
export function HiddenProfileNotice() {
	const notice = useSearchParams().get("notice");
	// Latch once. The next filter change drops the param from the URL; the strip still runs its timer.
	const [show, setShow] = useState(false);
	useEffect(() => {
		if (notice === "hidden") setShow(true);
	}, [notice]);
	if (!show) return null;
	return <Notice>That page isn&apos;t available to the profile you&apos;re browsing as.</Notice>;
}
