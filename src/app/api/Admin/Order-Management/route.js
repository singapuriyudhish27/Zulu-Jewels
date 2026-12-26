export const dynamic = 'force-dynamic';

import { NextResponse } from "next/server";
import { asc, count, desc, eq, inArray, ne, sql } from "drizzle-orm";
import { connectDB } from "@/lib/db";
import {
    orders,
    orderItems,
    customers,
    users,
    products,
    categories,
    productVariants,
    inventoryJournals,
    orderSideEffects,
} from "@/db/schema";
import { verifyAdminFromRequest } from "@/lib/adminAuth";
import { isValidId } from "@/lib/validators";
import { dispatchOutboxJob } from "@/lib/orderOutbox";
import Stripe from "stripe";
import Razorpay from "razorpay";

const STATUS_EMAIL_MAP = {
    Shipped: 'order_shipped',
    Delivered: 'order_delivered',
    Cancelled: 'order_cancelled',
};

export async function GET(req) {
    const auth = await verifyAdminFromRequest(req);
    if (!auth.ok) {
        return NextResponse.json({ message: auth.message }, { status: auth.status });
    }
    try {
        const db = await connectDB();

        const url = new URL(req.url);
        const page = Math.max(parseInt(url.searchParams.get("page") || "1", 10), 1);
        const limit = Math.min(Math.max(parseInt(url.searchParams.get("limit") || "20", 10), 1), 100);
        const offset = (page - 1) * limit;

        const [{ value: totalOrdersRaw }] = await db.select({ value: count() }).from(orders);
        const totalOrders = Number(totalOrdersRaw || 0);

        const orderRows = await db
            .select({
                id: orders.id,
                customer_id: orders.customer_id,
                order_date: orders.order_date,
                payment_method: orders.payment_method,
                is_paid: orders.is_paid,
                status: orders.status,
                created_at: orders.created_at,
                is_refunded: orders.is_refunded,
                shipping_partner: orders.shipping_partner,
                tracking_url: orders.tracking_url,
                expected_delivery_date: orders.expected_delivery_date,
                delivery_received: orders.delivery_received,
                delivery_remarks: orders.delivery_remarks,
                delivery_feedback: orders.delivery_feedback,
                delivery_confirmed_at: orders.delivery_confirmed_at,
                receipt_url: orders.receipt_url,
                shipping_address: orders.shipping_address,
            })
            .from(orders)
            .orderBy(desc(orders.created_at))
            .limit(limit)
            .offset(offset);

        const customerIds = [...new Set(orderRows.map((o) => o.customer_id).filter(Boolean))];

        const customerRows = customerIds.length > 0
            ? await db
                .select({
                    id: customers.id,
                    user_id: customers.user_id,
                    customer_name: customers.customer_name,
                    location: customers.location,
                })
                .from(customers)
                .where(inArray(customers.id, customerIds))
            : [];
        const customersMap = Object.fromEntries(customerRows.map((c) => [c.id, c]));

        const userIds = [...new Set(customerRows.map((c) => c.user_id).filter(Boolean))];
        const userRows = userIds.length > 0
            ? await db
                .select({
                    id: users.id,
                    firstName: users.firstName,
                    lastName: users.lastName,
                    email: users.email,
                    phone: users.phone,
                })
                .from(users)
                .where(inArray(users.id, userIds))
            : [];
        const usersMap = Object.fromEntries(userRows.map((u) => [u.id, u]));

        const orderIds = orderRows.map((o) => o.id);
        const itemRows = orderIds.length > 0
            ? await db
                .select({
                    id: orderItems.id,
                    order_id: orderItems.order_id,
                    product_id: orderItems.product_id,
                    variant_id: orderItems.variant_id,
                    quantity: orderItems.quantity,
                    price: orderItems.price,
                })
                .from(orderItems)
                .where(inArray(orderItems.order_id, orderIds))
                .orderBy(asc(orderItems.created_at))
            : [];

        const productIds = [...new Set(itemRows.map((oi) => oi.product_id).filter(Boolean))];
        const productRows = productIds.length > 0
            ? await db
                .select({
                    id: products.id,
                    name: products.name,
                    price: products.price,
                    category_id: products.category_id,
                })
                .from(products)
                .where(inArray(products.id, productIds))
            : [];
        const productsMap = Object.fromEntries(productRows.map((p) => [p.id, p]));

        const categoryIds = [...new Set(productRows.map((p) => p.category_id).filter(Boolean))];
        const categoryRows = categoryIds.length > 0
            ? await db
                .select({ id: categories.id, name: categories.name })
                .from(categories)
                .where(inArray(categories.id, categoryIds))
            : [];
        const categoriesMap = Object.fromEntries(
            categoryRows.map((cat) => [cat.id, { id: cat.id, name: cat.name }])
        );

        const variantIds = [...new Set(itemRows.map((oi) => oi.variant_id).filter(Boolean))];
        const variantRows = variantIds.length > 0
            ? await db
                .select({ id: productVariants.id, material: productVariants.material })
                .from(productVariants)
                .where(inArray(productVariants.id, variantIds))
            : [];
        const variantsMap = Object.fromEntries(variantRows.map((v) => [v.id, v.material]));

        const orderItemsMap = {};
        for (const oi of itemRows) {
            if (!orderItemsMap[oi.order_id]) {
                orderItemsMap[oi.order_id] = [];
            }

            const product = oi.product_id ? productsMap[oi.product_id] : null;
            const category = product?.category_id ? categoriesMap[product.category_id] : null;
            const variant_material = oi.variant_id ? variantsMap[oi.variant_id] : null;

            orderItemsMap[oi.order_id].push({
                order_item_id: oi.id,
                product_id: product?.id || null,
                product_name: product?.name || null,
                product_price: product?.price || null,
                quantity: oi.quantity,
                item_price: oi.price,
                category,
                variant_id: oi.variant_id || null,
                variant_material,
            });
        }

        const recentOrders = orderRows.map((o) => {
            const customer = o.customer_id ? customersMap[o.customer_id] : null;
            const user = customer?.user_id ? usersMap[customer.user_id] : null;
            const items = orderItemsMap[o.id] || [];

            return {
                order_id: o.id,
                order_date: o.order_date,
                payment_method: o.payment_method,
                shipping_address: o.shipping_address,
                is_paid: o.is_paid,
                receipt_url: o.receipt_url,
                order_status: o.status,
                order_created_at: o.created_at,
                shipping_partner: o.shipping_partner || null,
                tracking_url: o.tracking_url || null,
                expected_delivery_date: o.expected_delivery_date || null,
                delivery_received: o.delivery_received !== undefined ? o.delivery_received : null,
                delivery_remarks: o.delivery_remarks || null,
                delivery_feedback: o.delivery_feedback || null,
                delivery_confirmed_at: o.delivery_confirmed_at || null,
                is_refunded: Boolean(o.is_refunded),
                customer: customer ? {
                    id: customer.id,
                    customer_name: customer.customer_name,
                    location: customer.location,
                } : { id: null, customer_name: null, location: null },
                user: user ? {
                    id: user.id,
                    firstName: user.firstName,
                    lastName: user.lastName,
                    email: user.email,
                    phone: user.phone,
                } : { id: null, firstName: null, lastName: null, email: null, phone: null },
                items,
            };
        });

        return NextResponse.json({
            success: true,
            data: { recent_orders: recentOrders },
            pagination: {
                totalOrders,
                totalPages: Math.ceil(totalOrders / limit),
                currentPage: page,
                limit
            }
        }, { status: 200 });
    } catch (error) {
        console.error("Error Getting Orders Data:", error);
        return NextResponse.json({ message: "Error In Backend API Call" }, { status: 500 });
    }
}

export async function PUT(request) {
    const auth = await verifyAdminFromRequest(request);
    if (!auth.ok) {
        return NextResponse.json({ message: auth.message }, { status: auth.status });
    }
    try {
        const db = await connectDB();
        const body = await request.json();

        const {
            order_id,
            status,
            is_paid,
            shipping_address,
            receipt_url,
            payment_method,
            shipping_partner,
            tracking_url,
            expected_delivery_date,
            is_refunded
        } = body;

        if (!order_id) {
            return NextResponse.json({ success: false, message: "Order ID is required" }, { status: 400 });
        }

        if (!isValidId(order_id)) {
            return NextResponse.json({ success: false, message: "Invalid Order ID format" }, { status: 400 });
        }

        const updateFields = {};
        if (status !== undefined) updateFields.status = status;
        if (is_paid !== undefined) updateFields.is_paid = is_paid;
        if (shipping_address !== undefined) updateFields.shipping_address = shipping_address;
        if (receipt_url !== undefined) updateFields.receipt_url = receipt_url;
        if (payment_method !== undefined) updateFields.payment_method = payment_method;
        if (shipping_partner !== undefined) updateFields.shipping_partner = shipping_partner;
        if (tracking_url !== undefined) updateFields.tracking_url = tracking_url;
        if (expected_delivery_date !== undefined) {
            updateFields.expected_delivery_date = expected_delivery_date ? new Date(expected_delivery_date) : null;
        }
        if (is_refunded !== undefined) updateFields.is_refunded = is_refunded;

        if (Object.keys(updateFields).length === 0) {
            return NextResponse.json({ success: false, message: "No fields provided to update." }, { status: 400 });
        }

        const [currentOrder] = await db.select().from(orders).where(eq(orders.id, order_id)).limit(1);
        if (!currentOrder) {
            return NextResponse.json({ success: false, message: "Order not found." }, { status: 404 });
        }

        if (status && status !== currentOrder.status) {
            const LEGAL_TRANSITIONS = {
                'Pending': ['Paid', 'Cancelled'],
                'Paid': ['Processing', 'Cancelled', 'RefundPending'],
                'Processing': ['Shipped', 'Cancelled', 'RefundPending'],
                'Shipped': ['Delivered'],
                'Delivered': [],
                'Cancelled': [],
                'RefundPending': ['Refunded', 'Cancelled'],
                'Refunded': []
            };

            const allowed = LEGAL_TRANSITIONS[currentOrder.status] || [];
            if (!allowed.includes(status)) {
                return NextResponse.json({
                    success: false,
                    message: `Illegal order transition from "${currentOrder.status}" to "${status}"`
                }, { status: 400 });
            }
        }

        // Atomic order status update + exact-once stock restoration inside a DB transaction
        let didCancel = false;
        if (status === 'Cancelled') {
            didCancel = await db.transaction(async (tx) => {
                const flipped = await tx
                    .update(orders)
                    .set(updateFields)
                    .where(sql`${orders.id} = ${order_id}::uuid AND ${orders.status} <> 'Cancelled'`)
                    .returning({ id: orders.id });

                if (flipped.length === 0) {
                    await tx.update(orders).set(updateFields).where(eq(orders.id, order_id));
                    return false;
                }

                const cancelOpId = `inv_cancel_${order_id}`;
                const [journalRecord] = await tx
                    .insert(inventoryJournals)
                    .values({
                        operation_id: cancelOpId,
                        checkout_id: currentOrder.checkout_id || `chk_${order_id}`,
                        status: 'APPLYING',
                    })
                    .onConflictDoNothing({ target: inventoryJournals.operation_id })
                    .returning();

                const shouldRestore =
                    journalRecord ||
                    (await tx
                        .select({ status: inventoryJournals.status })
                        .from(inventoryJournals)
                        .where(eq(inventoryJournals.operation_id, cancelOpId))
                        .limit(1))[0]?.status !== 'ROLLED_BACK';

                if (shouldRestore) {
                    const items = await tx
                        .select()
                        .from(orderItems)
                        .where(eq(orderItems.order_id, order_id));

                    for (const item of items) {
                        if (item.variant_id && item.quantity > 0) {
                            await tx
                                .update(productVariants)
                                .set({ stock: sql`${productVariants.stock} + ${item.quantity}` })
                                .where(eq(productVariants.id, item.variant_id));
                        }
                    }

                    await tx
                        .update(inventoryJournals)
                        .set({ status: 'ROLLED_BACK', updated_at: new Date() })
                        .where(eq(inventoryJournals.operation_id, cancelOpId));
                }

                return true;
            });
        } else {
            await db.update(orders).set(updateFields).where(eq(orders.id, order_id));
        }

        // External provider refunds stay OUTSIDE the DB transaction (no locks held over network I/O)
        if (didCancel && currentOrder.is_paid && currentOrder.refund_status !== 'REFUNDED') {
            const refundAmountPaise = currentOrder.total_paise || 0;
            const refundOpId = `ref_${order_id}_cancel`;

            if (currentOrder.provider === 'stripe' && currentOrder.payment_id && process.env.STRIPE_SECRET_KEY) {
                try {
                    const stripe = new Stripe(process.env.STRIPE_SECRET_KEY);
                    const refund = await stripe.refunds.create(
                        { payment_intent: currentOrder.payment_id },
                        { idempotencyKey: refundOpId }
                    );

                    await db
                        .update(orders)
                        .set({
                            is_refunded: true,
                            refund_status: 'REFUNDED',
                            refund_id: refund.id,
                            refund_amount_paise: refundAmountPaise,
                        })
                        .where(eq(orders.id, order_id));
                } catch (refErr) {
                    console.error("[OrderManagement] Stripe refund error:", refErr.message);
                    await db.update(orders).set({ refund_status: 'REFUND_FAILED' }).where(eq(orders.id, order_id));
                }
            } else if (
                currentOrder.provider === 'razorpay' &&
                currentOrder.payment_id &&
                process.env.RAZORPAY_KEY_ID &&
                process.env.RAZORPAY_KEY_SECRET
            ) {
                try {
                    const razorPay = new Razorpay({
                        key_id: process.env.RAZORPAY_KEY_ID,
                        key_secret: process.env.RAZORPAY_KEY_SECRET,
                    });
                    const receiptId = refundOpId.slice(-40);

                    let existingRefund = null;
                    try {
                        const pastRefunds = await razorPay.payments.fetchRefunds(currentOrder.payment_id);
                        if (pastRefunds?.items?.length > 0) {
                            existingRefund = pastRefunds.items.find(
                                (r) => r.receipt === receiptId || r.notes?.refundOpId === refundOpId
                            );
                        }
                    } catch (fetchRefErr) {
                        console.warn('[OrderManagement] Razorpay fetchRefunds pre-check note:', fetchRefErr.message);
                    }

                    let refund = existingRefund;
                    if (!refund) {
                        refund = await razorPay.payments.refund(currentOrder.payment_id, {
                            receipt: receiptId,
                            notes: { refundOpId }
                        });
                    }

                    await db
                        .update(orders)
                        .set({
                            is_refunded: true,
                            refund_status: 'REFUNDED',
                            refund_id: refund.id,
                            refund_amount_paise: refundAmountPaise,
                        })
                        .where(eq(orders.id, order_id));
                } catch (refErr) {
                    console.error("[OrderManagement] Razorpay refund error:", refErr.message);
                    await db.update(orders).set({ refund_status: 'REFUND_FAILED' }).where(eq(orders.id, order_id));
                }
            }
        }

        const [updatedOrder] = await db.select().from(orders).where(eq(orders.id, order_id)).limit(1);

        const emailType = STATUS_EMAIL_MAP[status] || (is_refunded === true ? 'order_refunded' : null);
        if (emailType) {
            const outboxKey = `email_${emailType}_${order_id}_${status || 'refund'}`;
            await db
                .insert(orderSideEffects)
                .values({
                    operation_key: outboxKey,
                    type: emailType,
                    order_id,
                    status: 'PENDING',
                    next_attempt_at: new Date(),
                })
                .onConflictDoNothing({ target: orderSideEffects.operation_key });

            dispatchOutboxJob().catch((err) =>
                console.error('[OrderManagement] Outbox dispatch error:', err.message)
            );
        }

        return NextResponse.json({
            success: true,
            message: "Order updated successfully",
            data: updatedOrder
        }, { status: 200 });
    } catch (error) {
        console.error("Error Editing Orders:", error);
        return NextResponse.json({ message: error.message || "Error In Backend API Call" }, { status: 500 });
    }
}

export async function DELETE(request) {
    const auth = await verifyAdminFromRequest(request);
    if (!auth.ok) {
        return NextResponse.json({ message: auth.message }, { status: auth.status });
    }
    try {
        const db = await connectDB();
        const body = await request.json();
        const { order_id } = body;

        if (!order_id) {
            return NextResponse.json({ success: false, message: "Order ID is required." }, { status: 400 });
        }

        if (!isValidId(order_id)) {
            return NextResponse.json({ success: false, message: "Invalid Order ID format" }, { status: 400 });
        }

        const [order] = await db.select().from(orders).where(eq(orders.id, order_id)).limit(1);

        if (!order) {
            return NextResponse.json({ success: false, message: "Order not found." }, { status: 404 });
        }

        if (order.status !== 'Cancelled') {
            return NextResponse.json(
                { success: false, message: "Only Cancelled orders can be deleted." },
                { status: 403 }
            );
        }

        await db.transaction(async (tx) => {
            await tx.delete(orderItems).where(eq(orderItems.order_id, order_id));
            await tx.delete(orders).where(eq(orders.id, order_id));
        });

        return NextResponse.json({ success: true, message: "Order deleted successfully." }, { status: 200 });
    } catch (error) {
        console.error("Error Deleting Order:", error);
        return NextResponse.json({ success: false, message: "Error In Backend API Call" }, { status: 500 });
    }
}
