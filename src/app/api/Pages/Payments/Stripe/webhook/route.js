import { NextResponse } from "next/server";
import Stripe from "stripe";
import { and, eq, sql } from "drizzle-orm";
import { connectDB } from "@/lib/db";
import { processOrderSuccess } from "@/lib/orderUtils";
import { webhookEvents } from "@/db/schema";
import { isUniqueViolation } from "@/lib/validators";

export async function POST(req) {
  const secretKey = process.env.STRIPE_SECRET_KEY;
  const webhookSecret = process.env.STRIPE_WEBHOOK_SECRET;

  if (!secretKey || !webhookSecret) {
    console.error("[Stripe Webhook] STRIPE_SECRET_KEY or STRIPE_WEBHOOK_SECRET is not configured.");
    return NextResponse.json({ error: "Webhook not configured" }, { status: 500 });
  }

  const stripe = new Stripe(secretKey);
  const body = await req.text();
  const sig = req.headers.get("stripe-signature");

  let event;
  try {
    event = stripe.webhooks.constructEvent(body, sig, webhookSecret);
  } catch (err) {
    console.error("Stripe Webhook Signature Verification Failed:", err.message);
    return NextResponse.json({ error: "Webhook signature verification failed" }, { status: 400 });
  }

  const db = await connectDB();

  // 1. Durable Webhook Deduplication (unique index: provider + event_id)
  try {
    const [existingEvent] = await db
      .select()
      .from(webhookEvents)
      .where(and(eq(webhookEvents.provider, 'stripe'), eq(webhookEvents.event_id, event.id)))
      .limit(1);

    if (
      existingEvent &&
      (existingEvent.processing_status === 'PROCESSED' || existingEvent.processing_status === 'PROCESSING')
    ) {
      console.log(`[Stripe Webhook] Duplicate event ${event.id} already received. Acknowledging immediately.`);
      return NextResponse.json({ received: true });
    }

    if (!existingEvent) {
      await db.insert(webhookEvents).values({
        provider: 'stripe',
        event_id: event.id,
        event_type: event.type,
        processing_status: 'PROCESSING',
        attempt_count: 1,
      });
    } else {
      await db
        .update(webhookEvents)
        .set({
          processing_status: 'PROCESSING',
          attempt_count: sql`${webhookEvents.attempt_count} + 1`,
          updated_at: new Date(),
        })
        .where(eq(webhookEvents.id, existingEvent.id));
    }
  } catch (dupErr) {
    if (isUniqueViolation(dupErr)) {
      console.log(`[Stripe Webhook] Caught concurrent event ${event.id}. Acknowledging.`);
      return NextResponse.json({ received: true });
    }
    throw dupErr;
  }

  // 2. Handle payment_intent.succeeded
  if (event.type === "payment_intent.succeeded") {
    const paymentIntent = event.data.object;
    const { userId, specificItem: specificItemStr, checkout_id } = paymentIntent.metadata || {};

    if (userId) {
      try {
        let specificItem = null;
        if (specificItemStr && specificItemStr !== "null") {
          try {
            specificItem = JSON.parse(specificItemStr);
          } catch {}
        }

        const receipt_url = paymentIntent.charges?.data?.[0]?.receipt_url || `https://dashboard.stripe.com/payments/${paymentIntent.id}`;

        await processOrderSuccess(userId, {
          provider: "stripe",
          payment_method: "Stripe",
          payment_id: paymentIntent.id,
          checkout_id: checkout_id || null,
          receipt_url,
          specificItem,
          amount_paise: paymentIntent.amount,
          currency: paymentIntent.currency.toUpperCase()
        });

        await db
          .update(webhookEvents)
          .set({ processing_status: 'PROCESSED', processed_at: new Date(), last_error: null, updated_at: new Date() })
          .where(and(eq(webhookEvents.provider, 'stripe'), eq(webhookEvents.event_id, event.id)));
      } catch (error) {
        console.error("Failed to process order in Stripe Webhook:", error.message);
        await db
          .update(webhookEvents)
          .set({ processing_status: 'FAILED', last_error: error.message, updated_at: new Date() })
          .where(and(eq(webhookEvents.provider, 'stripe'), eq(webhookEvents.event_id, event.id)));
      }
    } else {
      console.warn("Stripe Webhook: Received payment without userId in metadata.");
      await db
        .update(webhookEvents)
        .set({ processing_status: 'IGNORED', last_error: 'Missing userId in metadata', updated_at: new Date() })
        .where(and(eq(webhookEvents.provider, 'stripe'), eq(webhookEvents.event_id, event.id)));
    }
  }

  return NextResponse.json({ received: true });
}
