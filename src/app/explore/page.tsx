"use client";

import { useState, useEffect } from "react";
import { useSearchParams } from "next/navigation";
import { ExploreCollection } from "@/lib/components/collection/ExploreCollection";
import { PageLayout } from "@/lib/components/layout/PageLayout";
import { WelcomeBanner } from "@/lib/components/onboarding/WelcomeBanner";
import { Notice } from "@/lib/components/ui/Notice";

export default function ExplorePage() {
	const notice = useSearchParams().get("notice");
	// Latch once. The filter sync rewrites the URL and drops the param; the strip still runs its timer.
	const [showHiddenNotice, setShowHiddenNotice] = useState(false);
	useEffect(() => {
		if (notice === "hidden") setShowHiddenNotice(true);
	}, [notice]);

	return (
		<>
			{showHiddenNotice && (
				<Notice>That page isn&apos;t available to the profile you&apos;re browsing as.</Notice>
			)}
			<PageLayout>
				<WelcomeBanner />
				<ExploreCollection title="Explore" />
			</PageLayout>
		</>
	);
}
