import { NextResponse } from "next/server";
import bcrypt from "bcryptjs";
import { eq } from "drizzle-orm";
import { connectDB } from "@/lib/db";
import { users } from "@/db/schema";
import jwt from "jsonwebtoken";
import { validateAdminSlug } from "@/lib/adminSecurity";
import { rateLimit } from "@/lib/rateLimit";

export async function POST(req) {
    try {
        const ip = req.headers.get("x-forwarded-for") || "127.0.0.1";
        if (!rateLimit(ip, 10, 60000)) {
            return NextResponse.json({ message: "Too many login attempts. Please try again in a minute." }, { status: 429 });
        }

        const body = await req.json();
        const { email, password, portalSlug } = body;

        if (!email || !password) {
            return NextResponse.json({ message: "Email and password are required" }, { status: 400 });
        }

        const EMAIL_REGEX = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
        if (!EMAIL_REGEX.test(email)) {
            return NextResponse.json({ message: "Invalid email format" }, { status: 400 });
        }

        if (password.length > 72) {
            return NextResponse.json({ message: "Password exceeds maximum allowed length" }, { status: 400 });
        }

        const db = await connectDB();

        const [user] = await db
            .select({
                id: users.id,
                firstName: users.firstName,
                lastName: users.lastName,
                email: users.email,
                phone: users.phone,
                password_hash: users.password_hash,
                role: users.role,
            })
            .from(users)
            .where(eq(users.email, email.toLowerCase()))
            .limit(1);

        if (!user) {
            return NextResponse.json({ message: "Invalid email or password" }, { status: 401 });
        }

        const isPasswordValid = await bcrypt.compare(password, user.password_hash);
        if (!isPasswordValid) {
            return NextResponse.json({ message: "Invalid email or password" }, { status: 401 });
        }

        if (user.role && user.role.toLowerCase() === 'admin') {
            const slugValid = await validateAdminSlug(portalSlug);
            if (!slugValid) {
                return NextResponse.json(
                    { message: "Invalid admin access. Use your current admin portal link." },
                    { status: 401 }
                );
            }
            const token = jwt.sign(
                { userId: user.id, email: user.email, role: "admin", portalSlug: portalSlug },
                process.env.JWT_SECRET,
                { expiresIn: "7d" }
            );
            const response = NextResponse.json({
                message: "Admin login successful",
                user: {
                    id: user.id,
                    firstName: user.firstName,
                    lastName: user.lastName,
                    email: user.email,
                    role: 'admin'
                }
            });
            response.cookies.set("zulu_jewels_admin", token, {
                httpOnly: true,
                secure: process.env.NODE_ENV !== "development",
                maxAge: 7 * 24 * 60 * 60,
                sameSite: 'strict'
            });
            return response;
        }

        const token = jwt.sign(
            { userId: user.id, email: user.email, role: user.role },
            process.env.JWT_SECRET,
            { expiresIn: "7d" }
        );

        const response = NextResponse.json({
            message: "Login successful",
            user: {
                id: user.id,
                firstName: user.firstName,
                lastName: user.lastName,
                email: user.email,
                phone: user.phone,
                role: user.role
            }
        });
        response.cookies.set("zulu_jewels", token, {
            httpOnly: true,
            secure: process.env.NODE_ENV !== "development",
            maxAge: 7 * 24 * 60 * 60,
            sameSite: 'strict'
        });

        return response;
    } catch (error) {
        console.error("Login Error:", error);
        return NextResponse.json({ message: "Internal Server Error" }, { status: 500 });
    }
}
