import { NextResponse } from "next/server";
import crypto from "crypto";
import { and, count, desc, eq, inArray, isNull } from "drizzle-orm";
import { connectDB } from "@/lib/db";
import { saveFile } from "@/lib/storage";
import { categories, products, productVariants, productImages } from "@/db/schema";
import { verifyAdminFromRequest } from "@/lib/adminAuth";
import { isValidId } from "@/lib/validators";

export async function GET(request) {
    const auth = await verifyAdminFromRequest(request);
    if (!auth.ok) {
        return NextResponse.json({ message: auth.message }, { status: auth.status });
    }
    try {
        const db = await connectDB();

        const url = new URL(request.url);
        const page = Math.max(parseInt(url.searchParams.get("page") || "1", 10), 1);
        const rawLimit = url.searchParams.get("limit");
        const limit = rawLimit !== null ? Math.min(Math.max(parseInt(rawLimit, 10), 1), 100) : 50;
        const offset = (page - 1) * limit;

        const catRows = await db.select().from(categories);
        const [{ value: totalProductsRaw }] = await db
            .select({ value: count() })
            .from(products)
            .where(eq(products.is_deleted, false));
        const totalProducts = Number(totalProductsRaw || 0);

        const productsRaw = await db
            .select()
            .from(products)
            .where(eq(products.is_deleted, false))
            .orderBy(desc(products.created_at))
            .limit(limit)
            .offset(offset);

        const productIds = productsRaw.map((p) => p.id);

        const [allVariants, allImages] = await Promise.all([
            productIds.length > 0
                ? db.select().from(productVariants).where(inArray(productVariants.product_id, productIds))
                : [],
            productIds.length > 0
                ? db.select().from(productImages).where(inArray(productImages.product_id, productIds))
                : [],
        ]);

        const variantsMap = {};
        for (const v of allVariants) {
            if (!variantsMap[v.product_id]) variantsMap[v.product_id] = [];
            variantsMap[v.product_id].push(v);
        }

        const imagesMap = {};
        for (const img of allImages) {
            if (!imagesMap[img.product_id]) imagesMap[img.product_id] = [];
            imagesMap[img.product_id].push(img);
        }

        const formattedProducts = productsRaw.map((p) => {
            const category = catRows.find((c) => c.id === p.category_id);
            return {
                id: p.id,
                name: p.name,
                description: p.description,
                price: p.price,
                material: p.material,
                gender: p.gender,
                craftsmanship_video: p.craftsmanship_video || '',
                is_active: p.is_active,
                created_at: p.created_at,
                category: category ? { id: category.id, name: category.name } : { id: null, name: null },
                variants: variantsMap[p.id] || [],
                images: imagesMap[p.id] || [],
                specifications: p.specifications || {}
            };
        });

        return NextResponse.json({
            success: true,
            categories: catRows,
            data: formattedProducts,
            pagination: limit > 0 ? {
                totalProducts,
                totalPages: Math.ceil(totalProducts / limit),
                currentPage: page,
                limit
            } : null
        }, { status: 200 });
    } catch (error) {
        console.error("Error Getting Products Data:", error);
        return NextResponse.json({ message: "Error In Backend API Call" }, { status: 500 });
    }
}

export async function POST(request) {
    const auth = await verifyAdminFromRequest(request);
    if (!auth.ok) {
        return NextResponse.json({ message: auth.message }, { status: auth.status });
    }
    try {
        const db = await connectDB();
        const data = await request.json();

        const {
            name,
            category_name,
            description,
            price,
            material,
            gender,
            craftsmanship_video,
            is_active,
            variants = [],
            media = [],
            specifications = {}
        } = data;

        if (!category_name || !name || !price) {
            return NextResponse.json({ success: false, message: "Category, Name & Price Required." }, { status: 400 });
        }

        const [category] = await db
            .select()
            .from(categories)
            .where(eq(categories.name, category_name))
            .limit(1);

        if (!category) return NextResponse.json({ success: false, message: "Category Not Found" }, { status: 400 });

        let finalMaterial = material;
        if (variants && variants.length > 0) {
            finalMaterial = [...new Set(variants.map((v) => v.material).filter(Boolean))].join(", ");
        }

        // Perform all Cloudinary uploads OUTSIDE the DB transaction
        let craftsmanshipVideoUrl = "";
        if (craftsmanship_video) {
            craftsmanshipVideoUrl = await saveFile(craftsmanship_video, "craftsmanship_videos");
        }

        const productId = crypto.randomUUID();

        const variantPromises = variants.map(async (v) => {
            const variantId = crypto.randomUUID();
            const variantMediaList = v.media || [];

            const uploadedMedia = (
                await Promise.all(
                    variantMediaList.map(async (vm) => {
                        const input = vm.fileData || vm.media_url || vm.url;
                        if (!input) return null;
                        const uploadedUrl = await saveFile(input);
                        const mediaType = (vm.fileType && vm.fileType.startsWith("video/")) || vm.media_type === "video" ? "video" : "image";
                        return {
                            product_id: productId,
                            variant_id: variantId,
                            media_url: uploadedUrl,
                            media_type: mediaType,
                            is_primary: Boolean(vm.is_primary),
                            is_hover: Boolean(vm.is_hover)
                        };
                    })
                )
            ).filter(Boolean);

            return {
                variantData: {
                    id: variantId,
                    product_id: productId,
                    material: v.material,
                    metal_type: v.metal_type || null,
                    metal_purity: v.metal_purity || null,
                    metal_color: v.metal_color || null,
                    metal_weight: v.metal_weight ? Number(v.metal_weight) : null,
                    gemstone_type: v.gemstone_type || "None",
                    gemstone_tcw: v.gemstone_tcw ? Number(v.gemstone_tcw) : null,
                    gemstone_color: v.gemstone_color || null,
                    gemstone_clarity: v.gemstone_clarity || null,
                    gemstone_cut: v.gemstone_cut || null,
                    gemstone_shape: v.gemstone_shape || null,
                    gemstone_setting: v.gemstone_setting || null,
                    gemstone_center_carat: v.gemstone_center_carat ? Number(v.gemstone_center_carat) : null,
                    gemstone_cert_agency: v.gemstone_cert_agency || null,
                    gemstone_cert_number: v.gemstone_cert_number || null,
                    description: v.description || null,
                    price: Number(v.price) || Number(price),
                    stock: Number(v.stock) || 0
                },
                mediaItems: uploadedMedia
            };
        });

        const genericMediaPromises = media.map(async (gm) => {
            const input = gm.fileData || gm.media_url || gm.url;
            if (!input) return null;
            const uploadedUrl = await saveFile(input);
            const mediaType = (gm.fileType && gm.fileType.startsWith("video/")) || gm.media_type === "video" ? "video" : "image";
            return {
                product_id: productId,
                variant_id: null,
                media_url: uploadedUrl,
                media_type: mediaType,
                is_primary: Boolean(gm.is_primary),
                is_hover: Boolean(gm.is_hover)
            };
        });

        const [resolvedVariants, resolvedGenericMedia] = await Promise.all([
            Promise.all(variantPromises),
            Promise.all(genericMediaPromises)
        ]);

        // Atomic DB write
        await db.transaction(async (tx) => {
            await tx.insert(products).values({
                id: productId,
                category_id: category.id,
                name,
                description: description || null,
                price: Number(price),
                material: finalMaterial || null,
                gender: gender || null,
                craftsmanship_video: craftsmanshipVideoUrl,
                is_active: is_active !== undefined ? Boolean(is_active) : true,
                specifications: specifications || {}
            });

            if (resolvedVariants.length > 0) {
                await tx.insert(productVariants).values(resolvedVariants.map((r) => r.variantData));
                const allVariantMedia = resolvedVariants.flatMap((r) => r.mediaItems);
                if (allVariantMedia.length > 0) {
                    await tx.insert(productImages).values(allVariantMedia);
                }
            }

            const validGenericMedia = resolvedGenericMedia.filter(Boolean);
            if (validGenericMedia.length > 0) {
                await tx.insert(productImages).values(validGenericMedia);
            }
        });

        return NextResponse.json({ success: true, message: "Product added successfully" }, { status: 201 });
    } catch (error) {
        console.error("Error Adding Products:", error);
        return NextResponse.json({ message: "Error In Backend API Call" }, { status: 500 });
    }
}

export async function PUT(request) {
    const auth = await verifyAdminFromRequest(request);
    if (!auth.ok) {
        return NextResponse.json({ message: auth.message }, { status: auth.status });
    }
    try {
        const db = await connectDB();
        const data = await request.json();

        const {
            id,
            name,
            category_name,
            description,
            price,
            material,
            gender,
            craftsmanship_video,
            is_active,
            variants = [],
            media = [],
            specifications = {}
        } = data;

        if (!id) return NextResponse.json({ success: false, message: "Product Id Not Found" }, { status: 400 });
        if (!isValidId(id)) {
            return NextResponse.json({ success: false, message: "Invalid Product ID format" }, { status: 400 });
        }

        const isStatusToggleOnly = !name && !category_name && !price;

        let categoryId = null;
        if (category_name) {
            const [category] = await db
                .select({ id: categories.id })
                .from(categories)
                .where(eq(categories.name, category_name))
                .limit(1);
            if (category) categoryId = category.id;
        }

        const updateFields = { updated_at: new Date() };
        if (categoryId) updateFields.category_id = categoryId;
        if (name) updateFields.name = name;
        if (description !== undefined && description !== null) updateFields.description = description;
        if (price) updateFields.price = Number(price);

        let finalMaterial = material;
        if (variants && variants.length > 0) {
            finalMaterial = [...new Set(variants.map((v) => v.material).filter(Boolean))].join(", ");
        }
        if (finalMaterial !== undefined) updateFields.material = finalMaterial;
        if (gender !== undefined) updateFields.gender = gender;
        if (craftsmanship_video !== undefined) {
            updateFields.craftsmanship_video = craftsmanship_video
                ? await saveFile(craftsmanship_video, "craftsmanship_videos")
                : "";
        }
        if (is_active !== undefined) updateFields.is_active = Boolean(is_active);
        if (specifications !== undefined) updateFields.specifications = specifications;

        if (isStatusToggleOnly) {
            await db.update(products).set(updateFields).where(eq(products.id, id));
            return NextResponse.json({ success: true, message: "Product status updated successfully" }, { status: 200 });
        }

        const currentVariants = await db
            .select({ id: productVariants.id })
            .from(productVariants)
            .where(eq(productVariants.product_id, id));
        const currentVariantIds = currentVariants.map((v) => v.id);
        const incomingVariantIds = variants.map((v) => v.id || v._id).filter((vId) => isValidId(vId));
        const toDelete = currentVariantIds.filter((vId) => !incomingVariantIds.includes(vId));

        // Upload all media OUTSIDE the DB transaction
        const variantPromises = variants.map(async (v) => {
            let variantId = v.id || v._id;
            const isUpdate = isValidId(variantId);

            if (!isUpdate) {
                variantId = crypto.randomUUID();
            }

            const variantMediaList = v.media || [];
            const uploadedMedia = (
                await Promise.all(
                    variantMediaList.map(async (vm) => {
                        const input = vm.fileData || vm.media_url || vm.url;
                        if (!input) return null;
                        const uploadedUrl = await saveFile(input);
                        const mediaType = (vm.fileType && vm.fileType.startsWith("video/")) || vm.media_type === "video" ? "video" : "image";
                        return {
                            product_id: id,
                            variant_id: variantId,
                            media_url: uploadedUrl,
                            media_type: mediaType,
                            is_primary: Boolean(vm.is_primary),
                            is_hover: Boolean(vm.is_hover)
                        };
                    })
                )
            ).filter(Boolean);

            return {
                variantId,
                isUpdate,
                variantData: {
                    material: v.material,
                    metal_type: v.metal_type || null,
                    metal_purity: v.metal_purity || null,
                    metal_color: v.metal_color || null,
                    metal_weight: v.metal_weight ? Number(v.metal_weight) : null,
                    gemstone_type: v.gemstone_type || "None",
                    gemstone_tcw: v.gemstone_tcw ? Number(v.gemstone_tcw) : null,
                    gemstone_color: v.gemstone_color || null,
                    gemstone_clarity: v.gemstone_clarity || null,
                    gemstone_cut: v.gemstone_cut || null,
                    gemstone_shape: v.gemstone_shape || null,
                    gemstone_setting: v.gemstone_setting || null,
                    gemstone_center_carat: v.gemstone_center_carat ? Number(v.gemstone_center_carat) : null,
                    gemstone_cert_agency: v.gemstone_cert_agency || null,
                    gemstone_cert_number: v.gemstone_cert_number || null,
                    description: v.description || null,
                    price: Number(v.price) || Number(price),
                    stock: Number(v.stock) || 0
                },
                mediaItems: uploadedMedia
            };
        });

        const genericMediaPromises = media.map(async (gm) => {
            const input = gm.fileData || gm.media_url || gm.url;
            if (!input) return null;
            const uploadedUrl = await saveFile(input);
            const mediaType = (gm.fileType && gm.fileType.startsWith("video/")) || gm.media_type === "video" ? "video" : "image";
            return {
                product_id: id,
                variant_id: null,
                media_url: uploadedUrl,
                media_type: mediaType,
                is_primary: Boolean(gm.is_primary),
                is_hover: Boolean(gm.is_hover)
            };
        });

        const [resolvedVariants, resolvedGenericMedia] = await Promise.all([
            Promise.all(variantPromises),
            Promise.all(genericMediaPromises)
        ]);

        // Atomic DB sync
        await db.transaction(async (tx) => {
            await tx.update(products).set(updateFields).where(eq(products.id, id));

            if (toDelete.length > 0) {
                await tx.delete(productImages).where(inArray(productImages.variant_id, toDelete));
                await tx.delete(productVariants).where(inArray(productVariants.id, toDelete));
            }

            for (const item of resolvedVariants) {
                if (item.isUpdate) {
                    await tx
                        .update(productVariants)
                        .set(item.variantData)
                        .where(and(eq(productVariants.id, item.variantId), eq(productVariants.product_id, id)));
                } else {
                    await tx.insert(productVariants).values({
                        id: item.variantId,
                        product_id: id,
                        ...item.variantData
                    });
                }

                await tx.delete(productImages).where(eq(productImages.variant_id, item.variantId));
                if (item.mediaItems.length > 0) {
                    await tx.insert(productImages).values(item.mediaItems);
                }
            }

            await tx
                .delete(productImages)
                .where(and(eq(productImages.product_id, id), isNull(productImages.variant_id)));

            const validGenericMedia = resolvedGenericMedia.filter(Boolean);
            if (validGenericMedia.length > 0) {
                await tx.insert(productImages).values(validGenericMedia);
            }
        });

        return NextResponse.json({ success: true, message: "Product updated successfully" }, { status: 200 });
    } catch (error) {
        console.error("Error Editing Products:", error);
        return NextResponse.json({ message: "Error In Backend API Call" }, { status: 500 });
    }
}

export async function DELETE(request) {
    const auth = await verifyAdminFromRequest(request);
    if (!auth.ok) {
        return NextResponse.json({ message: auth.message }, { status: auth.status });
    }
    try {
        const db = await connectDB();
        const body = await request.json();
        const { product_id } = body;

        if (!product_id) return NextResponse.json({ success: false, message: "Product id Not Found" }, { status: 400 });
        if (!isValidId(product_id)) {
            return NextResponse.json({ success: false, message: "Invalid Product ID format" }, { status: 400 });
        }

        const [product] = await db.select().from(products).where(eq(products.id, product_id)).limit(1);
        if (!product) return NextResponse.json({ success: false, message: "Product not found" }, { status: 404 });
        if (product.is_active) return NextResponse.json({ success: false, message: "Deactivate product first" }, { status: 400 });

        await db
            .update(products)
            .set({ is_deleted: true, updated_at: new Date() })
            .where(eq(products.id, product_id));

        return NextResponse.json({ success: true, message: "Product Deleted Successfully" }, { status: 200 });
    } catch (error) {
        console.error("Error Deleting Products:", error);
        return NextResponse.json({ message: "Error In Backend API Call" }, { status: 500 });
    }
}
