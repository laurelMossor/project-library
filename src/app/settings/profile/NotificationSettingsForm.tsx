"use client";

import { useCallback, useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import type { NotificationCategory } from "@prisma/client";
import { useActiveProfile } from "@/lib/contexts/ActiveProfileContext";
import { resolveCardIdentity } from "@/lib/types/card";
import { Toggle } from "@/lib/components/forms/Toggle";
import { VisibilitySelector, type SelectorOption } from "@/lib/components/visibility/VisibilitySelector";
import { API_ME_NOTIFICATION_PREFS } from "@/lib/const/routes";
import { useAction } from "@/lib/hooks/useAction";
import { updateNotificationPrefsAction } from "@/lib/actions/settings";
import type { NotificationPrefs, NotificationPrefsPatch } from "@/lib/types/settings";

/** `personalOnly`: the category only ever reaches a person's own bell, so a page identity hides it. */
const CATEGORY_ROWS: { key: NotificationCategory; label: string; description: string; personalOnly?: boolean }[] = [
	{ key: "MESSAGES", label: "Direct messages", description: "When someone sends you a message" },
	{ key: "COMMENTS", label: "Comments", description: "When someone comments on your posts or events" },
	{ key: "REQUESTS", label: "Follow & join requests", description: "Requests to follow you or join a page you manage" },
	{ key: "RSVPS", label: "Event RSVPs", description: "When someone RSVPs to your event" },
	{ key: "FOLLOWS", label: "New followers & members", description: "When someone follows you or joins a page" },
	{ key: "PAGE_ACTIVITY", label: "Page activity", description: "When someone posts or adds an event in a page you're a member of", personalOnly: true },
];

type Frequency = "NEVER" | "MONTHLY" | "DAILY" | "INSTANT";

const FREQUENCY_OPTIONS: SelectorOption<Frequency>[] = [
	{ value: "NEVER", label: "Never" },
	{ value: "MONTHLY", label: "Monthly" },
	{ value: "DAILY", label: "Daily" },
	{ value: "INSTANT", label: "As it happens" },
];

/** Flip to false once digests exist. Until then the group only reflects the master switch. */
const FREQUENCY_COMING_SOON = true;

export function NotificationSettingsForm() {
	const { activeEntity, activePageId } = useActiveProfile();
	const router = useRouter();
	const [prefs, setPrefs] = useState<NotificationPrefs | null>(null);
	const [loading, setLoading] = useState(true);
	const [loadError, setLoadError] = useState("");
	const { run, pending: saving, error: saveError } = useAction(updateNotificationPrefsAction);

	const load = useCallback(async () => {
		setLoading(true);
		setLoadError("");
		try {
			const res = await fetch(API_ME_NOTIFICATION_PREFS);
			if (!res.ok) throw new Error();
			setPrefs((await res.json()) as NotificationPrefs);
		} catch {
			setLoadError("Couldn't load your preferences.");
		} finally {
			setLoading(false);
		}
	}, []);

	// Load, and reload whenever the active identity changes (so the panel shows that profile's prefs).
	useEffect(() => {
		load();
		// eslint-disable-next-line react-hooks/exhaustive-deps
	}, [activePageId]);

	const save = useCallback(
		async (patch: NotificationPrefsPatch) => {
			const result = await run({ ...patch, as: activePageId });
			if (result.ok) setPrefs(result.data);
			else if (result.error === "conflict") router.refresh();
			else await load(); // revert the optimistic toggle to what's stored
		},
		[run, load, activePageId, router],
	);

	const whose = activePageId && activeEntity ? resolveCardIdentity(activeEntity).name : "your personal profile";

	if (loading) return <p className="text-misty-forest">Loading…</p>;
	if (!prefs) return <p className="text-sm text-red-600">{loadError || "Preferences unavailable."}</p>;

	return (
		<div className="space-y-4">
			<p className="text-sm text-misty-forest">
				Preferences for <span className="font-medium">{whose}</span>. Switch profiles to manage a page’s emails.
			</p>

			<div>
				<Toggle
					label="Email me about activity"
					description="Master switch — when off, nothing below is sent."
					checked={prefs.master}
					disabled={saving}
					onChange={(v) => {
						setPrefs({ ...prefs, master: v });
						save({ master: v });
					}}
				/>
				<div className={`mt-1 border-t border-ash-green py-3 ${FREQUENCY_COMING_SOON ? "opacity-50" : ""}`}>
					<div className="flex items-center gap-2">
						<p className="text-sm font-medium text-rich-brown">Email frequency</p>
						{FREQUENCY_COMING_SOON && (
							<span className="rounded-full bg-ash-green px-2 py-0.5 text-xs text-dusty-grey">Coming soon!</span>
						)}
					</div>
					<p className="text-xs text-misty-forest mb-2">How often you want to be notified of activity</p>
					<VisibilitySelector<Frequency>
						value={prefs.master ? "INSTANT" : "NEVER"}
						onChange={(next) => {
							// Never is the master switch turned off; the rest need digests that don't exist yet.
							if (next === "NEVER" || next === "INSTANT") {
								setPrefs({ ...prefs, master: next === "INSTANT" });
								save({ master: next === "INSTANT" });
							}
						}}
						options={FREQUENCY_OPTIONS}
						name="emailFrequency"
						legend="Email frequency"
						hideLegend
						disabled={FREQUENCY_COMING_SOON || saving}
					/>
				</div>
				<div className={`mt-1 divide-y divide-ash-green border-t border-ash-green pt-1 ${prefs.master ? "" : "opacity-50"}`}>
					{CATEGORY_ROWS.filter((row) => !(row.personalOnly && activePageId)).map((row) => (
						<Toggle
							key={row.key}
							label={row.label}
							description={row.description}
							checked={prefs.categories[row.key] ?? false}
							disabled={saving || !prefs.master}
							onChange={(v) => {
								setPrefs({ ...prefs, categories: { ...prefs.categories, [row.key]: v } });
								save({ categories: { [row.key]: v } });
							}}
						/>
					))}
				</div>
			</div>

			{saveError ? <p className="text-sm text-red-600">{saveError}</p> : null}
		</div>
	);
}
