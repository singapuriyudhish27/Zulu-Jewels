import { NextResponse } from "next/server";
import crypto from "crypto";
import { and, eq, sql } from "drizzle-orm";
import { connectDB } from "@/lib/db";
import { processOrderSuccess } from "@/lib/orderUtils";
import { webhookEvents } from "@/db/schema";
import { isUniqueViolation } from "@/lib/validators";

export async function POST(req) {
    const webhookSecret = process.env.RAZORPAY_WEBHOOK_SECRET;

    if (!webhookSecret) {
        console.error("[Razorpay Webhook] RAZORPAY_WEBHOOK_SECRET is not configured");
        return NextResponse.json({ error: "Webhook not configured" }, { status: 500 });
    }

    const body = await req.text();
    const signature = req.headers.get("x-razorpay-signature");

    if (!signature) {
        return NextResponse.json({ error: "Missing signature header" }, { status: 400 });
    }

    const expectedSignature = crypto
        .createHmac("sha256", webhookSecret)
        .update(body)
        .digest("hex");

    if (expectedSignature !== signature) {
        console.error("[Razorpay Webhook] Signature verification failed");
        return NextResponse.json({ error: "Invalid webhook signature" }, { status: 400 });
    }

    let payload;
    try {
        payload = JSON.parse(body);
    } catch {
        return NextResponse.json({ error: "Invalid JSON body" }, { status: 400 });
    }

    const eventId = payload.event_id || payload.payload?.payment?.entity?.id || `rzp_evt_${Date.now()}`;
    const eventType = payload.event;

    const db = await connectDB();

    try {
        const [existingEvent] = await db
            .select()
            .from(webhookEvents)
            .where(and(eq(webhookEvents.provider, 'razorpay'), eq(webhookEvents.event_id, eventId)))
            .limit(1);

        if (
            existingEvent &&
            (existingEvent.processing_status === 'PROCESSED' || existingEvent.processing_status === 'PROCESSING')
        ) {
            console.log(`[Razorpay Webhook] Duplicate event ${eventId} already handled. Acknowledging.`);
            return NextResponse.json({ status: "ok" });
        }

        if (!existingEvent) {
            await db.insert(webhookEvents).values({
                provider: 'razorpay',
                event_id: eventId,
                event_type: eventType,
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
            console.log(`[Razorpay Webhook] Concurrent duplicate event ${eventId}. Acknowledging.`);
            return NextResponse.json({ status: "ok" });
        }
        throw dupErr;
    }

    if (eventType === "payment.captured" || eventType === "order.paid") {
        const payment = payload.payload?.payment?.entity;
        if (payment && payment.status === 'captured') {
            const userId = payment.notes?.userId;
            const checkoutId = payment.notes?.checkout_id;

            if (userId) {
                try {
                    await processOrderSuccess(userId, {
                        provider: "razorpay",
                        payment_method: "RazorPay",
                        payment_id: payment.id,
                        checkout_id: checkoutId || null,
                        receipt_url: `https://dashboard.razorpay.com/app/payments/${payment.id}`,
                        amount_paise: payment.amount,
                        currency: payment.currency.toUpperCase()
                    });

                    await db
                        .update(webhookEvents)
                        .set({ processing_status: 'PROCESSED', processed_at: new Date(), last_error: null, updated_at: new Date() })
                        .where(and(eq(webhookEvents.provider, 'razorpay'), eq(webhookEvents.event_id, eventId)));
                } catch (procErr) {
                    console.error("[Razorpay Webhook] Order fulfillment error:", procErr.message);
                    await db
                        .update(webhookEvents)
                        .set({ processing_status: 'FAILED', last_error: procErr.message, updated_at: new Date() })
                        .where(and(eq(webhookEvents.provider, 'razorpay'), eq(webhookEvents.event_id, eventId)));
                }
            } else {
                console.warn("[Razorpay Webhook] Received captured payment without userId in notes");
            }
        }
    }

    return NextResponse.json({ status: "ok" });
}
