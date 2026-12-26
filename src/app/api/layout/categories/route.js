import { NextResponse } from "next/server";
import { asc } from "drizzle-orm";
import { connectDB } from "@/lib/db";
import { categories } from "@/db/schema";

export async function GET() {
    try {
        const db = await connectDB();
        const rows = await db
            .select({ id: categories.id, name: categories.name })
            .from(categories)
            .orderBy(asc(categories.name));

        return NextResponse.json({
            success: true,
            data: rows
        }, { status: 200 });
    } catch (error) {
        console.error("Error fetching layout categories:", error);
        return NextResponse.json({
            success: false,
            message: "Error fetching categories"
        }, { status: 500 });
    }
}
