import { NextResponse } from "next/server";
import { and, asc, desc, eq, ilike, inArray, or } from "drizzle-orm";
import { connectDB } from "@/lib/db";
import { categories, products, productImages } from "@/db/schema";
import { isValidId } from "@/lib/validators";

export async function GET(request) {
    try {
        const { searchParams } = new URL(request.url);
        const categoryId = searchParams.get('category');
        const search = searchParams.get('search');

        const db = await connectDB();

        let cats;
        if (categoryId) {
            if (!isValidId(categoryId)) {
                return NextResponse.json({
                    success: true,
                    count: 0,
                    categories: [],
                });
            }
            cats = await db
                .select()
                .from(categories)
                .where(eq(categories.id, categoryId))
                .orderBy(asc(categories.name));
        } else {
            cats = await db.select().from(categories).orderBy(asc(categories.name));
        }

        if (cats.length === 0) {
            return NextResponse.json({
                success: true,
                count: 0,
                categories: [],
            });
        }

        const catIds = cats.map((c) => c.id);
        const conditions = [
            eq(products.is_deleted, false),
            eq(products.is_active, true),
            inArray(products.category_id, catIds),
        ];

        if (search) {
            const cleanSearch = search.slice(0, 60).trim();
            if (cleanSearch.length > 0) {
                const pattern = `%${cleanSearch}%`;
                conditions.push(or(ilike(products.name, pattern), ilike(products.description, pattern)));
            }
        }

        const productRows = await db
            .select()
            .from(products)
            .where(and(...conditions))
            .orderBy(desc(products.created_at))
            .limit(200);

        const productIds = productRows.map((p) => p.id);

        const allImages = productIds.length > 0
            ? await db
                .select()
                .from(productImages)
                .where(inArray(productImages.product_id, productIds))
                .orderBy(asc(productImages.variant_id), asc(productImages.media_url))
            : [];

        const imagesMap = {};
        for (const img of allImages) {
            if (!imagesMap[img.product_id]) {
                imagesMap[img.product_id] = [];
            }
            imagesMap[img.product_id].push(img);
        }

        const productsMap = {};
        for (const p of productRows) {
            if (!p.category_id) continue;
            if (!productsMap[p.category_id]) {
                productsMap[p.category_id] = [];
            }

            const images = imagesMap[p.id] || [];
            productsMap[p.category_id].push({
                id: p.id,
                category_id: p.category_id,
                name: p.name,
                description: p.description,
                price: p.price,
                is_active: p.is_active,
                gender: p.gender,
                created_at: p.created_at,
                updated_at: p.updated_at,
                images: images.map((img) => ({
                    id: img.id,
                    variant_id: img.variant_id,
                    image_url: img.media_url,
                    is_primary: Boolean(img.is_primary),
                    is_hover: Boolean(img.is_hover),
                })),
                swatches: []
            });
        }

        const categoriesResult = [];
        for (const cat of cats) {
            const productsWithImages = productsMap[cat.id] || [];
            if (productsWithImages.length > 0 || !search) {
                categoriesResult.push({
                    id: cat.id,
                    name: cat.name,
                    image: cat.image_url,
                    products: productsWithImages
                });
            }
        }

        return NextResponse.json({
            success: true,
            count: categoriesResult.length,
            categories: categoriesResult
        });
    } catch (error) {
        console.error("Error Getting All Products Data:", error);
        return NextResponse.json({ message: "Error In Backend API Call" }, { status: 500 });
    }
}
