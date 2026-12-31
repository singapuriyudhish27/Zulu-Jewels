import { eq } from 'drizzle-orm';
import { connectDB } from '@/lib/db';
import { categories, products } from '@/db/schema';

export const dynamic = 'force-dynamic';

export default async function sitemap() {
  const baseUrl = 'https://www.zulujewellers.com';

  const routes = [
    '',
    '/Pages',
    '/Pages/about',
    '/Pages/contact',
    '/Pages/custom',
    '/Pages/Products',
  ].map((route) => ({
    url: `${baseUrl}${route}`,
    lastModified: new Date(),
    changeFrequency: 'daily',
    priority: route === '' || route === '/Pages' ? 1.0 : 0.8,
  }));

  try {
    const db = await connectDB();

    const catRows = await db.select({ id: categories.id }).from(categories);
    const categoryRoutes = catRows.map((cat) => ({
      url: `${baseUrl}/Pages/Products?category=${cat.id}`,
      lastModified: new Date(),
      changeFrequency: 'weekly',
      priority: 0.7,
    }));

    const prodRows = await db
      .select({ id: products.id, updated_at: products.updated_at })
      .from(products)
      .where(eq(products.is_deleted, false))
      .limit(5000);

    const productRoutes = prodRows.map((prod) => ({
      url: `${baseUrl}/Pages/Products/${prod.id}`,
      lastModified: prod.updated_at || new Date(),
      changeFrequency: 'weekly',
      priority: 0.6,
    }));

    return [...routes, ...categoryRoutes, ...productRoutes];
  } catch (error) {
    console.error('Error generating sitemap:', error);
    return routes;
  }
}
