import { NextResponse } from "next/server";
import { desc, eq, inArray } from "drizzle-orm";
import { connectDB } from "@/lib/db";
import { reviews, users, orderItems, products } from "@/db/schema";
import { verifyAdminFromRequest } from "@/lib/adminAuth";
import { isValidId } from "@/lib/validators";

export async function GET(req) {
    const auth = await verifyAdminFromRequest(req);
    if (!auth.ok) {
        return NextResponse.json({ message: auth.message }, { status: auth.status });
    }
    try {
        const db = await connectDB();

        const reviewRows = await db
            .select({
                id: reviews.id,
                user_id: reviews.user_id,
                order_id: reviews.order_id,
                rating: reviews.rating,
                review_message: reviews.review_message,
                created_at: reviews.created_at,
            })
            .from(reviews)
            .orderBy(desc(reviews.created_at))
            .limit(100);

        const userIds = [...new Set(reviewRows.map((r) => r.user_id).filter(Boolean))];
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

        const usersMap = {};
        for (const u of userRows) {
            usersMap[u.id] = {
                id: u.id,
                firstName: u.firstName,
                lastName: u.lastName,
                email: u.email,
                phone: u.phone,
                is_active: u.is_active,
                is_verified: u.is_verified,
                created_at: null,
                reviews: [],
            };
        }

        const orderIds = [...new Set(reviewRows.map((r) => r.order_id).filter(Boolean))];
        const orderItemRows = orderIds.length > 0
            ? await db
                .select({
                    id: orderItems.id,
                    order_id: orderItems.order_id,
                    product_id: orderItems.product_id,
                })
                .from(orderItems)
                .where(inArray(orderItems.order_id, orderIds))
            : [];

        const productIds = [...new Set(orderItemRows.map((oi) => oi.product_id).filter(Boolean))];
        const productRows = productIds.length > 0
            ? await db
                .select({ id: products.id, name: products.name })
                .from(products)
                .where(inArray(products.id, productIds))
            : [];
        const productsMap = Object.fromEntries(productRows.map((p) => [p.id, p]));

        const orderItemsMap = {};
        for (const oi of orderItemRows) {
            if (!orderItemsMap[oi.order_id]) orderItemsMap[oi.order_id] = [];
            const product = oi.product_id ? productsMap[oi.product_id] : null;
            orderItemsMap[oi.order_id].push({
                id: product?.id || null,
                name: product?.name || null,
            });
        }

        usersMap["guest"] = {
            id: "guest",
            firstName: "Guest/Deleted",
            lastName: "User",
            email: "N/A",
            phone: "N/A",
            is_active: true,
            is_verified: false,
            created_at: null,
            reviews: [],
        };

        for (const r of reviewRows) {
            const userKey = r.user_id && usersMap[r.user_id] ? r.user_id : "guest";
            const productsList = r.order_id ? orderItemsMap[r.order_id] || [] : [];

            if (productsList.length === 0) {
                usersMap[userKey].reviews.push({
                    id: r.id,
                    order_id: r.order_id,
                    rating: r.rating,
                    comment: r.review_message,
                    created_at: r.created_at,
                    product: { id: null, name: "Unknown Product" },
                });
            } else {
                for (const prod of productsList) {
                    usersMap[userKey].reviews.push({
                        id: r.id,
                        order_id: r.order_id,
                        rating: r.rating,
                        comment: r.review_message,
                        created_at: r.created_at,
                        product: prod,
                    });
                }
            }
        }

        if (usersMap["guest"].reviews.length === 0) {
            delete usersMap["guest"];
        }

        return NextResponse.json({ success: true, data: Object.values(usersMap) }, { status: 200 });
    } catch (error) {
        console.error("Error Getting Reviews Data:", error);
        return NextResponse.json({ message: "Error In Backend API Call" }, { status: 500 });
    }
}

export async function PUT(req) {
    const auth = await verifyAdminFromRequest(req);
    if (!auth.ok) {
        return NextResponse.json({ message: auth.message }, { status: auth.status });
    }
    try {
        const db = await connectDB();
        const { id, rating, review_message } = await req.json();

        if (!id || !isValidId(id)) {
            return NextResponse.json({ success: false, message: "Valid Review ID is required" }, { status: 400 });
        }

        const updateFields = {};
        if (rating !== undefined) updateFields.rating = rating;
        if (review_message !== undefined) updateFields.review_message = review_message;

        const updated = await db
            .update(reviews)
            .set(updateFields)
            .where(eq(reviews.id, id))
            .returning({ id: reviews.id });

        if (updated.length === 0) {
            return NextResponse.json({ success: false, message: "Review not found" }, { status: 404 });
        }

        return NextResponse.json({ success: true, message: "Review updated successfully" }, { status: 200 });
    } catch (error) {
        console.error("Error Editing Reviews:", error);
        return NextResponse.json({ message: "Error In Backend API Call" }, { status: 500 });
    }
}
