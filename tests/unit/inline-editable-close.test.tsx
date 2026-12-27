/**
 * Every InlineEditable closes when its edit session ends — Cancel, or a successful Save.
 * The date picker owns its own open state, so it relies on this (End time QA).
 */
import { describe, expect, test, vi } from "vitest";
import { act, render, screen } from "@testing-library/react";
import { InlineEditSession } from "@/lib/components/inline-editable/InlineEditSession";
import { InlineEditable } from "@/lib/components/inline-editable/InlineEditable";
import { useInlineEditSession } from "@/lib/hooks/useInlineEditSession";
import { useInlineField } from "@/lib/hooks/useInlineField";

let session: ReturnType<typeof useInlineEditSession> = null as never;

function Field({ onCancel }: { onCancel: () => void }) {
	session = useInlineEditSession();
	const { setValue } = useInlineField("title", "Old");
	return (
		<InlineEditable
			canEdit
			isEditing
			onEditStart={() => {}}
			onCancel={onCancel}
			displayContent={<p>shown</p>}
			editContent={<button type="button" onClick={() => setValue("New")}>type</button>}
		/>
	);
}

function renderOpenField(onCancel: () => void, onSave = vi.fn(async () => {})) {
	render(
		<InlineEditSession resource={{ title: "Old" }} onSave={onSave} canEdit footer="none">
			<Field onCancel={onCancel} />
		</InlineEditSession>,
	);
}

describe("InlineEditable closes with the session", () => {
	test("Cancel closes an open field", () => {
		const onCancel = vi.fn();
		renderOpenField(onCancel);
		act(() => session!.cancelAll());
		expect(onCancel).toHaveBeenCalledTimes(1);
	});

	test("a successful Save closes an open field", async () => {
		const onCancel = vi.fn();
		const onSave = vi.fn(async () => {});
		renderOpenField(onCancel, onSave);
		act(() => screen.getByText("type").click());
		await act(async () => { await session!.saveAll(); });
		expect(onSave).toHaveBeenCalled();
		expect(onCancel).toHaveBeenCalledTimes(1);
	});
});
