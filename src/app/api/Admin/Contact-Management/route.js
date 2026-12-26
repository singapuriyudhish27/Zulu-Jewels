import { NextResponse } from "next/server";
import { count, desc, eq, inArray } from "drizzle-orm";
import { connectDB } from "@/lib/db";
import { inquiries, users } from "@/db/schema";
import { verifyAdminFromRequest } from "@/lib/adminAuth";
import { isValidId } from "@/lib/validators";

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

        const [{ value: totalInquiriesRaw }] = await db.select({ value: count() }).from(inquiries);
        const totalInquiries = Number(totalInquiriesRaw || 0);

        const inquiryRows = await db
            .select()
            .from(inquiries)
            .orderBy(desc(inquiries.created_at))
            .limit(limit)
            .offset(offset);

        const userIds = [...new Set(inquiryRows.map((i) => i.user_id).filter(Boolean))];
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

        const data = inquiryRows.map((i) => {
            const user = i.user_id ? usersMap[i.user_id] : null;
            const contactName = i.name || (user ? `${user.firstName || ''} ${user.lastName || ''}`.trim() : null) || null;
            const contactEmail = i.email || user?.email || null;
            const contactPhone = i.phone || user?.phone || null;

            return {
                userId: user?.id || null,
                firstName: user?.firstName || null,
                lastName: user?.lastName || null,
                email: contactEmail,
                phone: contactPhone,
                name: contactName,
                is_active: user?.is_active ?? null,
                is_verified: user?.is_verified ?? null,
                inquiry: {
                    id: i.id,
                    category: i.inquiry_category,
                    message: i.message,
                    status: i.status,
                    created_at: i.created_at,
                }
            };
        });

        return NextResponse.json({
            success: true,
            data,
            pagination: {
                totalInquiries,
                totalPages: Math.ceil(totalInquiries / limit),
                currentPage: page,
                limit
            }
        }, { status: 200 });
    } catch (error) {
        console.error("Error Getting Inquiry Data:", error);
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
        const { id, status } = await req.json();

        if (!id || !status || !isValidId(id)) {
            return NextResponse.json({ success: false, message: "Valid ID and Status are required" }, { status: 400 });
        }

        await db.update(inquiries).set({ status }).where(eq(inquiries.id, id));

        return NextResponse.json({ success: true, message: "Status updated successfully" }, { status: 200 });
    } catch (error) {
        console.error("Error updating inquiry status:", error);
        return NextResponse.json({ success: false, message: "Internal Server Error" }, { status: 500 });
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

        if (!id || !isValidId(id)) {
            return NextResponse.json({ success: false, message: "Valid ID is required" }, { status: 400 });
        }

        await db.delete(inquiries).where(eq(inquiries.id, id));

        return NextResponse.json({ success: true, message: "Inquiry deleted successfully" }, { status: 200 });
    } catch (error) {
        console.error("Error deleting inquiry:", error);
        return NextResponse.json({ success: false, message: "Internal Server Error" }, { status: 500 });
    }
}
