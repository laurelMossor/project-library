import { Suspense } from "react";
import { Collection } from "@/lib/components/collection/Collection";
import { PageLayout } from "@/lib/components/layout/PageLayout";
import { WelcomeBanner } from "@/lib/components/onboarding/WelcomeBanner";
import { getViewerContext } from "@/lib/utils/server/visibility";
import { loadCollectionPage } from "@/lib/utils/server/collection";
import { parseFilterParams } from "@/lib/utils/collection-filters";
import { HiddenProfileNotice } from "./HiddenProfileNotice";

type Props = { searchParams: Promise<Record<string, string | string[] | undefined>> };

export default async function ExplorePage({ searchParams }: Props) {
	const [viewer, params] = await Promise.all([getViewerContext(), searchParams]);
	const { data, unavailableMessage } = await loadCollectionPage({ type: "EXPLORE" }, viewer, parseFilterParams(params));

	return (
		<>
			<Suspense>
				<HiddenProfileNotice />
			</Suspense>
			<PageLayout>
				<WelcomeBanner />
				<Collection title="Explore" data={data} unavailableMessage={unavailableMessage} />
			</PageLayout>
		</>
	);
}
