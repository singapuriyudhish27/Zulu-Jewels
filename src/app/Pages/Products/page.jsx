import ProductsClient from './ProductsClient';
import { and, asc, desc, eq, ilike, inArray, or } from "drizzle-orm";
import { connectDB } from "@/lib/db";
import { categories, products, productImages } from "@/db/schema";
import { isValidId } from "@/lib/validators";

export const revalidate = 60;

async function getProductsData(categoryId, search) {
  try {
    const db = await connectDB();

    let cats;
    if (categoryId) {
      if (!isValidId(categoryId)) return [];
      cats = await db
        .select({
          id: categories.id,
          name: categories.name,
          image_url: categories.image_url,
        })
        .from(categories)
        .where(eq(categories.id, categoryId))
        .orderBy(asc(categories.name));
    } else {
      cats = await db
        .select({
          id: categories.id,
          name: categories.name,
          image_url: categories.image_url,
        })
        .from(categories)
        .orderBy(asc(categories.name));
    }

    if (!cats.length) return [];

    const catIds = cats.map((c) => c.id);
    const conditions = [
      eq(products.is_deleted, false),
      inArray(products.category_id, catIds),
    ];

    if (search) {
      const pattern = `%${search.slice(0, 60).trim()}%`;
      if (pattern.length > 2) {
        conditions.push(or(ilike(products.name, pattern), ilike(products.description, pattern)));
      }
    }

    const productRows = await db
      .select({
        id: products.id,
        category_id: products.category_id,
        name: products.name,
        description: products.description,
        price: products.price,
        is_active: products.is_active,
        gender: products.gender,
        created_at: products.created_at,
        updated_at: products.updated_at,
      })
      .from(products)
      .where(and(...conditions))
      .orderBy(desc(products.created_at));

    const productIds = productRows.map((p) => p.id);

    const images = productIds.length > 0
      ? await db
          .select({
            id: productImages.id,
            product_id: productImages.product_id,
            variant_id: productImages.variant_id,
            media_url: productImages.media_url,
            is_primary: productImages.is_primary,
            is_hover: productImages.is_hover,
          })
          .from(productImages)
          .where(inArray(productImages.product_id, productIds))
          .orderBy(asc(productImages.variant_id), asc(productImages.media_url))
      : [];

    const imagesMap = {};
    for (const img of images) {
      if (!imagesMap[img.product_id]) imagesMap[img.product_id] = [];
      imagesMap[img.product_id].push({
        id: img.id,
        variant_id: img.variant_id || null,
        image_url: img.media_url,
        is_primary: Boolean(img.is_primary),
        is_hover: Boolean(img.is_hover),
      });
    }

    const productsByCat = {};
    for (const p of productRows) {
      if (!p.category_id) continue;
      if (!productsByCat[p.category_id]) productsByCat[p.category_id] = [];
      productsByCat[p.category_id].push({
        id: p.id,
        category_id: p.category_id,
        name: p.name,
        description: p.description,
        price: p.price,
        is_active: p.is_active,
        gender: p.gender,
        created_at: p.created_at ? new Date(p.created_at).toISOString() : null,
        updated_at: p.updated_at ? new Date(p.updated_at).toISOString() : null,
        images: imagesMap[p.id] || [],
        swatches: []
      });
    }

    const categoriesResult = [];
    for (const cat of cats) {
      const catProducts = productsByCat[cat.id] || [];
      if (catProducts.length > 0 || !search) {
        categoriesResult.push({
          id: cat.id,
          name: cat.name,
          image: cat.image_url,
          products: catProducts
        });
      }
    }

    return categoriesResult;
  } catch (error) {
    console.error("Error fetching products server-side:", error);
    return [];
  }
}

export async function generateMetadata({ searchParams }) {
  const { category, search } = await searchParams;
  let categoryName = 'All Collections';

  if (category && isValidId(category)) {
    try {
      const db = await connectDB();
      const [cat] = await db
        .select({ name: categories.name })
        .from(categories)
        .where(eq(categories.id, category))
        .limit(1);
      if (cat) categoryName = cat.name;
    } catch {}
  }

  const title = search
    ? `Search Results for "${search}" | Zulu Jewellers`
    : `${categoryName} | Premium Lab-Grown Diamonds | Zulu Jewellers`;

  const description = search
    ? `Browse search results for "${search}" at Zulu Jewellers. Find sustainable, beautifully crafted lab-grown diamonds.`
    : `Explore the Zulu Jewellers ${categoryName} Collection. Certified lab-grown diamond rings, earrings, pendants, and bracelets.`;

  const canonicalUrl = category
    ? `https://zulujewellers.com/Pages/Products?category=${category}`
    : 'https://zulujewellers.com/Pages/Products';

  return {
    title,
    description,
    alternates: { canonical: canonicalUrl },
    openGraph: {
      title,
      description,
      url: canonicalUrl,
      siteName: 'Zulu Jewellers',
      type: 'website',
    },
    twitter: {
      card: 'summary',
      title,
      description,
    }
  };
}

export default async function ProductsPage({ searchParams }) {
  const { category, search } = await searchParams;
  const catList = await getProductsData(category, search);

  return <ProductsClient initialCategories={catList} />;
}
