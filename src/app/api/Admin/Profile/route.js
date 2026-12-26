import { NextResponse } from "next/server";
import { and, eq, ne, or } from "drizzle-orm";
import { connectDB } from "@/lib/db";
import { users } from "@/db/schema";
import jwt from "jsonwebtoken";
import bcrypt from "bcryptjs";
import { cookies } from "next/headers";
import { verifyAdminFromRequest } from "@/lib/adminAuth";
import { isValidId } from "@/lib/validators";

export async function GET() {
    try {
        const cookieStore = await cookies();
        const token = cookieStore.get("zulu_jewels_admin")?.value;

        if (!token) {
            return NextResponse.json({ message: "Unauthorized" }, { status: 401 });
        }

        try {
            const decoded = jwt.verify(token, process.env.JWT_SECRET);

            if (decoded.role !== "admin") {
                return NextResponse.json({ message: "Forbidden: Admins only" }, { status: 403 });
            }

            const db = await connectDB();
            const [adminUser] = await db
                .select({
                    id: users.id,
                    firstName: users.firstName,
                    lastName: users.lastName,
                    email: users.email,
                    phone: users.phone,
                    role: users.role,
                })
                .from(users)
                .where(and(eq(users.id, decoded.userId), eq(users.role, 'admin')))
                .limit(1);

            if (!adminUser) {
                return NextResponse.json({ message: "Admin not found" }, { status: 404 });
            }
            return NextResponse.json({
                id: adminUser.id,
                firstName: adminUser.firstName,
                lastName: adminUser.lastName,
                email: adminUser.email,
                phone: adminUser.phone,
                role: adminUser.role
            });
        } catch {
            return NextResponse.json({ message: "Error Getting Admin Profile" }, { status: 401 });
        }
    } catch (error) {
        console.error("Error Getting Admin Profile:", error);
        return NextResponse.json({ message: "Internal Server Error" }, { status: 500 });
    }
}

export async function POST(request) {
    const auth = await verifyAdminFromRequest(request);
    if (!auth.ok) {
        return NextResponse.json({ message: auth.message }, { status: auth.status });
    }
    try {
        const body = await request.json();
        const role = 'admin';
        const { firstName, lastName, email, phone, password } = body;

        if (!firstName || !lastName || !email || !phone || !password) {
            return NextResponse.json({ message: "All fields are required" }, { status: 400 });
        }

        const EMAIL_REGEX = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
        if (!EMAIL_REGEX.test(email)) {
            return NextResponse.json({ message: "Invalid email format" }, { status: 400 });
        }

        if (password.length < 12 || password.length > 72) {
            return NextResponse.json({ message: "Admin password must be 12–72 characters" }, { status: 400 });
        }

        const db = await connectDB();

        const [existingUser] = await db
            .select({ id: users.id })
            .from(users)
            .where(or(eq(users.email, email), eq(users.phone, phone)))
            .limit(1);

        if (existingUser) {
            return NextResponse.json({ message: "User with this email or contact number already exists" }, { status: 409 });
        }

        const hashedPassword = await bcrypt.hash(password, 12);

        const [newUser] = await db
            .insert(users)
            .values({
                role,
                firstName,
                lastName,
                email,
                phone,
                password_hash: hashedPassword,
            })
            .returning({ id: users.id });

        return NextResponse.json({ message: "User created successfully", userId: newUser.id }, { status: 201 });
    } catch (error) {
        console.error("Error Creating User:", error);
        return NextResponse.json({ message: "Internal Server Error" }, { status: 500 });
    }
}

export async function PUT(request) {
    const auth = await verifyAdminFromRequest(request);
    if (!auth.ok) {
        return NextResponse.json({ message: auth.message }, { status: auth.status });
    }
    try {
        const body = await request.json();
        const { id, firstName, lastName, email, phone, password } = body;
        const targetId = id || auth.decoded.userId;

        if (!firstName || !lastName || !email || !phone) {
            return NextResponse.json({ message: "firstName, lastName, email, and phone are required" }, { status: 400 });
        }

        const EMAIL_REGEX = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
        if (!EMAIL_REGEX.test(email)) {
            return NextResponse.json({ message: "Invalid email format" }, { status: 400 });
        }

        if (targetId && !isValidId(targetId)) {
            return NextResponse.json({ message: "Invalid User ID format" }, { status: 400 });
        }

        const db = await connectDB();

        const [existingUser] = await db
            .select({ id: users.id })
            .from(users)
            .where(and(ne(users.id, targetId), or(eq(users.email, email), eq(users.phone, phone))))
            .limit(1);

        if (existingUser) {
            return NextResponse.json({ message: "Email or phone already in use by another user" }, { status: 409 });
        }

        const updateFields = { firstName, lastName, email, phone, updated_at: new Date() };
        if (password) {
            if (password.length < 12 || password.length > 72) {
                return NextResponse.json({ message: "Admin password must be 12–72 characters" }, { status: 400 });
            }
            updateFields.password_hash = await bcrypt.hash(password, 12);
        }

        const updated = await db
            .update(users)
            .set(updateFields)
            .where(eq(users.id, targetId))
            .returning({ id: users.id });

        if (updated.length === 0) {
            return NextResponse.json({ message: "User not found" }, { status: 404 });
        }

        return NextResponse.json({ message: "User updated successfully" }, { status: 200 });
    } catch (error) {
        console.error("Error Updating User:", error);
        return NextResponse.json({ message: "Internal Server Error" }, { status: 500 });
    }
}

export async function DELETE(request) {
    const auth = await verifyAdminFromRequest(request);
    if (!auth.ok) {
        return NextResponse.json({ message: auth.message }, { status: auth.status });
    }
    try {
        const body = await request.json();
        const { id } = body;

        if (!id) {
            return NextResponse.json({ message: "User ID is required" }, { status: 400 });
        }

        if (!isValidId(id)) {
            return NextResponse.json({ message: "Invalid User ID format" }, { status: 400 });
        }

        const db = await connectDB();
        const deleted = await db.delete(users).where(eq(users.id, id)).returning({ id: users.id });

        if (deleted.length === 0) {
            return NextResponse.json({ message: "User not found" }, { status: 404 });
        }

        return NextResponse.json({ message: "User deleted successfully" }, { status: 200 });
    } catch (error) {
        console.error("Error Deleting User:", error);
        return NextResponse.json({ message: "Internal Server Error" }, { status: 500 });
    }
}
