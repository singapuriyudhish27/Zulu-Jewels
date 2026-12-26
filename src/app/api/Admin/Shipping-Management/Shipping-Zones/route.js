import { NextResponse } from "next/server";
import { eq } from "drizzle-orm";
import { connectDB } from "@/lib/db";
import { shippingZones } from "@/db/schema";
import { verifyAdminFromRequest } from "@/lib/adminAuth";
import { isValidId } from "@/lib/validators";

export async function POST(request) {
    const auth = await verifyAdminFromRequest(request);
    if (!auth.ok) {
        return NextResponse.json({ message: auth.message }, { status: auth.status });
    }
    try {
        const body = await request.json();
        const { zone_name, areas, location, shipping_rate, delivery_time, status } = body;

        if (!zone_name) {
            return NextResponse.json({ success: false, message: "Zone name is required" }, { status: 400 });
        }

        const db = await connectDB();
        const [newZone] = await db
            .insert(shippingZones)
            .values({
                zone_name,
                areas: areas || '',
                location: location || '',
                shipping_rate: shipping_rate ? Number(shipping_rate) : 0,
                delivery_time: delivery_time || '',
                status: status !== undefined ? Boolean(status) : true
            })
            .returning();

        return NextResponse.json({ success: true, message: "Shipping Zone added successfully", data: newZone }, { status: 201 });
    } catch (error) {
        console.error("Error Adding Shipping Zone:", error);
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
        const { id, zone_name, areas, location, shipping_rate, delivery_time, status } = body;

        if (!id || !isValidId(id)) {
            return NextResponse.json({ success: false, message: "Valid Zone ID is required" }, { status: 400 });
        }

        const db = await connectDB();
        const [updatedZone] = await db
            .update(shippingZones)
            .set({
                zone_name,
                areas: areas || '',
                location: location || '',
                shipping_rate: shipping_rate ? Number(shipping_rate) : 0,
                delivery_time: delivery_time || '',
                status: status !== undefined ? Boolean(status) : true
            })
            .where(eq(shippingZones.id, id))
            .returning();

        return NextResponse.json({ success: true, message: "Shipping Zone updated successfully", data: updatedZone || null }, { status: 200 });
    } catch (error) {
        console.error("Error Editing Shipping Zone:", error);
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
            return NextResponse.json({ success: false, message: "Valid Zone ID is required" }, { status: 400 });
        }

        const db = await connectDB();
        await db.delete(shippingZones).where(eq(shippingZones.id, id));

        return NextResponse.json({ success: true, message: "Shipping Zone deleted successfully" }, { status: 200 });
    } catch (error) {
        console.error("Error Deleting Shipping Zone:", error);
        return NextResponse.json({ success: false, message: "Error In Backend API Call" }, { status: 500 });
    }
}
