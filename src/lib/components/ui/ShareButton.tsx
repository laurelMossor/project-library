"use client";

import { useState } from "react";

type ShareButtonProps = {
	className?: string;
	title?: string;
};

export function ShareButton({ className = "", title }: ShareButtonProps) {
	const [copied, setCopied] = useState(false);

	const handleShare = async () => {
		const url = window.location.href;
		if (typeof navigator.share === "function") {
			try {
				await navigator.share({ title: title || document.title, url });
				return;
			} catch (err) {
				if (err instanceof DOMException && err.name === "AbortError") return;
			}
		}
		try {
			await navigator.clipboard.writeText(url);
		} catch {
			const textArea = document.createElement("textarea");
			textArea.value = url;
			document.body.appendChild(textArea);
			textArea.select();
			document.execCommand("copy");
			document.body.removeChild(textArea);
		}
		setCopied(true);
		setTimeout(() => setCopied(false), 2000);
	};

	return (
		<button
			type="button"
			onClick={() => void handleShare()}
			className={`px-3 py-1 text-sm font-medium border border-soft-grey rounded-full hover:bg-grey-white transition-colors ${className}`}
		>
			{copied ? "Copied!" : "Share"}
		</button>
	);
}
