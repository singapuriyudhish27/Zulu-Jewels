import { NextResponse } from "next/server";
import { and, desc, eq, inArray, isNull } from "drizzle-orm";
import { connectDB } from "@/lib/db";
import { userLikes, products, productVariants, productImages } from "@/db/schema";
import { isValidId } from "@/lib/validators";
import { cookies } from "next/headers";
import jwt from "jsonwebtoken";

async function getUserIdFromCookie() {
    try {
        const cookieStore = await cookies();
        const cookie = cookieStore.get("zulu_jewels")?.value || cookieStore.get("zulu_jewels_admin")?.value;
        if (!cookie) return null;
        return jwt.verify(cookie, process.env.JWT_SECRET);
    } catch {
        return null;
    }
}

export async function GET() {
    try {
        const user = await getUserIdFromCookie();

        if (!user) {
            return NextResponse.json({ success: false, message: "Unauthorized" }, { status: 401 });
        }

        const userId = user.userId;
        const email = user.email;

        if (user.role === 'admin') {
            return NextResponse.json({ user: email, role: "Admin" }, { status: 200 });
        }

        const db = await connectDB();
        const role = "User";

        const likes = await db
            .select()
            .from(userLikes)
            .where(eq(userLikes.user_id, userId))
            .orderBy(desc(userLikes.created_at));

        const productIds = [...new Set(likes.map((l) => l.product_id).filter(Boolean))];
        const variantIds = [...new Set(likes.map((l) => l.variant_id).filter(Boolean))];

        const [productRows, variantRows, imageRows] = await Promise.all([
            productIds.length > 0 ? db.select().from(products).where(inArray(products.id, productIds)) : [],
            variantIds.length > 0 ? db.select().from(productVariants).where(inArray(productVariants.id, variantIds)) : [],
            productIds.length > 0 ? db.select().from(productImages).where(inArray(productImages.product_id, productIds)) : [],
        ]);

        const productMap = Object.fromEntries(productRows.map((p) => [p.id, p]));
        const variantMap = Object.fromEntries(variantRows.map((v) => [v.id, v]));

        const imagesMap = {};
        for (const img of imageRows) {
            if (!imagesMap[img.product_id]) imagesMap[img.product_id] = [];
            imagesMap[img.product_id].push(img);
        }

        const data = [];
        for (const like of likes) {
            const product = productMap[like.product_id];
            if (!product) continue;

            let price = product.price;
            let variantMaterial = null;

            if (like.variant_id) {
                const variant = variantMap[like.variant_id];
                if (variant) {
                    price = variant.price || product.price;
                    variantMaterial = variant.material;
                }
            }

            const prodImages = imagesMap[product.id] || [];
            let image = null;
            if (like.variant_id) {
                image = prodImages.find((img) => img.variant_id === like.variant_id) ||
                        prodImages.find((img) => !img.variant_id);
            } else {
                image = prodImages.find((img) => !img.variant_id);
            }
            if (!image && prodImages.length > 0) {
                image = prodImages.find((img) => img.is_primary) || prodImages[0];
            }

            data.push({
                wishlist_id: like.id,
                user_id: like.user_id,
                product_id: like.product_id,
                variant_id: like.variant_id,
                created_at: like.created_at,
                name: product.name,
                description: product.description,
                price,
                variant_material: variantMaterial,
                image_url: image ? image.media_url : null,
            });
        }

        return NextResponse.json({
            success: true,
            role,
            count: data.length,
            data
        }, { status: 200 });
    } catch (error) {
        console.error("Error Getting WhishList Data:", error);
        return NextResponse.json({ message: "Error In Backend API Call" }, { status: 500 });
    }
}

export async function POST(req) {
    try {
        const user = await getUserIdFromCookie();

        if (!user) {
            return NextResponse.json({ success: false, message: "Unauthorized" }, { status: 401 });
        }

        const { product_id, variant_id, is_custom = false } = await req.json();

        if (!product_id) {
            return NextResponse.json({ success: false, message: "product_id is required" }, { status: 400 });
        }

        if (!isValidId(product_id)) {
            return NextResponse.json({ success: false, message: "Invalid product ID format" }, { status: 400 });
        }
        if (variant_id && !isValidId(variant_id)) {
            return NextResponse.json({ success: false, message: "Invalid variant ID format" }, { status: 400 });
        }

        const normalizedVariantId = variant_id || null;
        const db = await connectDB();
        const userId = user.userId;

        const variantMatch = normalizedVariantId
            ? eq(userLikes.variant_id, normalizedVariantId)
            : isNull(userLikes.variant_id);

        const [existing] = await db
            .select({ id: userLikes.id })
            .from(userLikes)
            .where(
                and(
                    eq(userLikes.user_id, userId),
                    eq(userLikes.product_id, product_id),
                    variantMatch
                )
            )
            .limit(1);

        if (existing) {
            await db
                .update(userLikes)
                .set({ is_custom: Boolean(is_custom) })
                .where(eq(userLikes.id, existing.id));
        } else {
            await db
                .insert(userLikes)
                .values({
                    user_id: userId,
                    product_id,
                    variant_id: normalizedVariantId,
                    is_custom: Boolean(is_custom),
                })
                .onConflictDoNothing();
        }

        return NextResponse.json({
            success: true,
            message: "Product added to wishlist"
        }, { status: 201 });
    } catch (error) {
        console.error("Error Adding WhishList Data:", error);
        return NextResponse.json({ message: "Error In Backend API Call" }, { status: 500 });
    }
}

export async function DELETE(req) {
    try {
        const user = await getUserIdFromCookie();

        if (!user) {
            return NextResponse.json({ success: false, message: "Unauthorized" }, { status: 401 });
        }

        const { product_id, variant_id } = await req.json();

        if (!product_id) {
            return NextResponse.json({ success: false, message: "product_id is required" }, { status: 400 });
        }

        if (!isValidId(product_id)) {
            return NextResponse.json({ success: false, message: "Invalid product ID format" }, { status: 400 });
        }
        if (variant_id && !isValidId(variant_id)) {
            return NextResponse.json({ success: false, message: "Invalid variant ID format" }, { status: 400 });
        }

        const normalizedVariantId = variant_id || null;
        const db = await connectDB();
        const userId = user.userId;

        const variantMatch = normalizedVariantId
            ? eq(userLikes.variant_id, normalizedVariantId)
            : isNull(userLikes.variant_id);

        const deleted = await db
            .delete(userLikes)
            .where(
                and(
                    eq(userLikes.user_id, userId),
                    eq(userLikes.product_id, product_id),
                    variantMatch
                )
            )
            .returning({ id: userLikes.id });

        if (deleted.length === 0) {
            return NextResponse.json(
                { success: false, message: "Item not found in wishlist" },
                { status: 404 }
            );
        }

        return NextResponse.json({
            success: true,
            message: "Product removed from wishlist"
        }, { status: 201 });
    } catch (error) {
        console.error("Error Removing Wishlist Data:", error);
        return NextResponse.json({ message: "Error In Backend API Call" }, { status: 500 });
    }
}
