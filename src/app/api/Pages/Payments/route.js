import { NextResponse } from "next/server";
import { connectDB } from "@/lib/db";
import { paymentOptions } from "@/db/schema";

export async function GET() {
    try {
        const db = await connectDB();
        const rows = await db.select().from(paymentOptions);
        return NextResponse.json(rows);
    } catch (error) {
        console.error("Error fetching payments:", error);
        return NextResponse.json({ error: "Failed to fetch payments" }, { status: 500 });
    }
}
