import { NextResponse } from "next/server";
import { eq } from "drizzle-orm";
import { connectDB } from "@/lib/db";
import { shippingPartners } from "@/db/schema";
import { verifyAdminFromRequest } from "@/lib/adminAuth";
import { isValidId } from "@/lib/validators";

export async function POST(request) {
    const auth = await verifyAdminFromRequest(request);
    if (!auth.ok) {
        return NextResponse.json({ message: auth.message }, { status: auth.status });
    }
    try {
        const body = await request.json();
        const { partner_name, type, tracking_url, delivery_days, status } = body;

        if (!partner_name) {
            return NextResponse.json({ success: false, message: "Partner name is required" }, { status: 400 });
        }

        const db = await connectDB();
        const [newPartner] = await db
            .insert(shippingPartners)
            .values({
                partner_name,
                type: type || '',
                tracking_url: tracking_url || '',
                delivery_days: delivery_days !== undefined ? Number(delivery_days) : 7,
                status: status !== undefined ? Boolean(status) : true
            })
            .returning();

        return NextResponse.json({ success: true, message: "Shipping Partner added successfully", data: newPartner }, { status: 201 });
    } catch (error) {
        console.error("Error Adding Shipping Partner:", error);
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
        const { id, partner_name, type, tracking_url, delivery_days, status } = body;

        if (!id || !isValidId(id)) {
            return NextResponse.json({ success: false, message: "Valid Partner ID is required" }, { status: 400 });
        }

        const db = await connectDB();
        const [updatedPartner] = await db
            .update(shippingPartners)
            .set({
                partner_name,
                type: type || '',
                tracking_url: tracking_url || '',
                delivery_days: delivery_days !== undefined ? Number(delivery_days) : 7,
                status: status !== undefined ? Boolean(status) : true
            })
            .where(eq(shippingPartners.id, id))
            .returning();

        return NextResponse.json({ success: true, message: "Shipping Partner updated successfully", data: updatedPartner || null }, { status: 200 });
    } catch (error) {
        console.error("Error Editing Shipping Partner:", error);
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
            return NextResponse.json({ success: false, message: "Valid Partner ID is required" }, { status: 400 });
        }

        const db = await connectDB();
        await db.delete(shippingPartners).where(eq(shippingPartners.id, id));

        return NextResponse.json({ success: true, message: "Shipping Partner deleted successfully" }, { status: 200 });
    } catch (error) {
        console.error("Error Deleting Shipping Partner:", error);
        return NextResponse.json({ success: false, message: "Error In Backend API Call" }, { status: 500 });
    }
}
