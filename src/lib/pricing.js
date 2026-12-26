import { eq, inArray } from "drizzle-orm";
import { connectDB } from "@/lib/db";
import { products, productVariants, cartItems } from "@/db/schema";

export const GST_RATE_PERCENT = 3; // 3% GST on luxury jewellery in India
export const STANDARD_SHIPPING_FEE_PAISE = 0; // Complimentary free worldwide shipping

/**
 * Calculates server-authoritative order pricing using 100% integer minor units (paise).
 * Eliminates floating point drift across taxes, discounts, and line-item sums.
 */
export async function calculateOrderPricing({ userId, specificItem = null, promoCode = null }) {
  const db = await connectDB();

  let subtotal_paise = 0;
  const items = [];
  let verifiedSpecificItem = null;

  if (specificItem) {
    let unitPrice = 0;
    if (specificItem.variantId) {
      const [variant] = await db
        .select()
        .from(productVariants)
        .where(eq(productVariants.id, specificItem.variantId))
        .limit(1);
      unitPrice = variant ? Number(variant.price || 0) : 0;
    }
    if (!unitPrice && specificItem.productId) {
      const [product] = await db
        .select()
        .from(products)
        .where(eq(products.id, specificItem.productId))
        .limit(1);
      unitPrice = product ? Number(product.price || 0) : 0;
    }

    const unit_price_paise = Math.round(Number(unitPrice || 0) * 100);

    if (unit_price_paise <= 0) {
      throw new Error("Invalid product or price could not be determined");
    }

    const quantity = Math.max(parseInt(specificItem.quantity || 1, 10), 1);
    const item_total_paise = unit_price_paise * quantity;
    subtotal_paise = item_total_paise;

    verifiedSpecificItem = {
      ...specificItem,
      quantity,
      price: unit_price_paise / 100,
      price_paise: unit_price_paise,
    };

    items.push({
      product_id: specificItem.productId,
      variant_id: specificItem.variantId || null,
      quantity,
      unit_price_paise,
      item_total_paise,
      unitPrice: unit_price_paise / 100,
      itemTotal: item_total_paise / 100,
    });
  } else {
    const userCartItems = await db
      .select()
      .from(cartItems)
      .where(eq(cartItems.user_id, userId));

    if (!userCartItems || userCartItems.length === 0) {
      throw new Error("Cart is empty");
    }

    const variantIds = [...new Set(userCartItems.map((c) => c.variant_id).filter(Boolean))];
    const productIds = [...new Set(userCartItems.map((c) => c.product_id).filter(Boolean))];

    const [variantRows, productRows] = await Promise.all([
      variantIds.length > 0
        ? db.select().from(productVariants).where(inArray(productVariants.id, variantIds))
        : [],
      productIds.length > 0
        ? db.select().from(products).where(inArray(products.id, productIds))
        : [],
    ]);

    const variantMap = new Map(variantRows.map((v) => [v.id, v]));
    const productMap = new Map(productRows.map((p) => [p.id, p]));

    for (const ci of userCartItems) {
      const variant = ci.variant_id ? variantMap.get(ci.variant_id) : null;
      const product = ci.product_id ? productMap.get(ci.product_id) : null;

      const unitPrice = variant ? Number(variant.price || 0) : product ? Number(product.price || 0) : 0;
      const unit_price_paise = Math.round(Number(unitPrice || 0) * 100);

      if (unit_price_paise > 0) {
        const quantity = Math.max(parseInt(ci.quantity || 1, 10), 1);
        const item_total_paise = unit_price_paise * quantity;
        subtotal_paise += item_total_paise;

        items.push({
          cartItemId: ci.id,
          product_id: ci.product_id,
          variant_id: ci.variant_id || null,
          quantity,
          unit_price_paise,
          item_total_paise,
          unitPrice: unit_price_paise / 100,
          itemTotal: item_total_paise / 100,
        });
      }
    }

    if (subtotal_paise <= 0) {
      throw new Error("Unable to calculate valid cart total");
    }
  }

  // Integer Minor Unit Discount Calculation: 5% off for ZULU5
  let discount_paise = 0;
  if (promoCode && typeof promoCode === "string" && promoCode.trim().toUpperCase() === "ZULU5") {
    discount_paise = Math.floor((subtotal_paise * 5) / 100);
  }

  // Integer Minor Unit Tax Calculation: 3% GST
  const taxable_paise = Math.max(0, subtotal_paise - discount_paise);
  const tax_paise = Math.floor((taxable_paise * GST_RATE_PERCENT) / 100);
  const shipping_paise = STANDARD_SHIPPING_FEE_PAISE;
  const total_paise = taxable_paise + tax_paise + shipping_paise;

  return {
    subtotal_paise,
    discount_paise,
    tax_paise,
    shipping_paise,
    total_paise,

    subtotal: subtotal_paise / 100,
    discount: discount_paise / 100,
    gst: tax_paise / 100,
    shipping: shipping_paise / 100,
    total: total_paise / 100,

    items,
    verifiedSpecificItem,
  };
}
