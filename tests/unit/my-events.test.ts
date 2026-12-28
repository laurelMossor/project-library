import { describe, test, expect } from "vitest";
import { firstTabWithEvents, myEventTabs } from "@/lib/utils/my-events";
import type { MyEvents } from "@/lib/types/event";
import type { EventItem } from "@/lib/types/event";

const ev = { id: "e1" } as EventItem;
const lists = (over: Partial<MyEvents> = {}): MyEvents => ({ hosting: [], invited: [], going: [], ...over });

describe("myEventTabs", () => {
	test("a person sees all three; a page only Hosting", () => {
		expect(myEventTabs(true)).toEqual(["hosting", "invited", "going"]);
		expect(myEventTabs(false)).toEqual(["hosting"]);
	});
});

describe("firstTabWithEvents", () => {
	test("opens the first tab, in tab order, that has an event", () => {
		expect(firstTabWithEvents(lists({ going: [ev], invited: [ev] }), true)).toBe("invited");
	});

	test("all empty → null", () => {
		expect(firstTabWithEvents(lists(), true)).toBeNull();
	});

	test("guest lists don't count where their tabs aren't shown", () => {
		expect(firstTabWithEvents(lists({ going: [ev] }), false)).toBeNull();
	});
});
