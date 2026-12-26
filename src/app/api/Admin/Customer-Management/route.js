import { NextResponse } from "next/server";
import { count, desc, inArray, sql } from "drizzle-orm";
import { connectDB } from "@/lib/db";
import { customers, users, orders, orderItems } from "@/db/schema";
import { verifyAdminFromRequest } from "@/lib/adminAuth";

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

        const [{ value: totalCustomersRaw }] = await db.select({ value: count() }).from(customers);
        const totalCustomers = Number(totalCustomersRaw || 0);

        const customerRows = await db
            .select()
            .from(customers)
            .orderBy(desc(customers.created_at))
            .limit(limit)
            .offset(offset);

        const userIds = [...new Set(customerRows.map((c) => c.user_id).filter(Boolean))];
        const customerIds = customerRows.map((c) => c.id);

        const userRows = userIds.length > 0
            ? await db
                .select({
                    id: users.id,
                    firstName: users.firstName,
                    lastName: users.lastName,
                    email: users.email,
                    phone: users.phone,
                    is_active: users.is_active,
                    is_verified: users.is_verified,
                })
                .from(users)
                .where(inArray(users.id, userIds))
            : [];
        const usersMap = Object.fromEntries(userRows.map((u) => [u.id, u]));

        const orderRows = customerIds.length > 0
            ? await db
                .select({
                    id: orders.id,
                    customer_id: orders.customer_id,
                    order_date: orders.order_date,
                    payment_method: orders.payment_method,
                    is_paid: orders.is_paid,
                    status: orders.status,
                    created_at: orders.created_at,
                })
                .from(orders)
                .where(inArray(orders.customer_id, customerIds))
                .orderBy(desc(orders.created_at))
            : [];

        const ordersMap = {};
        for (const o of orderRows) {
            if (!ordersMap[o.customer_id]) ordersMap[o.customer_id] = [];
            ordersMap[o.customer_id].push(o);
        }

        const orderIds = orderRows.map((o) => o.id);
        const orderTotals = orderIds.length > 0
            ? await db
                .select({
                    order_id: orderItems.order_id,
                    total: sql`COALESCE(SUM(${orderItems.price} * ${orderItems.quantity}), 0)::float8`,
                    item_count: sql`COALESCE(SUM(${orderItems.quantity}), 0)::int`,
                })
                .from(orderItems)
                .where(inArray(orderItems.order_id, orderIds))
                .groupBy(orderItems.order_id)
            : [];

        const orderTotalsMap = Object.fromEntries(
            orderTotals.map((ot) => [ot.order_id, { total: Number(ot.total), item_count: Number(ot.item_count) }])
        );

        const data = customerRows.map((c) => {
            const user = c.user_id ? usersMap[c.user_id] : null;
            const cOrders = ordersMap[c.id] || [];

            const orderList = cOrders.map((o) => {
                const totals = orderTotalsMap[o.id] || { total: 0, item_count: 0 };
                return {
                    id: o.id,
                    order_date: o.order_date,
                    payment_method: o.payment_method,
                    is_paid: o.is_paid,
                    status: o.status,
                    created_at: o.created_at,
                    total_spent: totals.total,
                    item_count: totals.item_count,
                    items: [],
                };
            });

            return {
                id: c.id,
                customer_name: c.customer_name,
                location: c.location,
                created_at: c.created_at,
                user: user ? {
                    id: user.id,
                    firstName: user.firstName,
                    lastName: user.lastName,
                    email: user.email,
                    phone: user.phone,
                    is_active: user.is_active,
                    is_verified: user.is_verified,
                } : null,
                orders: orderList,
            };
        });

        return NextResponse.json({
            success: true,
            data,
            pagination: {
                totalCustomers,
                totalPages: Math.ceil(totalCustomers / limit),
                currentPage: page,
                limit
            }
        }, { status: 200 });
    } catch (error) {
        console.error("Error Getting Customers Data:", error);
        return NextResponse.json({ message: "Error In Backend API Call" }, { status: 500 });
    }
}
