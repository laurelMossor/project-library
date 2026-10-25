import { CenteredLayout } from "@/lib/components/layout/CenteredLayout";
import { ProfileSearchPage } from "@/lib/components/search/ProfileSearchPage";
import { suggestProfiles } from "@/lib/utils/server/search";
import { getViewerContext, profileRef } from "@/lib/utils/server/visibility";

export default async function SearchPage() {
	// Open to signed-out visitors too: the viewer only decides who is left out and who comes first.
	// The cards' Follow state is the profile the viewer is on.
	const viewer = await getViewerContext();
	const suggestions = await suggestProfiles(viewer, profileRef(viewer));
	return (
		<CenteredLayout maxWidth="6xl">
			<ProfileSearchPage suggestions={suggestions} />
		</CenteredLayout>
	);
}
