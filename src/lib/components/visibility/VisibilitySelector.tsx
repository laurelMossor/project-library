"use client";

export type SelectorOption<T extends string> = {
	value: T;
	label: string;
	description?: string;
	/** Heading shown when it changes from the option above. */
	group?: string;
	/** Greyed out, with this reason. Choosing it does nothing. */
	disabledReason?: string;
};

type Props<T extends string> = {
	value: T;
	onChange: (value: T) => void;
	options: SelectorOption<T>[];
	/** Radio group name — must be unique per selector on the page. */
	name: string;
	legend?: string;
	/** If true, renders as a compact select; otherwise renders as a radio group. */
	compact?: boolean;
	disabled?: boolean;
	/** Keep the legend for screen readers only, when a heading above already says it. */
	hideLegend?: boolean;
};

export function VisibilitySelector<T extends string>({
	value,
	onChange,
	options,
	name,
	legend = "Visibility",
	compact = false,
	disabled = false,
	hideLegend = false,
}: Props<T>) {
	if (compact) {
		return (
			<select
				value={value}
				onChange={(e) => onChange(e.target.value as T)}
				disabled={disabled}
				className="border rounded px-2 py-1 text-sm bg-white disabled:opacity-50"
			>
				{options.map((opt) => (
					<option key={opt.value} value={opt.value} disabled={!!opt.disabledReason}>
						{opt.label}
					</option>
				))}
			</select>
		);
	}

	return (
		<fieldset className="space-y-2">
			<legend className={hideLegend ? "sr-only" : "text-sm font-medium mb-2"}>{legend}</legend>
			{options.map((opt, index) => {
				const blocked = disabled || !!opt.disabledReason;
				const heading = opt.group && opt.group !== options[index - 1]?.group ? opt.group : null;
				return (
					<div key={opt.value}>
						{heading && <div className="text-xs font-semibold uppercase tracking-wide text-dusty-grey px-1 pt-2">{heading}</div>}
						<label
							className={`flex items-start gap-3 p-3 rounded border transition-colors ${
								blocked ? "opacity-50 cursor-not-allowed" : "cursor-pointer"
							} ${
								value === opt.value
									? "border-moss-green bg-moss-green/10"
									: "border-gray-200 hover:border-ash-green"
							}`}
						>
							<input
								type="radio"
								name={name}
								value={opt.value}
								checked={value === opt.value}
								onChange={() => { if (!opt.disabledReason) onChange(opt.value); }}
								disabled={blocked}
								className="mt-0.5 accent-moss-green"
							/>
							<div>
								<div className="text-sm font-medium">{opt.label}</div>
								{opt.description && <div className="text-xs text-gray-500">{opt.description}</div>}
								{opt.disabledReason && <div className="text-xs text-dusty-grey">{opt.disabledReason}</div>}
							</div>
						</label>
					</div>
				);
			})}
		</fieldset>
	);
}
