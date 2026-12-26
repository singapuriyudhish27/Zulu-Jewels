import { NextResponse } from "next/server";
import { eq, inArray } from "drizzle-orm";
import { connectDB } from "@/lib/db";
import { orders, orderItems, products, customers } from "@/db/schema";
import { isValidId } from "@/lib/validators";
import { cookies } from "next/headers";
import jwt from "jsonwebtoken";

async function getUserFromCookie() {
    const cookieStore = await cookies();
    const cookie = cookieStore.get("zulu_jewels")?.value;
    if (!cookie) return null;
    try {
        return jwt.verify(cookie, process.env.JWT_SECRET);
    } catch {
        return null;
    }
}

export async function GET(request) {
    try {
        const user = await getUserFromCookie();
        if (!user) {
            return NextResponse.json({ success: false, message: "Unauthorized. Please login first." }, { status: 401 });
        }

        const db = await connectDB();
        const { searchParams } = new URL(request.url);
        const orderId = searchParams.get("orderId");

        if (!isValidId(orderId)) {
            return NextResponse.json({ success: false, message: "Invalid or missing Order ID" }, { status: 400 });
        }

        const [order] = await db.select().from(orders).where(eq(orders.id, orderId)).limit(1);
        if (!order) {
            return NextResponse.json({ success: false, message: "Order not found" }, { status: 404 });
        }

        const isAdmin = user.role === 'admin';
        const [customer] = await db
            .select()
            .from(customers)
            .where(eq(customers.user_id, user.userId))
            .limit(1);

        const isOwner = customer && String(order.customer_id) === String(customer.id);
        if (!isAdmin && !isOwner) {
            return NextResponse.json({ success: false, message: "Forbidden: You do not have permission to view this order" }, { status: 403 });
        }

        const items = await db.select().from(orderItems).where(eq(orderItems.order_id, order.id));
        const productIds = [...new Set(items.map((i) => i.product_id).filter(Boolean))];
        const productRows = productIds.length > 0
            ? await db.select({ id: products.id, name: products.name }).from(products).where(inArray(products.id, productIds))
            : [];
        const productMap = new Map(productRows.map((p) => [p.id, p]));

        const itemsWithDetails = items.map((item) => ({
            product_name: productMap.get(item.product_id)?.name || "Premium Jewelry Item",
            quantity: item.quantity,
            price: item.price
        }));

        return NextResponse.json({
            success: true,
            data: {
                order_id: order.id,
                order_date: order.order_date || order.created_at,
                shipping_address: order.shipping_address,
                shipping_partner: order.shipping_partner,
                status: order.status,
                delivery_received: order.delivery_received,
                delivery_remarks: order.delivery_remarks,
                delivery_feedback: order.delivery_feedback,
                items: itemsWithDetails
            }
        }, { status: 200 });
    } catch (error) {
        console.error("Error in Delivery Confirmation GET:", error);
        return NextResponse.json({ success: false, message: "Internal server error" }, { status: 500 });
    }
}

export async function POST(request) {
    try {
        const user = await getUserFromCookie();
        if (!user) {
            return NextResponse.json({ success: false, message: "Unauthorized. Please login first." }, { status: 401 });
        }

        const db = await connectDB();
        const body = await request.json();
        const { orderId, received, remarks, feedback } = body;

        if (!isValidId(orderId)) {
            return NextResponse.json({ success: false, message: "Invalid or missing Order ID" }, { status: 400 });
        }

        if (received === undefined || received === null) {
            return NextResponse.json({ success: false, message: "Receipt confirmation is required" }, { status: 400 });
        }

        const [order] = await db.select().from(orders).where(eq(orders.id, orderId)).limit(1);
        if (!order) {
            return NextResponse.json({ success: false, message: "Order not found" }, { status: 404 });
        }

        const isAdmin = user.role === 'admin';
        const [customer] = await db
            .select()
            .from(customers)
            .where(eq(customers.user_id, user.userId))
            .limit(1);

        const isOwner = customer && String(order.customer_id) === String(customer.id);
        if (!isAdmin && !isOwner) {
            return NextResponse.json({ success: false, message: "Forbidden: You do not have permission to modify this order" }, { status: 403 });
        }

        await db
            .update(orders)
            .set({
                delivery_received: Boolean(received),
                delivery_remarks: remarks || "",
                delivery_feedback: feedback || "",
                delivery_confirmed_at: new Date(),
            })
            .where(eq(orders.id, orderId));

        return NextResponse.json({ success: true, message: "Feedback submitted successfully" }, { status: 200 });
    } catch (error) {
        console.error("Error in Delivery Confirmation POST:", error);
        return NextResponse.json({ success: false, message: "Internal server error" }, { status: 500 });
    }
}
