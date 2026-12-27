"use client";

import { useState } from "react";
import { InlineEditable } from "@/lib/components/inline-editable/InlineEditable";
import { useInlineField } from "@/lib/hooks/useInlineField";
import { detectBrowserTimezone, timezoneOptions, toZonedInputValue, zonedInputToInstant } from "@/lib/utils/datetime";
import { DEFAULT_EVENT_DURATION_MS, formatEventWhen } from "@/lib/utils/event-time";
import { LocalDate } from "@/lib/components/ui/LocalDate";

type InlineDateTimePickerProps = {
	eventDateTime: Date | string;
	eventEndDateTime?: Date | string | null;
	eventTimezone?: string | null;
	canEdit: boolean;
};

function toDate(value: Date | string): Date {
	return value instanceof Date ? value : new Date(value);
}

/**
 * Batched date/time picker — changes commit with the shared InlineEditSession
 * Save/Save-and-publish bar, not immediately. eventDateTime, eventEndDateTime, and
 * eventTimezone flow through session.dirtyFields. Adding an end defaults to two
 * hours; moving the start keeps the duration. With no stored zone the time shows in
 * the browser's zone, and opening the editor stores that zone so Save carries it.
 */
export function InlineDateTimePicker({ eventDateTime, eventEndDateTime, eventTimezone, canEdit }: InlineDateTimePickerProps) {
	const { value: currentDateTime, setValue: setDateTime } = useInlineField<Date | string>(
		"eventDateTime",
		eventDateTime
	);
	const { value: currentEnd, setValue: setEnd } = useInlineField<Date | string | null>(
		"eventEndDateTime",
		eventEndDateTime ?? null
	);
	// No detection during render: the server and the browser must render the same thing.
	const { value: currentTimezone, setValue: setTimezone } = useInlineField<string | null>(
		"eventTimezone",
		eventTimezone ?? null
	);

	const [isEditing, setIsEditing] = useState(false);
	// Local input state is (re)loaded from the session in onEditStart.
	const [localValue, setLocalValue] = useState("");
	const [localEndValue, setLocalEndValue] = useState("");
	const [localTz, setLocalTz] = useState("");

	const applyStart = (newLocalValue: string, newTz: string) => {
		setLocalValue(newLocalValue);
		setLocalTz(newTz);
		const prevStart = toDate(currentDateTime);
		const utcDate = zonedInputToInstant(newLocalValue, newTz);
		if (isNaN(utcDate.getTime())) return;
		setDateTime(utcDate);
		setTimezone(newTz);
		if (currentEnd) {
			const duration = toDate(currentEnd).getTime() - prevStart.getTime();
			if (Number.isFinite(duration) && duration > 0) {
				const nextEnd = new Date(utcDate.getTime() + duration);
				setEnd(nextEnd);
				setLocalEndValue(toZonedInputValue(nextEnd, newTz));
			}
		}
	};

	const applyEnd = (newLocalEnd: string) => {
		setLocalEndValue(newLocalEnd);
		if (!newLocalEnd) return;
		const utcEnd = zonedInputToInstant(newLocalEnd, localTz);
		if (!isNaN(utcEnd.getTime())) setEnd(utcEnd);
	};

	const addEnd = () => {
		const start = toDate(currentDateTime);
		const nextEnd = new Date(start.getTime() + DEFAULT_EVENT_DURATION_MS);
		setEnd(nextEnd);
		setLocalEndValue(toZonedInputValue(nextEnd, localTz));
	};

	const removeEnd = () => {
		setEnd(null);
		setLocalEndValue("");
	};

	const timezone = (currentTimezone as string | null) || null;

	return (
		<InlineEditable
			canEdit={canEdit}
			isEditing={isEditing}
			onEditStart={() => {
				const tz = (currentTimezone as string | null) || detectBrowserTimezone();
				// No stored zone yet: store the browser's, so Save and Publish carry it.
				if (!currentTimezone) setTimezone(tz);
				setLocalValue(toZonedInputValue(currentDateTime, tz));
				setLocalEndValue(currentEnd ? toZonedInputValue(currentEnd, tz) : "");
				setLocalTz(tz);
				setIsEditing(true);
			}}
			onCancel={() => setIsEditing(false)}
			displayContent={
				timezone ? (
					<p className="text-lg font-medium text-rich-brown">
						{formatEventWhen(currentDateTime, currentEnd, timezone)}
					</p>
				) : (
					<LocalDate value={currentDateTime} mode="absolute" className="text-lg font-medium text-rich-brown" />
				)
			}
			editContent={
				<div className="flex flex-col gap-2">
					<div className="flex items-center gap-2">
						<input
							type="datetime-local"
							aria-label="Start"
							value={localValue}
							onChange={(e) => applyStart(e.target.value, localTz)}
							min="1000-01-01T00:00"
							max="9999-12-31T23:59"
							className="flex-1 border border-gray-300 p-2 rounded text-lg"
							autoFocus
						/>
						<select
							aria-label="Time zone"
							value={localTz}
							onChange={(e) => applyStart(localValue, e.target.value)}
							className="border border-gray-300 p-2 rounded text-sm"
						>
							{timezoneOptions(localTz).map(({ label, value: tz }) => (
								<option key={tz} value={tz}>{label}</option>
							))}
						</select>
					</div>
					{currentEnd ? (
						<div className="flex items-center gap-2">
							<input
								type="datetime-local"
								aria-label="End"
								value={localEndValue}
								onChange={(e) => applyEnd(e.target.value)}
								min="1000-01-01T00:00"
								max="9999-12-31T23:59"
								className="flex-1 border border-gray-300 p-2 rounded text-lg"
							/>
							<button
								type="button"
								onClick={removeEnd}
								className="text-sm font-medium text-misty-forest hover:text-rich-brown"
							>
								Remove
							</button>
						</div>
					) : (
						<button
							type="button"
							onClick={addEnd}
							className="self-start text-sm font-medium text-misty-forest hover:text-rich-brown"
						>
							Add end time
						</button>
					)}
				</div>
			}
		/>
	);
}
