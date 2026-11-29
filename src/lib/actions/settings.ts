"use server";

import { speakingAction } from "@/lib/utils/server/action";
import { emailIdentityFor, updatePrefs } from "@/lib/utils/server/notification-preferences";
import type { NotificationPrefs, NotificationPrefsPatch } from "@/lib/types/settings";

/**
 * Save email preferences for the profile the tab shows (the user, or a page they manage — already
 * checked by speakingAction). Returns the resulting preferences. No refresh: the panel loads its own prefs and
 * takes them from this result, and nothing server-rendered shows them.
 */
export const updateNotificationPrefsAction = speakingAction(
	async (viewer, input: NotificationPrefsPatch & { as: string | null }): Promise<NotificationPrefs> => {
		const { as: _as, ...patch } = input ?? { as: null };
		return updatePrefs(emailIdentityFor(viewer), patch);
	},
	{ refresh: false },
);
