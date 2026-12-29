import type { ViewerContext } from "@/lib/utils/server/visibility";
import { requireViewableEvent, requireViewablePost, recipientsWhoCanView, voicesThatCanView, collectionOf, UNAUTHED_VIEWER } from "@/lib/utils/server/visibility";
import { getPosts, getUpdates } from "@/lib/utils/server/post";
import { getEvents } from "@/lib/utils/server/event";
import { hydrateNotificationRows, type NotificationRowForHydration } from "@/lib/utils/server/notification";
import { prisma } from "@/lib/utils/server/prisma";
import { GET as getPostsRoute } from "@/app/api/posts/route";
import { GET as getEventsRoute } from "@/app/api/events/route";
import type { MatrixItem } from "./fixtures";

export async function opens(viewer: ViewerContext, item: MatrixItem): Promise<boolean> {
  if (item.kind === "event") return (await requireViewableEvent(item.id, viewer)) !== null;
  return (await requireViewablePost(item.id, viewer)) !== null;
}

export async function pageCollection(pageId: string, viewer: ViewerContext): Promise<string[]> {
  const [posts, events] = await Promise.all([
    getPosts({ type: "PAGE", id: pageId }, viewer),
    getEvents({ type: "PAGE", id: pageId }, viewer),
  ]);
  return [...posts, ...events].map((item) => item.id).sort();
}

export async function profileCollection(userId: string, viewer: ViewerContext): Promise<string[]> {
  const [posts, events] = await Promise.all([
    getPosts({ type: "USER", id: userId }, viewer),
    getEvents({ type: "USER", id: userId }, viewer),
  ]);
  return [...posts, ...events].map((item) => item.id).sort();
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
  const [posts, events] = await Promise.all([
    prisma.post.findMany({ where: collectionOf({ type: "EXPLORE" }, viewer, {}), select: { id: true } }),
    prisma.event.findMany({ where: collectionOf({ type: "EXPLORE" }, viewer, {}, "event"), select: { id: true } }),
  ]);
  return { posts: posts.map((row) => row.id).sort(), events: events.map((row) => row.id).sort() };
}

async function idsFrom(response: Response): Promise<string[]> {
  const rows = await response.json() as { id: string }[];
  return rows.map((row) => row.id).sort();
}

export async function apiPostIds(query = ""): Promise<string[]> {
  const response = await getPostsRoute(new Request(`http://localhost/api/posts${query}`));
  return idsFrom(response);
}

export async function apiEventIds(query = ""): Promise<string[]> {
  const response = await getEventsRoute(new Request(`http://localhost/api/events${query}`));
  return idsFrom(response);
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
