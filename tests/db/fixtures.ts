import { ContentVisibility, ProfileVisibility } from "@prisma/client";
import { prisma } from "@/lib/utils/server/prisma";

export type MatrixPlacement = "own" | "asPage" | "member" | "removed" | "lockedDraft";

export type MatrixItem = {
  id: string;
  kind: "post" | "event";
  placement: MatrixPlacement;
  visibility: ContentVisibility;
  status: "DRAFT" | "PUBLISHED";
  userId: string;
  pageId: string | null;
  asPageId: string | null;
  showOnAuthorProfile: boolean;
  parentPostId: string | null;
  eventId: string | null;
  title: string;
};

export type VisibilityWorld = {
  users: Record<"author" | "stranger" | "follower" | "pageFollower" | "member" | "editor" | "removed" | "host", { id: string }>;
  pages: Record<"page" | "locked" | "other", { id: string; profileVisibility: ProfileVisibility }>;
  items: MatrixItem[];
  /** Published listed post on the author's profile, and its reply ids. */
  replyParentId: string;
  /** Published followers-only event posted as the page, and its update ids. */
  updateParentId: string;
};

const WHEN = new Date("2026-06-01T18:00:00.000Z");

async function makeUser(handle: string) {
  return prisma.user.create({
    data: {
      email: `${handle}@example.com`,
      passwordHash: "test",
      handle,
      displayName: handle,
      contentVisibility: "LISTED",
      profileVisibility: "PUBLIC",
      emailVerified: new Date(),
      setupCompletedAt: new Date(),
    },
    select: { id: true },
  });
}

export async function seedVisibilityMatrix(): Promise<VisibilityWorld> {
  const [author, stranger, follower, pageFollower, member, editor, removed, host] = await Promise.all([
    makeUser("author"),
    makeUser("stranger"),
    makeUser("follower"),
    makeUser("pagefollower"),
    makeUser("member"),
    makeUser("editor"),
    makeUser("removed"),
    makeUser("host"),
  ]);

  const page = await prisma.page.create({
    data: {
      createdByUserId: editor.id,
      name: "Page",
      handle: "page",
      profileVisibility: "PUBLIC",
      contentVisibility: "LISTED",
      membershipPolicy: "INVITE_ONLY",
      allowMemberPosts: true,
    },
    select: { id: true, profileVisibility: true },
  });
  const locked = await prisma.page.create({
    data: {
      createdByUserId: author.id,
      name: "Locked",
      handle: "locked",
      profileVisibility: "PRIVATE",
      contentVisibility: "FOLLOWERS_ONLY",
      allowMemberPosts: false,
    },
    select: { id: true, profileVisibility: true },
  });
  const other = await prisma.page.create({
    data: {
      createdByUserId: editor.id,
      name: "Other",
      handle: "other",
      profileVisibility: "PUBLIC",
      contentVisibility: "LISTED",
    },
    select: { id: true, profileVisibility: true },
  });

  await prisma.permission.createMany({
    data: [
      { userId: author.id, resourceId: page.id, resourceType: "PAGE", role: "MEMBER" },
      { userId: member.id, resourceId: page.id, resourceType: "PAGE", role: "MEMBER" },
      { userId: editor.id, resourceId: page.id, resourceType: "PAGE", role: "EDITOR" },
      { userId: editor.id, resourceId: other.id, resourceType: "PAGE", role: "ADMIN" },
    ],
  });
  await prisma.follow.createMany({
    data: [
      { followerId: follower.id, followingUserId: author.id },
      { followerId: pageFollower.id, followingPageId: page.id },
    ],
  });

  const items: MatrixItem[] = [];
  const visibilities: ContentVisibility[] = ["LISTED", "UNLISTED", "FOLLOWERS_ONLY"];
  const statuses = ["PUBLISHED", "DRAFT"] as const;
  const placements: MatrixPlacement[] = ["own", "asPage", "member", "removed"];

  for (const kind of ["post", "event"] as const) {
    for (const placement of placements) {
      for (const visibility of visibilities) {
        for (const status of statuses) {
          const userId = placement === "removed" ? removed.id : author.id;
          const pageId = placement === "own" ? null : page.id;
          const asPageId = placement === "asPage" ? page.id : null;
          const showOnAuthorProfile = placement === "member" || placement === "removed";
          const title = `${kind} ${placement} ${visibility} ${status}`;
          const row = kind === "post"
            ? await prisma.post.create({
              data: { userId, pageId, asPageId, showOnAuthorProfile, title, content: title, status, contentVisibility: visibility },
              select: { id: true },
            })
            : await prisma.event.create({
              data: {
                userId, pageId, asPageId, showOnAuthorProfile, title, content: title, status, contentVisibility: visibility,
                eventDateTime: WHEN, location: "Portland",
              },
              select: { id: true },
            });
          items.push({
            id: row.id, kind, placement, visibility, status, userId, pageId, asPageId, showOnAuthorProfile,
            parentPostId: null, eventId: null, title,
          });
        }
      }
    }
  }

  const lockedDraft = await prisma.post.create({
    data: {
      userId: author.id,
      pageId: locked.id,
      asPageId: null,
      showOnAuthorProfile: true,
      title: "draft on locked page",
      content: "draft on locked page",
      status: "DRAFT",
      contentVisibility: "FOLLOWERS_ONLY",
    },
    select: { id: true },
  });
  items.push({
    id: lockedDraft.id,
    kind: "post",
    placement: "lockedDraft",
    visibility: "FOLLOWERS_ONLY",
    status: "DRAFT",
    userId: author.id,
    pageId: locked.id,
    asPageId: null,
    showOnAuthorProfile: true,
    parentPostId: null,
    eventId: null,
    title: "draft on locked page",
  });

  const replyParent = items.find((item) => item.kind === "post" && item.placement === "own" && item.visibility === "LISTED" && item.status === "PUBLISHED")!;
  const updateParent = items.find((item) => item.kind === "event" && item.placement === "asPage" && item.visibility === "FOLLOWERS_ONLY" && item.status === "PUBLISHED")!;

  for (const status of statuses) {
    const title = `reply ${status}`;
    const reply = await prisma.post.create({
      data: {
        userId: replyParent.userId,
        pageId: replyParent.pageId,
        asPageId: replyParent.asPageId,
        showOnAuthorProfile: replyParent.showOnAuthorProfile,
        parentPostId: replyParent.id,
        title,
        content: title,
        status,
        contentVisibility: replyParent.visibility,
      },
      select: { id: true },
    });
    items.push({
      ...replyParent,
      id: reply.id,
      placement: "own",
      status,
      title,
      parentPostId: replyParent.id,
    });

    const updateTitle = `update ${status}`;
    const update = await prisma.post.create({
      data: {
        userId: updateParent.userId,
        pageId: updateParent.pageId,
        asPageId: updateParent.asPageId,
        showOnAuthorProfile: updateParent.showOnAuthorProfile,
        eventId: updateParent.id,
        title: updateTitle,
        content: updateTitle,
        status,
        contentVisibility: updateParent.visibility,
      },
      select: { id: true },
    });
    items.push({
      id: update.id,
      kind: "post",
      placement: "asPage",
      visibility: updateParent.visibility,
      status,
      userId: updateParent.userId,
      pageId: updateParent.pageId,
      asPageId: updateParent.asPageId,
      showOnAuthorProfile: updateParent.showOnAuthorProfile,
      parentPostId: null,
      eventId: updateParent.id,
      title: updateTitle,
    });
  }

  await prisma.permission.create({
    data: { userId: host.id, resourceId: updateParent.id, resourceType: "EVENT", role: "ADMIN" },
  });

  return {
    users: { author, stranger, follower, pageFollower, member, editor, removed, host },
    pages: { page, locked, other },
    items,
    replyParentId: replyParent.id,
    updateParentId: updateParent.id,
  };
}
