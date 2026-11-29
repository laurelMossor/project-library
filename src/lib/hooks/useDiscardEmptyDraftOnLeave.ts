"use client";

import { useEffect, useRef } from "react";

/**
 * Delete an unpublished, empty draft when its owner leaves the draft's page. Shared by the post and
 * event pages.
 *
 * "Leaves" means the URL changed. Any other unmount — a refresh that renders a not-found or error
 * page, a remount — keeps the draft, so a rendering problem can never destroy someone's work.
 * `hasContent` latches: once a draft has had content (or an unsaved edit), it is never discarded.
 * `discardable` is read at leave time (a draft the viewer may edit), so publishing first keeps it.
 */
export function useDiscardEmptyDraftOnLeave({
	discardable,
	hasContent,
	discard,
}: {
	discardable: boolean;
	hasContent: boolean;
	discard: () => void;
}) {
	const discardableRef = useRef(discardable);
	useEffect(() => {
		discardableRef.current = discardable;
	}, [discardable]);

	const hasContentRef = useRef(hasContent);
	useEffect(() => {
		if (hasContent) hasContentRef.current = true;
	}, [hasContent]);

	const discardRef = useRef(discard);
	useEffect(() => {
		discardRef.current = discard;
	}, [discard]);

	useEffect(() => {
		const draftPath = window.location.pathname;
		// Armed after the first tick, so React's dev double-mount doesn't count as leaving.
		let armed = false;
		const armTimer = setTimeout(() => { armed = true; }, 0);
		return () => {
			clearTimeout(armTimer);
			const left = window.location.pathname !== draftPath;
			if (armed && left && discardableRef.current && !hasContentRef.current) {
				// Fire-and-forget: the page is gone, so there's nothing to report to.
				discardRef.current();
			}
		};
	}, []);
}
