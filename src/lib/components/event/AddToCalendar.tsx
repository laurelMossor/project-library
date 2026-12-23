"use client";

import { useState } from "react";
import { API_EVENT_CALENDAR, EVENT_DETAIL } from "@/lib/const/routes";
import { googleCalendarUrl } from "@/lib/utils/event-calendar";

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

/**
 * Google Calendar (opens a template) and Apple / Outlook (.ics download).
 * Sits next to Copy link on a published event.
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
		<div className="relative">
			<button
				type="button"
				aria-expanded={open}
				aria-haspopup="menu"
				onClick={() => setOpen((value) => !value)}
				className="px-3 py-1 text-sm font-medium border border-soft-grey rounded-full hover:bg-grey-white transition-colors"
			>
				Add to calendar
			</button>
			{open && (
				<div
					role="menu"
					className="absolute right-0 z-20 mt-2 min-w-[11rem] rounded-lg border border-soft-grey bg-white py-1 shadow-md"
				>
					<button
						type="button"
						role="menuitem"
						className="block w-full px-3 py-1.5 text-left text-sm text-rich-brown hover:bg-grey-white"
						onClick={openGoogle}
					>
						Google
					</button>
					<a
						role="menuitem"
						href={API_EVENT_CALENDAR(event.id)}
						className="block px-3 py-1.5 text-sm text-rich-brown hover:bg-grey-white"
						onClick={() => setOpen(false)}
					>
						Apple / Outlook
					</a>
				</div>
			)}
		</div>
	);
}
