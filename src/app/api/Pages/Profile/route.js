import { cookies } from "next/headers";
import jwt from "jsonwebtoken";
import { NextResponse } from "next/server";
import { and, asc, desc, eq } from "drizzle-orm";
import { connectDB } from "@/lib/db";
import { users, userAddresses } from "@/db/schema";

export async function GET() {
    try {
        const cookieStore = await cookies();
        const token = cookieStore.get("zulu_jewels")?.value || cookieStore.get("zulu_jewels_admin")?.value;

        if (!token) {
            return NextResponse.json({ message: "Unauthorized" }, { status: 401 });
        }

        let decoded;
        try {
            decoded = jwt.verify(token, process.env.JWT_SECRET);
        } catch {
            return NextResponse.json({ message: "Unauthorized" }, { status: 401 });
        }
        const userId = decoded.userId;
        const email = decoded.email;

        if (decoded.role === 'admin') {
            return NextResponse.json({ user: email, role: "Admin", addresses: [] }, { status: 200 });
        }

        const db = await connectDB();
        const [user] = await db
            .select({
                id: users.id,
                firstName: users.firstName,
                lastName: users.lastName,
                email: users.email,
                phone: users.phone,
            })
            .from(users)
            .where(and(eq(users.id, userId), eq(users.email, email)))
            .limit(1);

        if (!user) {
            return NextResponse.json({ message: "User Not Found" }, { status: 404 });
        }

        const addresses = await db
            .select({
                id: userAddresses.id,
                address_line: userAddresses.address_line,
                is_default: userAddresses.is_default,
            })
            .from(userAddresses)
            .where(eq(userAddresses.user_id, userId))
            .orderBy(desc(userAddresses.is_default), asc(userAddresses.created_at));

        return NextResponse.json({
            user: {
                id: user.id,
                firstName: user.firstName,
                lastName: user.lastName,
                email: user.email,
                phone: user.phone,
            },
            role: "User",
            addresses
        }, { status: 200 });
    } catch (error) {
        console.error("Profile API Error:", error);
        return NextResponse.json({ message: "Internal Server Error" }, { status: 500 });
    }
}

export async function PUT(request) {
    try {
        const cookieStore = await cookies();
        const token = cookieStore.get("zulu_jewels")?.value;

        if (!token) {
            return NextResponse.json({ message: "Unauthorized" }, { status: 401 });
        }

        let decoded;
        try {
            decoded = jwt.verify(token, process.env.JWT_SECRET);
        } catch {
            return NextResponse.json({ message: "Unauthorized" }, { status: 401 });
        }
        const { userId, email } = decoded;
        const data = await request.json();

        const db = await connectDB();

        if (data.currentPassword && data.newPassword) {
            const [user] = await db
                .select({ password_hash: users.password_hash })
                .from(users)
                .where(and(eq(users.id, userId), eq(users.email, email)))
                .limit(1);

            if (!user) {
                return NextResponse.json({ message: "User Not Found" }, { status: 404 });
            }

            const bcrypt = await import("bcryptjs");
            const isMatch = await bcrypt.compare(data.currentPassword, user.password_hash);

            if (!isMatch) {
                return NextResponse.json({ message: "Current password is incorrect" }, { status: 400 });
            }

            const hashedPassword = await bcrypt.hash(data.newPassword, 10);
            await db
                .update(users)
                .set({ password_hash: hashedPassword, updated_at: new Date() })
                .where(and(eq(users.id, userId), eq(users.email, email)));

            const response = NextResponse.json({ message: "Password updated successfully. Please log in again." }, { status: 200 });
            response.cookies.set("zulu_jewels", "", {
                httpOnly: true,
                secure: process.env.NODE_ENV !== "development",
                sameSite: "strict",
                path: "/",
                expires: new Date(0),
            });
            return response;
        }

        const { firstName, lastName, phone } = data;

        if (!firstName || !lastName || !phone) {
            return NextResponse.json({ message: "Missing required fields" }, { status: 400 });
        }

        const updated = await db
            .update(users)
            .set({ firstName, lastName, phone, updated_at: new Date() })
            .where(and(eq(users.id, userId), eq(users.email, email)))
            .returning({ id: users.id });

        if (updated.length === 0) {
            return NextResponse.json({ message: "User Not Found or No Changes Made" }, { status: 404 });
        }
        return NextResponse.json({ message: "Profile Updated Successfully" }, { status: 200 });
    } catch (error) {
        console.error("Profile Update API Error:", error);
        return NextResponse.json({ message: "Internal Server Error" }, { status: 500 });
    }
}

export async function POST() {
    const cookieStore = await cookies();
    const token = cookieStore.get('zulu_jewels')?.value || cookieStore.get('zulu_jewels_admin')?.value;

    const response = NextResponse.json({ message: "Logged Out Successfully", hadToken: !!token });

    const cookieOptions = {
        httpOnly: true,
        secure: process.env.NODE_ENV !== "development",
        sameSite: "strict",
        path: "/",
        expires: new Date(0),
    };

    response.cookies.set("zulu_jewels", "", cookieOptions);
    response.cookies.set("zulu_jewels_admin", "", cookieOptions);
    return response;
}
