import { NextResponse } from "next/server";
import { and, count, eq, ne } from "drizzle-orm";
import { connectDB } from "@/lib/db";
import { categories, products } from "@/db/schema";
import { saveFile } from "@/lib/storage";
import { verifyAdminFromRequest } from "@/lib/adminAuth";
import { isValidId, isUniqueViolation } from "@/lib/validators";

export async function GET(request) {
    const auth = await verifyAdminFromRequest(request);
    if (!auth.ok) {
        return NextResponse.json({ message: auth.message }, { status: auth.status });
    }
    try {
        const db = await connectDB();
        const rows = await db.select().from(categories);
        return NextResponse.json({ success: true, categories: rows }, { status: 200 });
    } catch (error) {
        console.error("Error fetching categories:", error);
        return NextResponse.json({ success: false, message: "Error In Backend API Call" }, { status: 500 });
    }
}

export async function POST(request) {
    const auth = await verifyAdminFromRequest(request);
    if (!auth.ok) {
        return NextResponse.json({ message: auth.message }, { status: auth.status });
    }
    try {
        const db = await connectDB();
        const formData = await request.formData();

        const name = formData.get("name");
        const description = formData.get("description");
        const imageFile = formData.get("image");

        if (!name) {
            return NextResponse.json({ success: false, message: "Category Name Is Required" }, { status: 400 });
        }

        const imageUrl = await saveFile(imageFile, "categories");

        const [existing] = await db
            .select({ id: categories.id })
            .from(categories)
            .where(eq(categories.name, name))
            .limit(1);

        if (existing) {
            return NextResponse.json({ success: false, message: "Category already exists" }, { status: 409 });
        }

        const [newCategory] = await db
            .insert(categories)
            .values({
                name,
                image_url: imageUrl,
                description: description || null,
                available_materials: ["Gold", "Silver", "Diamond"]
            })
            .returning();

        return NextResponse.json({
            success: true,
            message: "Category added successfully",
            data: {
                id: newCategory.id,
                name,
                image_url: imageUrl,
                description
            }
        }, { status: 201 });
    } catch (error) {
        if (isUniqueViolation(error)) {
            return NextResponse.json({ success: false, message: "Category already exists" }, { status: 409 });
        }
        console.error("Error Adding Category:", error);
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
        const formData = await request.formData();

        const id = formData.get("id");
        const name = formData.get("name");
        const description = formData.get("description");
        const imageFile = formData.get("image");

        if (!id || !name || !isValidId(id)) {
            return NextResponse.json({ success: false, message: "Valid Category ID and Name are required" }, { status: 400 });
        }

        let imageUrl = formData.get("image_url");
        if (imageFile && typeof imageFile !== 'string') {
            imageUrl = await saveFile(imageFile, "categories");
        }

        const [existing] = await db
            .select({ id: categories.id })
            .from(categories)
            .where(and(eq(categories.name, name), ne(categories.id, id)))
            .limit(1);

        if (existing) {
            return NextResponse.json({ success: false, message: "Another category with this name already exists" }, { status: 409 });
        }

        await db
            .update(categories)
            .set({ name, image_url: imageUrl, description: description || null })
            .where(eq(categories.id, id));

        return NextResponse.json({ success: true, message: "Category updated successfully" }, { status: 200 });
    } catch (error) {
        console.error("Error Updating Category:", error);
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
        const { category_id } = body;

        if (!category_id || !isValidId(category_id)) {
            return NextResponse.json({ success: false, message: "Valid Category Id Is Required" }, { status: 400 });
        }

        const [existing] = await db
            .select({ id: categories.id })
            .from(categories)
            .where(eq(categories.id, category_id))
            .limit(1);

        if (!existing) {
            return NextResponse.json({ success: false, message: "Category Not Found" }, { status: 404 });
        }

        const [{ value: productCountRaw }] = await db
            .select({ value: count() })
            .from(products)
            .where(eq(products.category_id, category_id));

        if (Number(productCountRaw || 0) > 0) {
            return NextResponse.json({
                success: false,
                message: "Cannot delete category. Products are linked to this category"
            }, { status: 409 });
        }

        await db.delete(categories).where(eq(categories.id, category_id));

        return NextResponse.json({ success: true, message: "Category deleted successfully" }, { status: 200 });
    } catch (error) {
        console.error("Error Deleting Category:", error);
        return NextResponse.json({ message: "Error In Backend API Call" }, { status: 500 });
    }
}
