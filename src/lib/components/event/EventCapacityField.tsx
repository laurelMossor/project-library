"use client";

import { InlineEditable } from "@/lib/components/inline-editable/InlineEditable";
import { InlinePlaceholder } from "@/lib/components/inline-editable/InlinePlaceholder";
import { useInlineField } from "@/lib/hooks/useInlineField";

type Props = {
	/** The saved limit; null is no limit. */
	initial: number | null;
	/** Edit mode is on and the viewer may edit. */
	canEdit: boolean;
	/** This field is the one open for editing. */
	isEditing: boolean;
	onEditStart: () => void;
	onCancel: () => void;
};

/** An event's attendance limit, batched with the surrounding InlineEditSession. The waitlist starts when it fills. */
export function EventCapacityField({ initial, canEdit, isEditing, onEditStart, onCancel }: Props) {
	const { value: capacity, setValue: setCapacity } = useInlineField<number | null>("capacity", initial);
	return (
		<InlineEditable
			canEdit={canEdit}
			isEditing={isEditing}
			onEditStart={onEditStart}
			onCancel={onCancel}
			displayContent={
				(capacity != null || canEdit) ? (
					<div className="rounded-xl border border-soft-grey p-4">
						<p className="text-xs font-semibold uppercase tracking-wider text-misty-forest mb-1">Attendance limit</p>
						<InlinePlaceholder value={capacity != null ? String(capacity) : null} placeholder={canEdit ? "No limit" : ""}>
							<p className="text-lg font-medium text-rich-brown">{capacity} {capacity === 1 ? "person" : "people"}</p>
						</InlinePlaceholder>
					</div>
				) : null
			}
			editContent={
				<div className="rounded-xl border border-soft-grey p-4 space-y-1">
					<label htmlFor="event-capacity" className="text-xs font-semibold uppercase tracking-wider text-misty-forest">
						Attendance limit
					</label>
					<input
						id="event-capacity"
						type="number"
						min={1}
						max={10000}
						value={capacity ?? ""}
						// Pass what was typed through: the server refuses 2.5 or 0 with a message,
						// instead of the field quietly becoming "No limit".
						onChange={(e) => {
							const raw = e.target.value;
							setCapacity(raw === "" ? null : Number(raw));
						}}
						placeholder="No limit"
						className="w-full text-lg font-medium text-rich-brown border-b border-rich-brown/20 pb-1 focus:outline-none focus:border-rich-brown bg-transparent"
						autoFocus
					/>
					<p className="text-xs text-dusty-grey">Leave blank for no limit. Waitlist starts when this fills.</p>
				</div>
			}
		/>
	);
}
