"use client";

import type { ReactNode } from "react";
import { ModalShell } from "./ModalShell";
import { Button } from "./Button";

type ConfirmModalProps = {
	title: string;
	children: ReactNode;
	confirmLabel: string;
	/** The button that backs out. Default "Cancel"; say something else when the action is itself a cancel. */
	cancelLabel?: string;
	busy: boolean;
	error: string | null;
	onConfirm: () => void;
	onClose: () => void;
};

/**
 * A confirm dialog for a final action: account, page, event. Inline confirms (posts, comments)
 * stay on DeleteConfirmButton.
 */
export function ConfirmModal({ title, children, confirmLabel, cancelLabel = "Cancel", busy, error, onConfirm, onClose }: ConfirmModalProps) {
	return (
		<ModalShell title={title} onClose={onClose} dismissible={!busy} widthClassName="max-w-md">
			<div className="space-y-4 text-sm text-warm-grey">
				{children}
				{error && <p role="alert" className="text-sm text-novel-red">{error}</p>}
				<div className="flex justify-end gap-2 pt-1">
					<Button variant="secondary" onClick={onClose} disabled={busy}>{cancelLabel}</Button>
					<Button variant="danger-outline" loading={busy} onClick={onConfirm}>{confirmLabel}</Button>
				</div>
			</div>
		</ModalShell>
	);
}
