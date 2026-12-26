import { NextResponse } from "next/server";
import { desc, eq, inArray } from "drizzle-orm";
import { connectDB } from "@/lib/db";
import { categories, products, productImages } from "@/db/schema";

export const revalidate = 300; // 5 minutes cache

export async function GET() {
    try {
        const db = await connectDB();

        const catRows = await db
            .select({
                id: categories.id,
                name: categories.name,
                image_url: categories.image_url,
            })
            .from(categories);

        const allProducts = await db
            .select({
                id: products.id,
                name: products.name,
                description: products.description,
                price: products.price,
                is_active: products.is_active,
                created_at: products.created_at,
                category_id: products.category_id,
            })
            .from(products)
            .where(eq(products.is_deleted, false))
            .orderBy(desc(products.created_at));

        const productIds = allProducts.map((p) => p.id);

        const allImages = productIds.length > 0
            ? await db
                .select({
                    id: productImages.id,
                    product_id: productImages.product_id,
                    media_url: productImages.media_url,
                    is_primary: productImages.is_primary,
                    is_hover: productImages.is_hover,
                })
                .from(productImages)
                .where(inArray(productImages.product_id, productIds))
            : [];

        const imagesMap = {};
        for (const img of allImages) {
            if (!imagesMap[img.product_id]) {
                imagesMap[img.product_id] = [];
            }
            imagesMap[img.product_id].push(img);
        }

        for (const pid in imagesMap) {
            imagesMap[pid].sort((a, b) => (b.is_primary ? 1 : 0) - (a.is_primary ? 1 : 0));
        }

        const productsMap = {};
        for (const p of allProducts) {
            if (!p.category_id) continue;
            if (!productsMap[p.category_id]) {
                productsMap[p.category_id] = [];
            }

            const images = imagesMap[p.id] || [];
            productsMap[p.category_id].push({
                id: p.id,
                name: p.name,
                description: p.description,
                price: p.price,
                is_active: p.is_active,
                created_at: p.created_at,
                images: images.map((img) => ({
                    id: img.id,
                    image_url: img.media_url,
                    is_primary: Boolean(img.is_primary),
                    is_hover: Boolean(img.is_hover),
                })),
            });
        }

        const result = catRows.map((cat) => ({
            id: cat.id,
            name: cat.name,
            image: cat.image_url,
            products: productsMap[cat.id] || [],
        }));

        return NextResponse.json({
            success: true,
            message: "Category Wise Products Fetching Successfully",
            data: result
        }, { status: 200 });
    } catch (error) {
        console.error("Error Getting Home Page Data:", error);
        return NextResponse.json({ message: "Error In Backend API Call" }, { status: 500 });
    }
}
