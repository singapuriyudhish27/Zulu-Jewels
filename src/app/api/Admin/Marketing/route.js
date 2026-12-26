import { NextResponse } from "next/server";
import { asc, desc, eq } from "drizzle-orm";
import { connectDB } from "@/lib/db";
import { coupons, banners, contentPages } from "@/db/schema";
import { verifyAdminFromRequest } from "@/lib/adminAuth";
import { isValidId, isUniqueViolation } from "@/lib/validators";

export async function GET(req) {
    const auth = await verifyAdminFromRequest(req);
    if (!auth.ok) {
        return NextResponse.json({ message: auth.message }, { status: auth.status });
    }
    try {
        const db = await connectDB();

        const [couponRows, bannerRows, contentPageRows] = await Promise.all([
            db.select().from(coupons).orderBy(desc(coupons.valid_until)),
            db.select().from(banners).orderBy(asc(banners.title)),
            db.select().from(contentPages).orderBy(desc(contentPages.updated_at)),
        ]);

        return NextResponse.json({
            success: true,
            data: {
                coupons: couponRows,
                banners: bannerRows,
                content_pages: contentPageRows
            }
        }, { status: 200 });
    } catch (error) {
        console.error("Error Getting Marketing Data:", error);
        return NextResponse.json({ message: "Error In Backend API Call" }, { status: 500 });
    }
}

export async function POST(req) {
    const auth = await verifyAdminFromRequest(req);
    if (!auth.ok) {
        return NextResponse.json({ message: auth.message }, { status: auth.status });
    }
    try {
        const db = await connectDB();
        const { coupon_code, discount, discount_type, min_order_amount, max_discount, valid_until, is_active } = await req.json();

        if (!coupon_code || !discount || !discount_type) {
            return NextResponse.json({ success: false, message: "Code, Discount, and Type are required" }, { status: 400 });
        }

        await db.insert(coupons).values({
            coupon_code,
            discount: Number(discount),
            discount_type,
            min_order_amount: min_order_amount ? Number(min_order_amount) : null,
            max_discount: max_discount ? Number(max_discount) : null,
            valid_until: valid_until ? new Date(valid_until) : null,
            is_active: is_active !== undefined ? Boolean(is_active) : true
        });

        return NextResponse.json({ success: true, message: "Coupon added successfully" }, { status: 201 });
    } catch (error) {
        if (isUniqueViolation(error)) {
            return NextResponse.json({ success: false, message: "Coupon code already exists" }, { status: 409 });
        }
        console.error("Error Adding Coupon:", error);
        return NextResponse.json({ success: false, message: "Error In Backend API Call" }, { status: 500 });
    }
}

export async function PUT(req) {
    const auth = await verifyAdminFromRequest(req);
    if (!auth.ok) {
        return NextResponse.json({ message: auth.message }, { status: auth.status });
    }
    try {
        const db = await connectDB();
        const { id, coupon_code, discount, discount_type, min_order_amount, max_discount, valid_until, is_active } = await req.json();

        if (!id || !coupon_code || !discount || !discount_type) {
            return NextResponse.json({ success: false, message: "ID, Code, Discount, and Type are required" }, { status: 400 });
        }

        if (!isValidId(id)) {
            return NextResponse.json({ success: false, message: "Invalid Coupon ID format" }, { status: 400 });
        }

        await db
            .update(coupons)
            .set({
                coupon_code,
                discount: Number(discount),
                discount_type,
                min_order_amount: min_order_amount ? Number(min_order_amount) : null,
                max_discount: max_discount ? Number(max_discount) : null,
                valid_until: valid_until ? new Date(valid_until) : null,
                is_active: is_active !== undefined ? Boolean(is_active) : true
            })
            .where(eq(coupons.id, id));

        return NextResponse.json({ success: true, message: "Coupon updated successfully" }, { status: 200 });
    } catch (error) {
        console.error("Error Editing Coupon:", error);
        return NextResponse.json({ success: false, message: "Error In Backend API Call" }, { status: 500 });
    }
}

export async function DELETE(req) {
    const auth = await verifyAdminFromRequest(req);
    if (!auth.ok) {
        return NextResponse.json({ message: auth.message }, { status: auth.status });
    }
    try {
        const db = await connectDB();
        const { searchParams } = new URL(req.url);
        const id = searchParams.get('id');

        if (!id) {
            return NextResponse.json({ success: false, message: "ID is required" }, { status: 400 });
        }

        if (!isValidId(id)) {
            return NextResponse.json({ success: false, message: "Invalid Coupon ID format" }, { status: 400 });
        }

        await db.delete(coupons).where(eq(coupons.id, id));

        return NextResponse.json({ success: true, message: "Coupon deleted successfully" }, { status: 200 });
    } catch (error) {
        console.error("Error Deleting Coupon:", error);
        return NextResponse.json({ success: false, message: "Error In Backend API Call" }, { status: 500 });
    }
}
