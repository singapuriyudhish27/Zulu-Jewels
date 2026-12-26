import { NextResponse } from "next/server";
import { eq } from "drizzle-orm";
import { connectDB } from "@/lib/db";
import { banners } from "@/db/schema";
import { verifyAdminFromRequest } from "@/lib/adminAuth";
import { isValidId } from "@/lib/validators";

export async function POST(req) {
    const auth = await verifyAdminFromRequest(req);
    if (!auth.ok) {
        return NextResponse.json({ message: auth.message }, { status: auth.status });
    }
    try {
        const db = await connectDB();
        const { title, location, status } = await req.json();

        if (!title) {
            return NextResponse.json({ success: false, message: "Title is required" }, { status: 400 });
        }

        await db.insert(banners).values({
            title,
            location: location || null,
            status: status !== undefined ? Boolean(status) : true
        });

        return NextResponse.json({ success: true, message: "Banner added successfully" }, { status: 201 });
    } catch (error) {
        console.error("Error Adding Banner:", error);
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
        const { id, title, location, status } = await req.json();

        if (!id || !title || !isValidId(id)) {
            return NextResponse.json({ success: false, message: "Valid ID and Title are required" }, { status: 400 });
        }

        await db
            .update(banners)
            .set({
                title,
                location: location || null,
                status: status !== undefined ? Boolean(status) : true,
                updated_at: new Date(),
            })
            .where(eq(banners.id, id));

        return NextResponse.json({ success: true, message: "Banner updated successfully" }, { status: 200 });
    } catch (error) {
        console.error("Error Editing Banner:", error);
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

        if (!id || !isValidId(id)) {
            return NextResponse.json({ success: false, message: "Valid ID is required" }, { status: 400 });
        }

        await db.delete(banners).where(eq(banners.id, id));

        return NextResponse.json({ success: true, message: "Banner deleted successfully" }, { status: 200 });
    } catch (error) {
        console.error("Error Deleting Banner:", error);
        return NextResponse.json({ success: false, message: "Error In Backend API Call" }, { status: 500 });
    }
}
