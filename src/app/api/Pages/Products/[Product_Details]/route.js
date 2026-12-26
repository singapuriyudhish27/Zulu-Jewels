import { NextResponse } from "next/server";
import { and, count, desc, eq, inArray, isNull, ne } from "drizzle-orm";
import { connectDB } from "@/lib/db";
import {
    products,
    categories,
    productVariants,
    productImages,
    cartItems,
    userLikes,
} from "@/db/schema";
import { isValidId } from "@/lib/validators";
import { cookies } from "next/headers";
import jwt from "jsonwebtoken";

async function getUserIdFromCookie() {
    const cookieStore = await cookies();
    const cookie = cookieStore.get("zulu_jewels")?.value;
    if (!cookie) return null;
    try {
        const decoded = jwt.verify(cookie, process.env.JWT_SECRET);
        return decoded.userId;
    } catch {
        return null;
    }
}

export async function GET(request, { params }) {
    try {
        const { Product_Details: id } = await params;

        if (!isValidId(id)) {
            return NextResponse.json({ success: false, message: "Invalid Product ID" }, { status: 400 });
        }

        const db = await connectDB();
        const userId = await getUserIdFromCookie();

        const [product] = await db.select().from(products).where(eq(products.id, id)).limit(1);

        if (!product) {
            return NextResponse.json({ success: false, message: "Product Not Found" }, { status: 404 });
        }

        const hasUser = Boolean(userId && userId !== 'admin' && isValidId(userId));

        const [
            categoryRow,
            variantRows,
            imageRows,
            userCartRows,
            likeCountRows,
            relatedProductsDocs
        ] = await Promise.all([
            product.category_id
                ? db.select({ name: categories.name }).from(categories).where(eq(categories.id, product.category_id)).limit(1)
                : Promise.resolve([]),
            db.select().from(productVariants).where(eq(productVariants.product_id, id)),
            db.select().from(productImages).where(eq(productImages.product_id, id)),
            hasUser
                ? db.select().from(cartItems).where(and(eq(cartItems.user_id, userId), eq(cartItems.product_id, id)))
                : Promise.resolve([]),
            hasUser
                ? db.select({ value: count() }).from(userLikes).where(and(eq(userLikes.user_id, userId), eq(userLikes.product_id, id)))
                : Promise.resolve([{ value: 0 }]),
            product.category_id
                ? db
                    .select()
                    .from(products)
                    .where(
                        and(
                            eq(products.category_id, product.category_id),
                            ne(products.id, product.id),
                            eq(products.is_deleted, false),
                            eq(products.is_active, true)
                        )
                    )
                    .orderBy(desc(products.created_at))
                    .limit(10)
                : Promise.resolve([])
        ]);

        const category = categoryRow[0] || null;
        const cartVariants = (userCartRows || []).map((ci) => (ci.variant_id ? ci.variant_id : 'base'));
        const isWishlisted = Number(likeCountRows[0]?.value || 0) > 0;

        let related_products = [];
        if (relatedProductsDocs && relatedProductsDocs.length > 0) {
            const relatedIds = relatedProductsDocs.map((p) => p.id);
            const relatedImages = await db
                .select()
                .from(productImages)
                .where(inArray(productImages.product_id, relatedIds));

            const relatedImagesMap = {};
            for (const img of relatedImages) {
                if (!relatedImagesMap[img.product_id]) relatedImagesMap[img.product_id] = [];
                relatedImagesMap[img.product_id].push(img);
            }

            related_products = relatedProductsDocs.map((p) => {
                const pImgs = relatedImagesMap[p.id] || [];
                const primaryImg = pImgs.find((i) => i.is_primary)?.media_url || pImgs[0]?.media_url || null;
                return {
                    id: p.id,
                    name: p.name,
                    price: p.price,
                    image: primaryImg,
                    images: pImgs.map((img) => {
                        const isVideo = img.media_type === 'video' || /\.(mp4|webm|ogg|mov)$/i.test(img.media_url) || (img.media_url || '').includes('/video/');
                        return {
                            id: img.id,
                            variant_id: img.variant_id,
                            image_url: img.media_url,
                            media_url: img.media_url,
                            media_type: isVideo ? 'video' : 'image',
                            is_primary: Boolean(img.is_primary),
                            is_hover: Boolean(img.is_hover)
                        };
                    }),
                    category_id: p.category_id
                };
            });
        }

        const normalizedImages = (imageRows || []).map((img) => {
            const isVideo = img.media_type === 'video' || /\.(mp4|webm|ogg|mov)$/i.test(img.media_url) || (img.media_url || '').includes('/video/');
            return {
                ...img,
                id: img.id,
                image_url: img.media_url,
                media_url: img.media_url,
                media_type: isVideo ? 'video' : 'image',
                is_primary: Boolean(img.is_primary),
                is_hover: Boolean(img.is_hover)
            };
        });

        const result = {
            id: product.id,
            category_id: product.category_id,
            category_name: category?.name || "Products",
            specifications: product.specifications || {},
            name: product.name,
            description: product.description,
            price: product.price,
            material: product.material,
            gender: product.gender,
            craftsmanship_video: product.craftsmanship_video || '',
            is_active: product.is_active,
            created_at: product.created_at,
            updated_at: product.updated_at,
            is_wishlisted: isWishlisted,
            cart_variants: cartVariants,
            variants: variantRows,
            images: normalizedImages,
            related_products
        };

        return NextResponse.json({
            success: true,
            product: result
        });
    } catch (error) {
        console.error("Error Getting Product Data:", error);
        return NextResponse.json({ message: "Error In Backend API Call" }, { status: 500 });
    }
}

export async function POST(request) {
    try {
        const userId = await getUserIdFromCookie();

        if (!userId) {
            return NextResponse.json({
                success: false,
                message: "Unauthorized: User not logged in"
            }, { status: 401 });
        }

        const body = await request.json();
        const { product_id, variant_id, quantity = 1, action } = body;

        const parsedQuantity = Math.floor(Number(quantity));
        if (isNaN(parsedQuantity) || parsedQuantity <= 0) {
            return NextResponse.json({
                success: false,
                message: "Quantity must be a positive integer"
            }, { status: 400 });
        }

        if (!product_id || !action) {
            return NextResponse.json({
                success: false,
                message: "product_id and action are required"
            }, { status: 400 });
        }

        if (!isValidId(product_id) || (variant_id && !isValidId(variant_id))) {
            return NextResponse.json({
                success: false,
                message: "Invalid ID format"
            }, { status: 400 });
        }

        const normalizedVariantId = variant_id || null;
        const db = await connectDB();

        if (action === "cart") {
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
                await db.delete(cartItems).where(eq(cartItems.id, existing.id));
                return NextResponse.json({
                    success: true,
                    status: "removed",
                    message: "Product removed from cart",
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
                    status: "added",
                    message: "Product added to cart"
                }, { status: 201 });
            }
        }

        if (action === "wishlist") {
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
                await db.delete(userLikes).where(eq(userLikes.id, existing.id));
                return NextResponse.json({
                    success: true,
                    status: "removed",
                    message: "Product removed from wishlist",
                });
            } else {
                await db.insert(userLikes).values({
                    user_id: userId,
                    product_id,
                    variant_id: normalizedVariantId,
                });
                return NextResponse.json({
                    success: true,
                    status: "added",
                    message: "Product added to wishlist"
                }, { status: 201 });
            }
        }

        return NextResponse.json({ success: false, message: "Invalid action" }, { status: 400 });
    } catch (error) {
        console.error("Error Adding Cart Item:", error);
        return NextResponse.json({ message: "Error In Backend API Call" }, { status: 500 });
    }
}
