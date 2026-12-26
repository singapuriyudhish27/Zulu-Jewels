import { NextResponse } from "next/server";
import { and, desc, eq, inArray, isNull, sql } from "drizzle-orm";
import { connectDB } from "@/lib/db";
import { cartItems, products, productVariants, productImages } from "@/db/schema";
import { isValidId } from "@/lib/validators";
import { cookies } from "next/headers";
import jwt from "jsonwebtoken";

async function getUserFromCookie() {
    const cookieStore = await cookies();
    const cookie = cookieStore.get("zulu_jewels")?.value || cookieStore.get("zulu_jewels_admin")?.value;
    if (!cookie) return null;
    try {
        return jwt.verify(cookie, process.env.JWT_SECRET);
    } catch {
        return null;
    }
}

export async function GET() {
    try {
        const user = await getUserFromCookie();
        if (!user) {
            return NextResponse.json(
                { success: false, message: "Unauthorized: User not logged in" },
                { status: 401 }
            );
        }
        const userId = user.userId;
        const email = user.email;

        if (!userId) {
            return NextResponse.json(
                { success: false, message: "Unauthorized: User not logged in" },
                { status: 401 }
            );
        }

        if (user.role === 'admin') {
            return NextResponse.json({ user: email, role: "Admin" }, { status: 200 });
        }

        const db = await connectDB();
        const role = "User";

        const userCart = await db
            .select()
            .from(cartItems)
            .where(eq(cartItems.user_id, userId))
            .orderBy(desc(cartItems.created_at));

        const productIds = [...new Set(userCart.map((ci) => ci.product_id).filter(Boolean))];
        const variantIds = [...new Set(userCart.map((ci) => ci.variant_id).filter(Boolean))];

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
        for (const ci of userCart) {
            const product = productMap[ci.product_id];
            if (!product) continue;

            let variantMaterial = null;
            let price = product.price;

            if (ci.variant_id) {
                const variant = variantMap[ci.variant_id];
                if (variant) {
                    price = variant.price || product.price;
                    variantMaterial = variant.material;
                }
            }

            const prodImages = imagesMap[product.id] || [];
            let image = null;
            if (ci.variant_id) {
                image = prodImages.find((img) => img.variant_id === ci.variant_id) ||
                        prodImages.find((img) => !img.variant_id);
            } else {
                image = prodImages.find((img) => !img.variant_id);
            }
            if (!image && prodImages.length > 0) {
                image = prodImages.find((img) => img.is_primary) || prodImages[0];
            }

            data.push({
                cart_item_id: ci.id,
                quantity: ci.quantity,
                variant_id: ci.variant_id,
                variant_material: variantMaterial,
                created_at: ci.created_at,
                product: {
                    id: product.id,
                    name: product.name,
                    description: product.description,
                    price,
                    is_active: product.is_active,
                    images: image ? [{ media_url: image.media_url }] : [],
                },
            });
        }

        return NextResponse.json({
            success: true,
            role,
            message: "Cart items fetched successfully",
            data
        }, { status: 200 });
    } catch (error) {
        console.error("Error Getting Cart Data:", error);
        return NextResponse.json({ message: "Error In Backend API Call" }, { status: 500 });
    }
}

export async function POST(request) {
    try {
        const user = await getUserFromCookie();
        const userId = user?.userId;

        if (!userId) {
            return NextResponse.json(
                { success: false, message: "Unauthorized: User not logged in" },
                { status: 401 }
            );
        }

        const body = await request.json();
        const { product_id, variant_id, quantity = 1 } = body;

        const parsedQuantity = Math.floor(Number(quantity));
        if (isNaN(parsedQuantity) || parsedQuantity <= 0) {
            return NextResponse.json({
                success: false,
                message: "Quantity must be a positive integer"
            }, { status: 400 });
        }

        if (!product_id) {
            return NextResponse.json({
                success: false,
                message: "product_id is required"
            }, { status: 400 });
        }

        if (!isValidId(product_id)) {
            return NextResponse.json({ success: false, message: "Invalid product ID format" }, { status: 400 });
        }
        if (variant_id && !isValidId(variant_id)) {
            return NextResponse.json({ success: false, message: "Invalid variant ID format" }, { status: 400 });
        }

        const normalizedVariantId = variant_id || null;
        const db = await connectDB();

        const variantMatch = normalizedVariantId
            ? eq(cartItems.variant_id, normalizedVariantId)
            : isNull(cartItems.variant_id);

        const [existing] = await db
            .select({ id: cartItems.id })
            .from(cartItems)
            .where(
                and(
                    eq(cartItems.user_id, userId),
                    eq(cartItems.product_id, product_id),
                    variantMatch
                )
            )
            .limit(1);

        if (existing) {
            await db
                .update(cartItems)
                .set({ quantity: sql`${cartItems.quantity} + ${parsedQuantity}` })
                .where(eq(cartItems.id, existing.id));

            return NextResponse.json({
                success: true,
                message: "Cart item quantity updated successfully",
            });
        } else {
            await db.insert(cartItems).values({
                user_id: userId,
                product_id,
                variant_id: normalizedVariantId,
                quantity: parsedQuantity,
            });

            return NextResponse.json({
                success: true,
                message: "Cart item added successfully"
            }, { status: 201 });
        }
    } catch (error) {
        console.error("Error Adding Cart Item:", error);
        return NextResponse.json({ message: "Error In Backend API Call" }, { status: 500 });
    }
}

export async function PUT(request) {
    try {
        const user = await getUserFromCookie();
        const userId = user?.userId;

        if (!userId) {
            return NextResponse.json({
                success: false,
                message: "Unauthorized: User not logged in"
            }, { status: 401 });
        }

        const body = await request.json();
        const { cart_item_id, quantity } = body;

        if (!cart_item_id || quantity === undefined) {
            return NextResponse.json({
                success: false,
                message: "cart_item_id and quantity are required"
            }, { status: 400 });
        }

        if (!isValidId(cart_item_id)) {
            return NextResponse.json({ success: false, message: "Invalid cart_item_id format" }, { status: 400 });
        }

        const parsedQuantity = Math.floor(Number(quantity));
        if (isNaN(parsedQuantity) || parsedQuantity < 0) {
            return NextResponse.json({
                success: false,
                message: "Quantity must be a non-negative integer"
            }, { status: 400 });
        }

        const db = await connectDB();

        if (parsedQuantity === 0) {
            const deleted = await db
                .delete(cartItems)
                .where(and(eq(cartItems.id, cart_item_id), eq(cartItems.user_id, userId)))
                .returning({ id: cartItems.id });

            if (deleted.length === 0) {
                return NextResponse.json({
                    success: false,
                    message: "Cart item not found or unauthorized",
                }, { status: 404 });
            }

            return NextResponse.json({
                success: true,
                message: "Cart item removed successfully"
            }, { status: 200 });
        }

        const updated = await db
            .update(cartItems)
            .set({ quantity: parsedQuantity })
            .where(and(eq(cartItems.id, cart_item_id), eq(cartItems.user_id, userId)))
            .returning({ id: cartItems.id });

        if (updated.length === 0) {
            return NextResponse.json({
                success: false,
                message: "Cart item not found or unauthorized",
            }, { status: 404 });
        }

        return NextResponse.json({
            success: true,
            message: "Cart item updated successfully"
        }, { status: 201 });
    } catch (error) {
        console.error("Error Editing Cart Item:", error);
        return NextResponse.json({ message: "Error In Backend API Call" }, { status: 500 });
    }
}
