import { isCardPage, type CardPageWithRole, type CardUser } from "@/lib/types/card";
import { identityBadge } from "@/lib/const/roles";
import { ProfileTag } from "./ProfileTag";

/** Whose panel this is, on a TabbedPanel's left rail: "Me" for yourself, your role for a page. */
export function RailProfileTag({ entity }: { entity: CardUser | CardPageWithRole }) {
	return (
		<ProfileTag
			entity={entity}
			badge={identityBadge(isCardPage(entity), isCardPage(entity) ? entity.role : null)}
			asLink={false}
			variant="compact"
			align="right"
			className="!border-0 !bg-transparent hover:!bg-transparent w-full"
		/>
	);
}
