import { NextResponse } from "next/server";
import { eq } from "drizzle-orm";
import { connectDB } from "@/lib/db";
import { transactions } from "@/db/schema";
import { verifyAdminFromRequest } from "@/lib/adminAuth";
import { isValidId } from "@/lib/validators";

export async function GET(request) {
    const auth = await verifyAdminFromRequest(request);
    if (!auth.ok) {
        return NextResponse.json({ message: auth.message }, { status: auth.status });
    }
    try {
        const { searchParams } = new URL(request.url);
        const id = searchParams.get("id");

        if (!id || !isValidId(id)) {
            return NextResponse.json({ success: false, message: "Valid Transaction ID is required" }, { status: 400 });
        }

        const db = await connectDB();
        const [transaction] = await db
            .select()
            .from(transactions)
            .where(eq(transactions.id, id))
            .limit(1);

        if (!transaction) {
            return NextResponse.json({ success: false, message: "Transaction not found" }, { status: 404 });
        }

        if (transaction.status !== "Completed" && transaction.status !== "Success") {
            return NextResponse.json({ success: false, message: "Receipt available only for completed transactions" }, { status: 400 });
        }

        const receiptContent = `
========================================
           ZULU JEWELS RECEIPT
========================================

Transaction ID : TXN${transaction.id.toString().slice(-3).toUpperCase()}
Date           : ${new Date(transaction.created_at).toLocaleString()}
Status         : ${transaction.status}

----------------------------------------
Order Details:
Order ID       : ORD-${new Date(transaction.created_at).getFullYear()}-${transaction.order_id}
Amount Paid    : ₹${parseFloat(transaction.amount).toFixed(2)}
Payment Method : ${transaction.payment_method}

----------------------------------------
Thank you for shopping with Zulu Jewels!
For support, contact: support@zulujewels.com
========================================
        `.trim();

        return new NextResponse(receiptContent, {
            headers: {
                "Content-Type": "text/plain",
                "Content-Disposition": `attachment; filename="receipt_${transaction.id}.txt"`,
            },
        });
    } catch (error) {
        console.error("Error Fetching Transaction Receipt:", error);
        return NextResponse.json({ success: false, message: "Error generating receipt" }, { status: 500 });
    }
}
