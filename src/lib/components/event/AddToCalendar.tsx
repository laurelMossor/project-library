"use client";

import { useState } from "react";
import { API_EVENT_CALENDAR, EVENT_DETAIL } from "@/lib/const/routes";
import { googleCalendarUrl } from "@/lib/utils/event-calendar";
import { DropdownMenu } from "@/lib/components/ui/DropdownMenu";

type AddToCalendarProps = {
	event: {
		id: string;
		title: string | null;
		content: string;
		eventDateTime: Date | string;
		eventEndDateTime?: Date | string | null;
		location: string;
	};
};

const itemClass =
	"block w-full px-3 py-1.5 text-left text-sm text-rich-brown hover:bg-soft-grey/20 transition-colors cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-rich-brown/20";

/**
 * Google Calendar (opens a template) and Apple / Outlook (.ics download).
 * Under the time, next to Share. Escape or a click elsewhere closes it (DropdownMenu).
 */
export function AddToCalendar({ event }: AddToCalendarProps) {
	const [open, setOpen] = useState(false);

	const openGoogle = () => {
		const href = googleCalendarUrl({
			title: event.title || "Event",
			description: event.content || undefined,
			location: event.location || undefined,
			start: event.eventDateTime,
			end: event.eventEndDateTime,
			url: `${window.location.origin}${EVENT_DETAIL(event.id)}`,
		});
		window.open(href, "_blank", "noopener,noreferrer");
		setOpen(false);
	};

	return (
		<DropdownMenu
			isOpen={open}
			onClose={() => setOpen((value) => !value)}
			trigger="Add to calendar"
			triggerAriaLabel="Add to calendar"
			triggerClassName="px-3 py-1 text-sm font-medium border border-soft-grey rounded-full hover:bg-grey-white transition-colors"
			align="left"
		>
			<button type="button" role="menuitem" className={itemClass} onClick={openGoogle}>
				Google
			</button>
			<a role="menuitem" href={API_EVENT_CALENDAR(event.id)} className={itemClass} onClick={() => setOpen(false)}>
				Apple / Outlook
			</a>
		</DropdownMenu>
	);
}
