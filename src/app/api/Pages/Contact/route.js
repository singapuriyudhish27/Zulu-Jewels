import { NextResponse } from "next/server";
import { eq } from "drizzle-orm";
import { connectDB } from "@/lib/db";
import { users, inquiries } from "@/db/schema";
import { cookies } from "next/headers";
import jwt from "jsonwebtoken";
import { rateLimit } from "@/lib/rateLimit";

async function getUserIdFromCookie() {
    try {
        const cookieStore = await cookies();
        const cookie = cookieStore.get("zulu_jewels");
        const token = cookie?.value;
        if (!token) return null;

        const decoded = jwt.verify(token, process.env.JWT_SECRET);
        return decoded?.userId || null;
    } catch {
        return null;
    }
}

export async function POST(req) {
    try {
        const ip = req.headers.get("x-forwarded-for") || "127.0.0.1";
        if (!rateLimit(ip, 5, 300000)) {
            return NextResponse.json({
                success: false,
                message: "Too many requests. Please try again in 5 minutes."
            }, { status: 429 });
        }

        const body = await req.json();
        const { name, email, phone, subject, message } = body;

        const MAX_SUBJECT_LEN = 200;
        const MAX_MESSAGE_LEN = 2000;

        if (!message || !subject) {
            return NextResponse.json({
                success: false,
                message: "Subject and message are required"
            }, { status: 400 });
        }

        if (subject.length > MAX_SUBJECT_LEN) {
            return NextResponse.json({
                success: false,
                message: `Subject must not exceed ${MAX_SUBJECT_LEN} characters`
            }, { status: 400 });
        }

        if (message.length > MAX_MESSAGE_LEN) {
            return NextResponse.json({
                success: false,
                message: `Message must not exceed ${MAX_MESSAGE_LEN} characters`
            }, { status: 400 });
        }

        const userId = await getUserIdFromCookie();
        const db = await connectDB();

        let userData = { name, email, phone };

        if (userId) {
            const [user] = await db
                .select({
                    firstName: users.firstName,
                    lastName: users.lastName,
                    email: users.email,
                    phone: users.phone,
                })
                .from(users)
                .where(eq(users.id, userId))
                .limit(1);

            if (user) {
                userData.name = userData.name || `${user.firstName} ${user.lastName}`;
                userData.email = userData.email || user.email;
                userData.phone = userData.phone || user.phone;
            }
        }

        await db.insert(inquiries).values({
            user_id: userId,
            name: (userData.name || 'Anonymous').trim().slice(0, 200),
            email: (userData.email || '').trim().toLowerCase().slice(0, 254) || null,
            phone: (userData.phone || '').trim().slice(0, 30) || null,
            inquiry_category: subject.trim().slice(0, 200),
            message: message.trim().slice(0, 2000),
        });

        return NextResponse.json({
            success: true,
            message: "Inquiry submitted successfully"
        }, { status: 201 });
    } catch (error) {
        console.error("Contact API Error:", error);
        return NextResponse.json({
            success: false,
            message: "Internal Server Error"
        }, { status: 500 });
    }
}
