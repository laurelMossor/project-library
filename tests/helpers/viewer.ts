import type { PermissionRole } from "@prisma/client";
import { pageViewer, personalViewer, UNAUTHED_VIEWER, type ViewerContext } from "@/lib/utils/server/visibility";

/** A viewer built on the same two constructors the server uses. */
export function makeViewer(partial: {
  userId?: string | null;
  actingPageId?: string | null;
  roles?: { pageId: string; role: PermissionRole | string }[];
  hostedEventIds?: string[];
} = {}): ViewerContext {
  if (!partial.userId) return UNAUTHED_VIEWER;
  if (partial.actingPageId) return pageViewer(partial.userId, partial.actingPageId);
  return personalViewer(partial.userId, partial.roles ?? [], partial.hostedEventIds ?? []);
}
