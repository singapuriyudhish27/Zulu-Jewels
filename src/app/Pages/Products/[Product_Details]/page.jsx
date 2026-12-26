import { Suspense } from 'react';
import { and, eq } from 'drizzle-orm';
import ProductDetailsClient from './ProductDetailsClient';
import { connectDB } from '@/lib/db';
import { products, productImages } from '@/db/schema';
import { isValidId } from '@/lib/validators';
import PageLoader from '@/components/common/PageLoader';

const BASE_URL = process.env.NEXT_PUBLIC_BASE_URL || 'https://www.zulujewels.com';

export async function generateMetadata({ params }) {
  const { Product_Details: id } = await params;

  if (!isValidId(id)) {
    return {
      title: 'Product Not Found | Zulu Jewels',
      description: 'The requested product could not be found.',
    };
  }

  try {
    const db = await connectDB();
    const [product] = await db
      .select({
        name: products.name,
        description: products.description,
        price: products.price,
        material: products.material,
        category_id: products.category_id,
        is_active: products.is_active,
        is_deleted: products.is_deleted,
      })
      .from(products)
      .where(eq(products.id, id))
      .limit(1);

    if (!product || product.is_deleted || !product.is_active) {
      return {
        title: 'Product Not Found | Zulu Jewels',
        description: 'The requested product could not be found.',
      };
    }

    const [primaryImage] = await db
      .select({ media_url: productImages.media_url })
      .from(productImages)
      .where(and(eq(productImages.product_id, id), eq(productImages.is_primary, true)))
      .limit(1);

    const ogImage = primaryImage?.media_url || `${BASE_URL}/og-default.jpg`;
    const title = `${product.name} | Zulu Jewels`;
    const description = product.description
      ? product.description.slice(0, 160).replace(/\n/g, ' ')
      : `Shop ${product.name} – premium ${product.material || 'fine jewellery'} from Zulu Jewels.`;

    return {
      title,
      description,
      openGraph: {
        title,
        description,
        url: `${BASE_URL}/Pages/Products/${id}`,
        siteName: 'Zulu Jewels',
        images: [{ url: ogImage, width: 1200, height: 630, alt: product.name }],
        type: 'website',
      },
      twitter: {
        card: 'summary_large_image',
        title,
        description,
        images: [ogImage],
      },
      alternates: {
        canonical: `${BASE_URL}/Pages/Products/${id}`,
      },
      other: {
        'product:price:amount': String(product.price || ''),
        'product:price:currency': 'INR',
      },
    };
  } catch {
    return {
      title: 'Zulu Jewels – Fine Diamond Jewellery',
      description: 'Discover exquisite handcrafted diamond jewellery at Zulu Jewels.',
    };
  }
}

export default function ProductDetailsPage() {
  return (
    <Suspense fallback={<PageLoader label="Preparing your jewellery" />}>
      <ProductDetailsClient />
    </Suspense>
  );
}
