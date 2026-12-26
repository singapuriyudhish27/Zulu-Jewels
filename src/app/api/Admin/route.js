import { NextResponse } from "next/server";
import { count, desc } from "drizzle-orm";
import { connectDB } from "@/lib/db";
import {
    orders,
    orderItems,
    transactions,
    products,
    inquiries,
    reviews,
} from "@/db/schema";
import { verifyAdminFromRequest } from "@/lib/adminAuth";

export async function GET(req) {
    const auth = await verifyAdminFromRequest(req);
    if (!auth.ok) {
        return NextResponse.json({ message: auth.message }, { status: auth.status });
    }

    try {
        const db = await connectDB();

        const [
            orderRows,
            orderItemRows,
            transactionRows,
            inquiryRows,
            reviewRows,
            productsRaw,
            productOrderCounts,
        ] = await Promise.all([
            db
                .select({
                    id: orders.id,
                    status: orders.status,
                    is_paid: orders.is_paid,
                    customer_id: orders.customer_id,
                    payment_method: orders.payment_method,
                    created_at: orders.created_at,
                    is_refunded: orders.is_refunded,
                })
                .from(orders)
                .orderBy(desc(orders.created_at))
                .limit(100),
            db
                .select({
                    id: orderItems.id,
                    order_id: orderItems.order_id,
                    product_id: orderItems.product_id,
                    quantity: orderItems.quantity,
                    price: orderItems.price,
                    created_at: orderItems.created_at,
                })
                .from(orderItems)
                .orderBy(desc(orderItems.created_at))
                .limit(200),
            db
                .select({
                    id: transactions.id,
                    order_id: transactions.order_id,
                    customer_id: transactions.customer_id,
                    amount: transactions.amount,
                    payment_method: transactions.payment_method,
                    status: transactions.status,
                    created_at: transactions.created_at,
                })
                .from(transactions)
                .orderBy(desc(transactions.created_at))
                .limit(100),
            db
                .select({
                    id: inquiries.id,
                    name: inquiries.name,
                    email: inquiries.email,
                    phone: inquiries.phone,
                    message: inquiries.message,
                    created_at: inquiries.created_at,
                })
                .from(inquiries)
                .orderBy(desc(inquiries.created_at))
                .limit(100),
            db
                .select({
                    id: reviews.id,
                    user_id: reviews.user_id,
                    order_id: reviews.order_id,
                    rating: reviews.rating,
                    review_message: reviews.review_message,
                    created_at: reviews.created_at,
                })
                .from(reviews)
                .orderBy(desc(reviews.rating), desc(reviews.created_at))
                .limit(100),
            db
                .select({
                    id: products.id,
                    name: products.name,
                    price: products.price,
                    material: products.material,
                    gender: products.gender,
                    category_id: products.category_id,
                    is_active: products.is_active,
                    is_deleted: products.is_deleted,
                    created_at: products.created_at,
                })
                .from(products)
                .limit(200),
            db
                .select({
                    product_id: orderItems.product_id,
                    count: count(),
                })
                .from(orderItems)
                .groupBy(orderItems.product_id),
        ]);

        const countMap = {};
        for (const row of productOrderCounts) {
            countMap[row.product_id] = Number(row.count);
        }

        const formattedProducts = productsRaw
            .map((p) => ({
                _id: p.id,
                id: p.id,
                name: p.name,
                price: p.price,
                material: p.material,
                gender: p.gender,
                category_id: p.category_id,
                is_active: p.is_active,
                is_deleted: p.is_deleted,
                created_at: p.created_at,
                order_count: countMap[p.id] || 0,
            }))
            .sort((a, b) => b.order_count - a.order_count);

        return NextResponse.json({
            success: true,
            data: {
                orders: orderRows,
                order_items: orderItemRows,
                products: formattedProducts,
                transactions: transactionRows,
                inquiries: inquiryRows,
                reviews: reviewRows,
            }
        }, {
            status: 200,
            headers: {
                'Cache-Control': 'private, no-store, no-cache, must-revalidate',
            }
        });
    } catch (error) {
        console.error("Error Getting Dashboard Data:", error);
        return NextResponse.json({ message: "Error In Backend API Call" }, { status: 500 });
    }
}
