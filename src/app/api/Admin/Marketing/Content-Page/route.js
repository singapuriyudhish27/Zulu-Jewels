import { NextResponse } from "next/server";
import { eq } from "drizzle-orm";
import { connectDB } from "@/lib/db";
import { contentPages } from "@/db/schema";
import { verifyAdminFromRequest } from "@/lib/adminAuth";
import { isValidId } from "@/lib/validators";

export async function POST(req) {
    const auth = await verifyAdminFromRequest(req);
    if (!auth.ok) {
        return NextResponse.json({ message: auth.message }, { status: auth.status });
    }
    try {
        const db = await connectDB();
        const { page_name, url, content, status } = await req.json();

        if (!page_name || !url) {
            return NextResponse.json({ success: false, message: "Page name and URL are required" }, { status: 400 });
        }

        await db.insert(contentPages).values({
            page_name,
            url,
            content: content || null,
            status: status !== undefined ? Boolean(status) : true
        });

        return NextResponse.json({ success: true, message: "Content page added successfully" }, { status: 201 });
    } catch (error) {
        console.error("Error Adding Content Page:", error);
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
        const { id, page_name, url, content, status } = await req.json();

        if (!id || !page_name || !url || !isValidId(id)) {
            return NextResponse.json({ success: false, message: "Valid ID, Page name and URL are required" }, { status: 400 });
        }

        await db
            .update(contentPages)
            .set({
                page_name,
                url,
                content: content || null,
                status: status !== undefined ? Boolean(status) : true,
                updated_at: new Date(),
            })
            .where(eq(contentPages.id, id));

        return NextResponse.json({ success: true, message: "Content page updated successfully" }, { status: 200 });
    } catch (error) {
        console.error("Error Editing Content Page:", error);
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

        await db.delete(contentPages).where(eq(contentPages.id, id));

        return NextResponse.json({ success: true, message: "Content page deleted successfully" }, { status: 200 });
    } catch (error) {
        console.error("Error Deleting Content Page:", error);
        return NextResponse.json({ success: false, message: "Error In Backend API Call" }, { status: 500 });
    }
}
