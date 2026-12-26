import { cookies } from "next/headers";
import jwt from "jsonwebtoken";
import { NextResponse } from "next/server";
import { and, eq } from "drizzle-orm";
import { connectDB } from "@/lib/db";
import { userAddresses } from "@/db/schema";
import { isValidId } from "@/lib/validators";

async function getUser() {
    const cookieStore = await cookies();
    const token = cookieStore.get("zulu_jewels")?.value;
    if (!token) return null;
    try {
        return jwt.verify(token, process.env.JWT_SECRET);
    } catch {
        return null;
    }
}

export async function POST(request) {
    try {
        const decoded = await getUser();
        if (!decoded) return NextResponse.json({ message: "Unauthorized" }, { status: 401 });

        const { address_line, is_default } = await request.json();
        const MAX_ADDRESS_LEN = 500;
        if (!address_line?.trim()) {
            return NextResponse.json({ message: "Address cannot be empty" }, { status: 400 });
        }
        if (address_line.trim().length > MAX_ADDRESS_LEN) {
            return NextResponse.json({ message: `Address must not exceed ${MAX_ADDRESS_LEN} characters` }, { status: 400 });
        }

        const db = await connectDB();

        const newAddress = await db.transaction(async (tx) => {
            if (is_default) {
                await tx
                    .update(userAddresses)
                    .set({ is_default: false })
                    .where(eq(userAddresses.user_id, decoded.userId));
            }

            const [inserted] = await tx
                .insert(userAddresses)
                .values({
                    user_id: decoded.userId,
                    address_line: address_line.trim(),
                    is_default: Boolean(is_default),
                })
                .returning({ id: userAddresses.id });

            return inserted;
        });

        return NextResponse.json({
            success: true,
            message: "Address saved successfully",
            id: newAddress.id,
        }, { status: 201 });
    } catch (error) {
        console.error("Add Address API Error:", error);
        return NextResponse.json({ message: "Internal Server Error" }, { status: 500 });
    }
}

export async function PATCH(request) {
    try {
        const decoded = await getUser();
        if (!decoded) return NextResponse.json({ message: "Unauthorized" }, { status: 401 });

        const { id } = await request.json();
        if (!id || !isValidId(id)) {
            return NextResponse.json({ message: "Valid Address ID required" }, { status: 400 });
        }

        const db = await connectDB();

        const updatedCount = await db.transaction(async (tx) => {
            await tx
                .update(userAddresses)
                .set({ is_default: false })
                .where(eq(userAddresses.user_id, decoded.userId));

            const updated = await tx
                .update(userAddresses)
                .set({ is_default: true })
                .where(and(eq(userAddresses.id, id), eq(userAddresses.user_id, decoded.userId)))
                .returning({ id: userAddresses.id });

            return updated.length;
        });

        if (updatedCount === 0) {
            return NextResponse.json({ message: "Address not found" }, { status: 404 });
        }

        return NextResponse.json({ success: true, message: "Default address updated" }, { status: 200 });
    } catch (error) {
        console.error("Set Default Address API Error:", error);
        return NextResponse.json({ message: "Internal Server Error" }, { status: 500 });
    }
}

export async function DELETE(request) {
    try {
        const decoded = await getUser();
        if (!decoded) return NextResponse.json({ message: "Unauthorized" }, { status: 401 });

        const { id } = await request.json();
        if (!id || !isValidId(id)) {
            return NextResponse.json({ message: "Valid Address ID required" }, { status: 400 });
        }

        const db = await connectDB();
        const deleted = await db
            .delete(userAddresses)
            .where(and(eq(userAddresses.id, id), eq(userAddresses.user_id, decoded.userId)))
            .returning({ id: userAddresses.id });

        if (deleted.length === 0) {
            return NextResponse.json({ message: "Address not found" }, { status: 404 });
        }

        return NextResponse.json({ success: true, message: "Address deleted" }, { status: 200 });
    } catch (error) {
        console.error("Delete Address API Error:", error);
        return NextResponse.json({ message: "Internal Server Error" }, { status: 500 });
    }
}
