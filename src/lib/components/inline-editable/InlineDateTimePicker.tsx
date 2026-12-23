"use client";

import { useEffect, useState } from "react";
import { InlineEditable } from "@/lib/components/inline-editable/InlineEditable";
import { useInlineField } from "@/lib/hooks/useInlineField";
import { detectBrowserTimezone, EVENT_TIMEZONE_OPTIONS } from "@/lib/utils/datetime";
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

function toLocalDateTimeString(date: Date | string, timezone?: string | null): string {
	const d = typeof date === "string" ? new Date(date) : date;
	if (timezone) {
		const parts = new Intl.DateTimeFormat("en-CA", {
			timeZone: timezone,
			year: "numeric", month: "2-digit", day: "2-digit",
			hour: "2-digit", minute: "2-digit",
			hour12: false,
		}).formatToParts(d);
		const get = (type: string) => parts.find(p => p.type === type)?.value ?? "";
		return `${get("year")}-${get("month")}-${get("day")}T${get("hour")}:${get("minute")}`;
	}
	return new Date(d.getTime() - d.getTimezoneOffset() * 60000).toISOString().slice(0, 16);
}

function localInputToUtc(localValue: string, timezone: string): Date {
	const [datePart, timePart] = localValue.split("T");
	const [year, month, day] = datePart.split("-").map(Number);
	const [hour, minute] = timePart.split(":").map(Number);

	const asUtcMs = Date.UTC(year, month - 1, day, hour, minute);
	const formatter = new Intl.DateTimeFormat("en-US", {
		timeZone: timezone,
		year: "numeric", month: "numeric", day: "numeric",
		hour: "numeric", minute: "numeric", second: "numeric",
		hour12: false,
	});
	const parts = formatter.formatToParts(new Date(asUtcMs));
	const get = (type: string) => {
		let v = parseInt(parts.find(p => p.type === type)?.value ?? "0", 10);
		if (type === "hour" && v === 24) v = 0;
		return v;
	};
	const localAsUtc = Date.UTC(get("year"), get("month") - 1, get("day"), get("hour"), get("minute"));
	const offsetMs = localAsUtc - asUtcMs;
	return new Date(asUtcMs - offsetMs);
}

/**
 * Batched date/time picker — changes commit with the shared InlineEditSession
 * Save/Save-and-publish bar, not immediately. eventDateTime, eventEndDateTime, and
 * eventTimezone flow through session.dirtyFields. Adding an end defaults to two
 * hours; moving the start keeps the duration.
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
	const { value: currentTimezone, setValue: setTimezone } = useInlineField<string>(
		"eventTimezone",
		eventTimezone || detectBrowserTimezone()
	);

	const effectiveTz = (currentTimezone as string) || detectBrowserTimezone();

	const [isEditing, setIsEditing] = useState(false);
	const [localValue, setLocalValue] = useState(() =>
		toLocalDateTimeString(currentDateTime, effectiveTz)
	);
	const [localEndValue, setLocalEndValue] = useState(() =>
		currentEnd ? toLocalDateTimeString(currentEnd, effectiveTz) : ""
	);
	const [localTz, setLocalTz] = useState(effectiveTz);

	useEffect(() => {
		if (!isEditing) {
			setLocalValue(toLocalDateTimeString(currentDateTime, effectiveTz));
			setLocalEndValue(currentEnd ? toLocalDateTimeString(currentEnd, effectiveTz) : "");
			setLocalTz(effectiveTz);
		}
	// eslint-disable-next-line react-hooks/exhaustive-deps
	}, [currentDateTime, currentEnd, effectiveTz]);

	const applyStart = (newLocalValue: string, newTz: string) => {
		setLocalValue(newLocalValue);
		setLocalTz(newTz);
		const prevStart = toDate(currentDateTime);
		const utcDate = localInputToUtc(newLocalValue, newTz);
		if (isNaN(utcDate.getTime())) return;
		setDateTime(utcDate);
		setTimezone(newTz);
		if (currentEnd) {
			const duration = toDate(currentEnd).getTime() - prevStart.getTime();
			if (Number.isFinite(duration) && duration > 0) {
				const nextEnd = new Date(utcDate.getTime() + duration);
				setEnd(nextEnd);
				setLocalEndValue(toLocalDateTimeString(nextEnd, newTz));
			}
		}
	};

	const applyEnd = (newLocalEnd: string) => {
		setLocalEndValue(newLocalEnd);
		if (!newLocalEnd) return;
		const utcEnd = localInputToUtc(newLocalEnd, localTz);
		if (!isNaN(utcEnd.getTime())) setEnd(utcEnd);
	};

	const addEnd = () => {
		const start = toDate(currentDateTime);
		const nextEnd = new Date(start.getTime() + DEFAULT_EVENT_DURATION_MS);
		setEnd(nextEnd);
		setLocalEndValue(toLocalDateTimeString(nextEnd, localTz));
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
				const tz = (currentTimezone as string) || detectBrowserTimezone();
				setLocalValue(toLocalDateTimeString(currentDateTime, tz));
				setLocalEndValue(currentEnd ? toLocalDateTimeString(currentEnd, tz) : "");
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
							{EVENT_TIMEZONE_OPTIONS.map(({ label, value: tz }) => (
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
