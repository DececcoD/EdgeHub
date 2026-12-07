/**
 * Primary sync path from Clerk identity -> our local `users` row (Section
 * 7.1/8.1). lib/auth/providers/clerk.ts has a defensive fallback for the
 * window before this fires, but this is the path that should normally
 * create/update the local profile - Clerk's own guidance is that
 * middleware must NOT protect this route (it can't carry a session).
 */
import { verifyWebhook } from "@clerk/nextjs/webhooks";
import type { NextRequest } from "next/server";
import { prisma } from "@/lib/db/prisma";
import { createFromClerkUser } from "@/lib/db/user-profile";
import { captureException, captureMessage } from "@/lib/observability/capture";
import { recordAuditLog } from "@/lib/audit/log";
import { deleteUserData } from "@/lib/db/account";
import { carryExclusionBeforeDeletion } from "@/lib/rg/break-service";

export async function POST(request: NextRequest) {
  let event;
  try {
    event = await verifyWebhook(request);
  } catch (error) {
    captureException(error, { route: "webhooks/clerk", stage: "verify" });
    return new Response("Webhook verification failed", { status: 400 });
  }

  try {
    if (event.type === "user.created") {
      const primaryEmail =
        event.data.email_addresses.find((e) => e.id === event.data.primary_email_address_id)?.email_address ??
        event.data.email_addresses[0]?.email_address;
      if (!primaryEmail) {
        captureMessage("Clerk user.created webhook had no email address - skipping local sync", { clerkUserId: event.data.id });
        return new Response("No email address on user", { status: 200 }); // 2xx: don't ask Clerk to retry a payload that will never have an email
      }
      const created = await createFromClerkUser({ clerkUserId: event.data.id, email: primaryEmail });
      // PRD Section 12.2: audit logging is a required security control.
      await recordAuditLog(prisma, {
        actorType: "system",
        actorId: created.userId,
        action: "user_created",
        objectType: "user",
        objectId: created.userId,
        after: { email: primaryEmail }
      });
    }

    if (event.type === "user.updated") {
      const primaryEmail =
        event.data.email_addresses.find((e) => e.id === event.data.primary_email_address_id)?.email_address ??
        event.data.email_addresses[0]?.email_address;
      if (primaryEmail) {
        const existing = await prisma.user.findFirst({ where: { clerkUserId: event.data.id } });
        await prisma.user.updateMany({ where: { clerkUserId: event.data.id }, data: { email: primaryEmail } });
        if (existing && existing.email !== primaryEmail) {
          await recordAuditLog(prisma, {
            actorType: "system",
            actorId: existing.id,
            action: "user_updated",
            objectType: "user",
            objectId: existing.id,
            before: { email: existing.email },
            after: { email: primaryEmail }
          });
        }
      }
    }

    // user.deleted (responsible-gambling stage B, audit M15.03): the founder
    // approved hard deletion at the user's request (2026-12-06). This covers a
    // user deleting their account from Clerk's own profile screen; deleting
    // from EdgeHub's Account page removes the local data first, so by the time
    // this arrives there is nothing left and it does nothing. A live Stripe
    // subscription is left in place and flagged instead: deleting the row
    // would leave a subscription billing nobody we can find.
    if (event.type === "user.deleted" && event.data.id) {
      const local = await prisma.user.findUnique({ where: { clerkUserId: event.data.id }, select: { id: true, email: true, subscription: { select: { status: true, stripeSubscriptionId: true } } } });
      if (local) {
        const sub = local.subscription;
        if (sub?.stripeSubscriptionId && ["active", "trialing", "past_due", "unpaid"].includes(sub.status)) {
          captureMessage("Clerk user.deleted for an account with a live Stripe subscription - local data kept for manual handling", { userId: local.id });
        } else {
          // Stage D: a self-excluded user's email hash is kept first (founder decision 2026-12-06); if it can't be, keep everything.
          const carry = await carryExclusionBeforeDeletion(local.id, local.email);
          if (carry.ok) await deleteUserData(local.id);
          else captureMessage("Clerk user.deleted for a self-excluded account, but the exclusion could not be kept - local data kept", { userId: local.id });
        }
      }
    }

    return new Response("OK", { status: 200 });
  } catch (error) {
    captureException(error, { route: "webhooks/clerk", stage: "handle", eventType: event.type });
    // 500 tells Clerk to retry - correct here since this is our bug, not a
    // malformed payload.
    return new Response("Internal error", { status: 500 });
  }
}
