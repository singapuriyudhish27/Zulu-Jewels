import { NextResponse } from "next/server";
import { asc, desc } from "drizzle-orm";
import { connectDB } from "@/lib/db";
import {
    shippingZones,
    shippingPartners,
    paymentOptions,
    transactions,
} from "@/db/schema";
import { verifyAdminFromRequest } from "@/lib/adminAuth";

export async function GET(req) {
    const auth = await verifyAdminFromRequest(req);
    if (!auth.ok) {
        return NextResponse.json({ message: auth.message }, { status: auth.status });
    }
    try {
        const db = await connectDB();

        const [zoneRows, partnerRows, paymentRows, txRows] = await Promise.all([
            db.select().from(shippingZones).orderBy(asc(shippingZones.zone_name)),
            db.select().from(shippingPartners).orderBy(asc(shippingPartners.partner_name)),
            db.select().from(paymentOptions).orderBy(asc(paymentOptions.category)),
            db.select().from(transactions).orderBy(desc(transactions.created_at)).limit(100),
        ]);

        return NextResponse.json({
            success: true,
            data: {
                shipping_zones: zoneRows,
                shipping_partners: partnerRows,
                payment_options: paymentRows,
                transactions: txRows,
            }
        }, { status: 200 });
    } catch (error) {
        console.error("Error Getting Shipping & Payment Data:", error);
        return NextResponse.json({ message: "Error In Backend API Call" }, { status: 500 });
    }
}
