import type { ViewerContext } from "@/lib/utils/server/visibility";
import { requireViewableEvent, requireViewablePost, recipientsWhoCanView, voicesThatCanView, UNAUTHED_VIEWER, type CollectionPlace } from "@/lib/utils/server/visibility";
import { getUpdates } from "@/lib/utils/server/post";
import { getCollectionPage } from "@/lib/utils/server/collection";
import { parseFilterParams } from "@/lib/utils/collection-filters";
import { hydrateNotificationRows, type NotificationRowForHydration } from "@/lib/utils/server/notification";
import type { CollectionItem } from "@/lib/types/collection";
import type { MatrixItem } from "./fixtures";

export async function opens(viewer: ViewerContext, item: MatrixItem): Promise<boolean> {
  if (item.kind === "event") return (await requireViewableEvent(item.id, viewer)) !== null;
  return (await requireViewablePost(item.id, viewer)) !== null;
}

/** Every item a collection shows this viewer, read the way the app does: page after page, by Next. */
export async function collectionItems(place: CollectionPlace, viewer: ViewerContext, params: Record<string, string> = {}): Promise<CollectionItem[]> {
  const items: CollectionItem[] = [];
  let query = parseFilterParams(params);
  for (;;) {
    const data = await getCollectionPage(place, viewer, query);
    items.push(...data.items);
    if (!data.next) return items;
    query = { ...data.query, page: data.next.page, cursor: data.next.cursor };
  }
}

const sortedIds = (items: { id: string }[]) => items.map((item) => item.id).sort();

export async function pageCollection(pageId: string, viewer: ViewerContext): Promise<string[]> {
  return sortedIds(await collectionItems({ type: "PAGE", id: pageId }, viewer));
}

export async function profileCollection(userId: string, viewer: ViewerContext): Promise<string[]> {
  return sortedIds(await collectionItems({ type: "USER", id: userId }, viewer));
}

export async function told(
  item: MatrixItem,
  recipients: { userId: string; contextPageId: string | null; key: string }[],
): Promise<Set<string>> {
  return recipientsWhoCanView(
    { type: item.kind === "event" ? "EVENT" : "POST", id: item.id },
    recipients.map(({ userId, contextPageId }) => ({ userId, contextPageId })),
  );
}

export async function commentVoices(userId: string, item: MatrixItem): Promise<(string | null)[]> {
  return voicesThatCanView(userId, { type: item.kind === "event" ? "EVENT" : "POST", id: item.id });
}

export async function exploreIds(viewer: ViewerContext = UNAUTHED_VIEWER): Promise<{ posts: string[]; events: string[] }> {
  const items = await collectionItems({ type: "EXPLORE" }, viewer);
  return {
    posts: sortedIds(items.filter((item) => item.type === "post")),
    events: sortedIds(items.filter((item) => item.type === "event")),
  };
}

export async function updatesOf(
  parent: { type: "POST" | "EVENT"; id: string },
  viewer: ViewerContext,
): Promise<string[] | null> {
  const rows = await getUpdates(parent, viewer);
  return rows?.map((row) => row.id).sort() ?? null;
}

export async function bellTitles(viewer: ViewerContext, items: MatrixItem[]): Promise<Map<string, string | null>> {
  const rows: NotificationRowForHydration[] = items.map((item) => ({
    id: `n-${item.id}`,
    createdAt: new Date(),
    readAt: null,
    type: "COMMENT",
    actorUserId: null,
    actorPageId: null,
    actorName: null,
    objectType: item.kind === "event" ? "EVENT" : "POST",
    objectId: item.id,
    commentId: null,
  }));
  const hydrated = await hydrateNotificationRows(rows, viewer);
  return new Map(items.map((item, index) => [item.id, hydrated[index]?.objectTitle ?? null]));
}
