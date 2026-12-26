import HomePageClient from './HomePageClient';
import { desc, eq, inArray } from "drizzle-orm";
import { connectDB } from "@/lib/db";
import { categories, products, productImages } from "@/db/schema";

export const revalidate = 300; // 5 minutes cache

async function getHomePageData() {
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
      .orderBy(desc(products.created_at))
      .limit(700);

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
        created_at: p.created_at ? new Date(p.created_at).toISOString() : null,
        images: images.map((img) => ({
          id: img.id,
          image_url: img.media_url,
          is_primary: Boolean(img.is_primary),
          is_hover: Boolean(img.is_hover),
        })),
      });
    }

    const mapping = {
      "Rings": "Timeless Rings",
      "Earrings": "Statement Earrings",
      "Necklaces": "Timeless Neckline Elegance",
      "Bracelets": "Minimal & Statement Bracelets",
      "Pendants": "Pendants",
      "Watches": "Watches",
      "Anklets": "Anklets"
    };

    const formattedSections = catRows
      .map((cat) => ({
        id: cat.id,
        title: mapping[cat.name] || cat.name,
        name: cat.name,
        products: (productsMap[cat.id] || []).slice(0, 10)
      }))
      .filter((section) => section.products.length > 0);

    const dbCollections = catRows.map((cat) => ({
      id: cat.id,
      name: cat.name,
      img: cat.image_url || "/Home Page/Most Loved Pieces/Frame 122.png"
    }));

    return {
      sections: formattedSections,
      collections: dbCollections
    };
  } catch (error) {
    console.error("Error fetching homepage data server-side:", error);
    return { sections: [], collections: [] };
  }
}

export const metadata = {
  title: 'Zulu Jewellers | Premium Lab-Grown Diamonds & Fine Jewelry',
  description: "Discover timeless fine jewellery and certified lab-grown diamonds crafted with exceptional beauty and modern sophistication.",
  openGraph: {
    title: 'Zulu Jewellers | Premium Lab-Grown Diamonds',
    description: "Discover timeless fine jewellery and certified lab-grown diamonds crafted with exceptional beauty.",
    type: 'website',
  }
};

export default async function HomePage() {
  const { sections, collections } = await getHomePageData();

  return (
    <HomePageClient
      initialSections={sections}
      initialCollections={collections}
    />
  );
}
