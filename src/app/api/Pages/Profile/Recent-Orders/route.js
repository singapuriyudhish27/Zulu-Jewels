import { NextResponse } from "next/server";
import { desc, eq, inArray } from "drizzle-orm";
import { connectDB } from "@/lib/db";
import {
    orders,
    orderItems,
    products,
    productVariants,
    productImages,
    customers,
} from "@/db/schema";
import { cookies } from "next/headers";
import jwt from "jsonwebtoken";

async function getUserIdFromCookie() {
    try {
        const cookieStore = await cookies();
        const cookie = cookieStore.get("zulu_jewels");
        const token = cookie?.value;
        if (!token) return null;
        return jwt.verify(token, process.env.JWT_SECRET);
    } catch {
        return null;
    }
}

export async function GET() {
    try {
        const user = await getUserIdFromCookie();

        if (!user) {
            return NextResponse.json({ success: false, message: "Unauthorized" }, { status: 401 });
        }

        const userId = user.userId;
        const db = await connectDB();

        const [customer] = await db
            .select()
            .from(customers)
            .where(eq(customers.user_id, userId))
            .limit(1);

        if (!customer) {
            return NextResponse.json({ success: true, data: [] }, { status: 200 });
        }

        const customerOrders = await db
            .select()
            .from(orders)
            .where(eq(orders.customer_id, customer.id))
            .orderBy(desc(orders.order_date));

        if (customerOrders.length === 0) {
            return NextResponse.json({ success: true, data: [] }, { status: 200 });
        }

        const orderIds = customerOrders.map((o) => o.id);
        const allItems = await db
            .select()
            .from(orderItems)
            .where(inArray(orderItems.order_id, orderIds));

        const productIds = [...new Set(allItems.map((i) => i.product_id).filter(Boolean))];
        const variantIds = [...new Set(allItems.map((i) => i.variant_id).filter(Boolean))];

        const [productRows, variantRows, imageRows] = await Promise.all([
            productIds.length > 0
                ? db.select({ id: products.id, name: products.name, price: products.price }).from(products).where(inArray(products.id, productIds))
                : [],
            variantIds.length > 0
                ? db.select({ id: productVariants.id, material: productVariants.material }).from(productVariants).where(inArray(productVariants.id, variantIds))
                : [],
            productIds.length > 0
                ? db.select().from(productImages).where(inArray(productImages.product_id, productIds))
                : [],
        ]);

        const productMap = Object.fromEntries(productRows.map((p) => [p.id, p]));
        const variantMap = Object.fromEntries(variantRows.map((v) => [v.id, v]));

        const imageMap = {};
        for (const img of imageRows) {
            if (!imageMap[img.product_id]) imageMap[img.product_id] = [];
            imageMap[img.product_id].push(img);
        }

        const itemsByOrder = {};
        for (const item of allItems) {
            if (!itemsByOrder[item.order_id]) itemsByOrder[item.order_id] = [];
            itemsByOrder[item.order_id].push(item);
        }

        const rows = [];

        for (const order of customerOrders) {
            const orderItemList = itemsByOrder[order.id] || [];

            for (const oi of orderItemList) {
                const product = oi.product_id ? productMap[oi.product_id] : null;
                if (!product) continue;

                const variant = oi.variant_id ? variantMap[oi.variant_id] : null;
                const variantMaterial = variant?.material || null;

                const prodImages = imageMap[product.id] || [];
                let image = null;
                if (oi.variant_id) {
                    image = prodImages.find((img) => img.variant_id === oi.variant_id)
                        || prodImages.find((img) => !img.variant_id);
                } else {
                    image = prodImages.find((img) => img.is_primary) || prodImages[0] || null;
                }

                rows.push({
                    order_id: order.id,
                    order_date: order.order_date,
                    is_paid: order.is_paid,
                    order_status: order.status,
                    item_price: oi.price,
                    quantity: oi.quantity,
                    product_name: product.name,
                    product_id: product.id,
                    variant_material: variantMaterial,
                    image_url: image ? image.media_url : null,
                });
            }
        }

        return NextResponse.json({ success: true, data: rows }, { status: 200 });
    } catch (error) {
        console.error("Error Fetching Recent Orders:", error);
        return NextResponse.json({ success: false, message: "Internal Server Error" }, { status: 500 });
    }
}
