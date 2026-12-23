import { isCardPage, type CardEntity } from "@/lib/types/card";
import { formatRole } from "@/lib/const/roles";
import { ProfileTag } from "./ProfileTag";

/** Whose panel this is, on a TabbedPanel's left rail: "Me" for yourself, your role for a page. */
export function RailProfileTag({ entity, role }: { entity: CardEntity; role?: string | null }) {
	return (
		<ProfileTag
			entity={entity}
			badge={isCardPage(entity) ? formatRole(role) || undefined : "Me"}
			asLink={false}
			variant="compact"
			align="right"
			className="!border-0 !bg-transparent hover:!bg-transparent w-full"
		/>
	);
}
