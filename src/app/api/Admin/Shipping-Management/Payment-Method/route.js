import { NextResponse } from "next/server";
import { eq } from "drizzle-orm";
import { connectDB } from "@/lib/db";
import { paymentOptions } from "@/db/schema";
import { verifyAdminFromRequest } from "@/lib/adminAuth";
import { isValidId } from "@/lib/validators";

export async function POST(request) {
    const auth = await verifyAdminFromRequest(request);
    if (!auth.ok) {
        return NextResponse.json({ message: auth.message }, { status: auth.status });
    }
    try {
        const body = await request.json();
        const { category, bank_details, option_details, status } = body;

        if (!category) {
            return NextResponse.json({ success: false, message: "Category is required" }, { status: 400 });
        }

        const db = await connectDB();
        const [newMethod] = await db
            .insert(paymentOptions)
            .values({
                category,
                bank_details: bank_details || null,
                option_details: option_details || null,
                status: status !== undefined ? Boolean(status) : true
            })
            .returning();

        return NextResponse.json({ success: true, message: "Payment Method added successfully", data: newMethod }, { status: 201 });
    } catch (error) {
        console.error("Error Adding Payment Method:", error);
        return NextResponse.json({ success: false, message: "Error In Backend API Call" }, { status: 500 });
    }
}

export async function PUT(request) {
    const auth = await verifyAdminFromRequest(request);
    if (!auth.ok) {
        return NextResponse.json({ message: auth.message }, { status: auth.status });
    }
    try {
        const body = await request.json();
        const { id, status } = body;

        if (!id || !isValidId(id)) {
            return NextResponse.json({ success: false, message: "Valid Payment Method ID is required" }, { status: 400 });
        }

        const db = await connectDB();
        let updatedMethod;

        if (Object.keys(body).length === 2 && status !== undefined) {
            [updatedMethod] = await db
                .update(paymentOptions)
                .set({ status: Boolean(status) })
                .where(eq(paymentOptions.id, id))
                .returning();
        } else {
            const { category, bank_details, option_details } = body;
            [updatedMethod] = await db
                .update(paymentOptions)
                .set({
                    category,
                    bank_details: bank_details || null,
                    option_details: option_details || null,
                    status: status !== undefined ? Boolean(status) : true
                })
                .where(eq(paymentOptions.id, id))
                .returning();
        }

        return NextResponse.json({ success: true, message: "Payment Method updated successfully", data: updatedMethod || null }, { status: 200 });
    } catch (error) {
        console.error("Error Editing Payment Method:", error);
        return NextResponse.json({ success: false, message: "Error In Backend API Call" }, { status: 500 });
    }
}

export async function DELETE(request) {
    const auth = await verifyAdminFromRequest(request);
    if (!auth.ok) {
        return NextResponse.json({ message: auth.message }, { status: auth.status });
    }
    try {
        const { searchParams } = new URL(request.url);
        const id = searchParams.get("id");

        if (!id || !isValidId(id)) {
            return NextResponse.json({ success: false, message: "Valid Payment Method ID is required" }, { status: 400 });
        }

        const db = await connectDB();
        await db.delete(paymentOptions).where(eq(paymentOptions.id, id));

        return NextResponse.json({ success: true, message: "Payment Method deleted successfully" }, { status: 200 });
    } catch (error) {
        console.error("Error Deleting Payment Method:", error);
        return NextResponse.json({ success: false, message: "Error In Backend API Call" }, { status: 500 });
    }
}
