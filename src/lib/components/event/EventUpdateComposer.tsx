"use client";

import { useState } from "react";
import { postEventUpdateAction } from "@/lib/actions/event";
import { useAction } from "@/lib/hooks/useAction";
import { useActiveProfile } from "@/lib/contexts/ActiveProfileContext";

type EventUpdateComposerProps = {
	eventId: string;
	onPosted: () => void;
};

export function EventUpdateComposer({ eventId, onPosted }: EventUpdateComposerProps) {
	const [content, setContent] = useState("");
	const { activePageId } = useActiveProfile();
	const { run, pending, error } = useAction(postEventUpdateAction);

	const handleSubmit = async (e: React.FormEvent) => {
		e.preventDefault();
		const trimmed = content.trim();
		if (!trimmed) return;
		const result = await run({ eventId, content: trimmed, as: activePageId });
		if (result.ok) {
			setContent("");
			onPosted();
		}
	};

	return (
		<form onSubmit={handleSubmit} className="mt-6 space-y-3">
			<label htmlFor="event-update" className="block text-sm font-medium text-rich-brown">
				Post an update
			</label>
			<p className="text-sm text-misty-forest">
				Everyone going, maybe, or on the waitlist will hear about this.
			</p>
			<textarea
				id="event-update"
				value={content}
				onChange={(e) => setContent(e.target.value)}
				rows={3}
				maxLength={5000}
				placeholder="What's new?"
				className="w-full border border-gray-300 rounded-lg px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-rich-brown/20 focus:border-rich-brown"
			/>
			{error && <p className="text-sm text-alert-red">{error}</p>}
			<button
				type="submit"
				disabled={pending || content.trim().length === 0}
				className="px-4 py-2 text-sm font-semibold text-white bg-rich-brown rounded-lg hover:bg-muted-brown transition-colors disabled:opacity-50 disabled:cursor-not-allowed"
			>
				{pending ? "Posting..." : "Post update"}
			</button>
		</form>
	);
}
