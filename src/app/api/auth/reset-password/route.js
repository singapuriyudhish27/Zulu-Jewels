import { NextResponse } from "next/server";
import { eq } from "drizzle-orm";
import { connectDB } from "@/lib/db";
import { users } from "@/db/schema";
import bcrypt from "bcryptjs";
import jwt from "jsonwebtoken";
import { rateLimit } from "@/lib/rateLimit";

export async function POST(req) {
    try {
        const ip = req.headers.get("x-forwarded-for") || "127.0.0.1";
        if (!rateLimit(ip, 5, 300000)) {
            return NextResponse.json({ message: "Too many password reset attempts. Please try again in 5 minutes." }, { status: 429 });
        }

        const { email, token, newPassword } = await req.json();

        if (!email || !token || !newPassword) {
            return NextResponse.json({ message: "Email, token, and new password are required" }, { status: 400 });
        }

        if (newPassword.length < 8 || newPassword.length > 72) {
            return NextResponse.json({ message: "Password must be between 8 and 72 characters long" }, { status: 400 });
        }

        const db = await connectDB();
        const normalizedEmail = email.toLowerCase().trim();

        const [user] = await db
            .select()
            .from(users)
            .where(eq(users.email, normalizedEmail))
            .limit(1);

        if (!user) {
            return NextResponse.json({ message: "User not found" }, { status: 404 });
        }

        const tokenSecret = process.env.JWT_SECRET + user.password_hash;
        try {
            jwt.verify(token, tokenSecret);
        } catch (err) {
            console.error("JWT password reset verification failed:", err.message);
            return NextResponse.json({ message: "The password reset link is invalid or has expired." }, { status: 400 });
        }

        const hashedPassword = await bcrypt.hash(newPassword, 12);
        await db
            .update(users)
            .set({ password_hash: hashedPassword, updated_at: new Date() })
            .where(eq(users.email, normalizedEmail));

        return NextResponse.json({ message: "Password updated successfully. You can now log in." }, { status: 200 });
    } catch (error) {
        console.error("Password reset route error:", error);
        return NextResponse.json({ message: "Internal Server Error" }, { status: 500 });
    }
}
