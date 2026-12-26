/**
 * Idempotent one-time MongoDB -> PostgreSQL data migration script for Zulu Jewels.
 *
 * Uses deterministic UUIDv5 seeded from each MongoDB ObjectId string so re-running
 * this script always produces identical UUIDs and skips already-migrated rows safely.
 *
 * Prerequisites:
 *   - PostgreSQL schema already migrated (`npm run db:migrate`)
 *   - Both MONGODB_URI and DATABASE_URL set in environment (or .env)
 *
 * Usage:
 *   npm run db:migrate-from-mongo
 */
const crypto = require('crypto');
const fs = require('fs');
const path = require('path');
const mongoose = require('mongoose');
const { Pool } = require('pg');

// Load .env if variables are not already in process.env
const envPath = path.join(process.cwd(), '.env');
if (fs.existsSync(envPath)) {
  for (const line of fs.readFileSync(envPath, 'utf8').split(/\r?\n/)) {
    const m = line.match(/^\s*([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.*)\s*$/);
    if (m && !process.env[m[1]]) {
      process.env[m[1]] = m[2].replace(/^['"]|['"]$/g, '');
    }
  }
}

// Fixed namespace UUID for deterministic Mongo ObjectId -> UUIDv5 conversion
const NAMESPACE_BYTES = Buffer.from('6ba7b8109dad11d180b400c04fd430c8', 'hex');

function objectIdToUuid(value) {
  if (!value) return null;
  const str = String(value).trim();
  if (!str) return null;
  // Already a UUID
  if (/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(str)) {
    return str.toLowerCase();
  }
  const hash = crypto.createHash('sha1').update(NAMESPACE_BYTES).update(str).digest();
  hash[6] = (hash[6] & 0x0f) | 0x50; // version 5
  hash[8] = (hash[8] & 0x3f) | 0x80; // RFC 4122 variant
  const hex = hash.subarray(0, 16).toString('hex');
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20, 32)}`;
}

function toDate(val, fallback = null) {
  if (!val) return fallback;
  const d = new Date(val);
  return Number.isNaN(d.getTime()) ? fallback : d.toISOString();
}

function toNum(val, fallback = null) {
  if (val === undefined || val === null || val === '') return fallback;
  const n = Number(val);
  return Number.isFinite(n) ? n : fallback;
}

function safeRef(idMapSet, value) {
  const mapped = objectIdToUuid(value);
  if (!mapped) return null;
  return idMapSet.has(mapped) ? mapped : null;
}

async function readCollection(mongoDb, candidates) {
  const existing = await mongoDb.listCollections().toArray();
  const names = new Set(existing.map((c) => c.name));
  for (const name of candidates) {
    if (names.has(name)) {
      const docs = await mongoDb.collection(name).find({}).toArray();
      return { name, docs };
    }
  }
  return { name: candidates[0], docs: [] };
}

async function migrate() {
  const MONGODB_URI = process.env.MONGODB_URL
  const DATABASE_URL = process.env.DATABASE_URL;

  if (!MONGODB_URI || !DATABASE_URL) {
    throw new Error('Both MONGODB_URI and DATABASE_URL must be set.');
  }

  console.log('[mongo->pg] Connecting to MongoDB and PostgreSQL...');
  await mongoose.connect(MONGODB_URI);
  const mongoDb = mongoose.connection.db;

  const useSsl =
    process.env.DATABASE_SSL === 'true' || DATABASE_URL.includes('sslmode=require');
  const pool = new Pool({
    connectionString: DATABASE_URL,
    max: 5,
    ...(useSsl
      ? { ssl: { rejectUnauthorized: process.env.DATABASE_SSL_REJECT_UNAUTHORIZED !== 'false' } }
      : {}),
  });

  const stats = [];
  const track = (table, mongoCount, pgCount, notes = '') => {
    stats.push({ table, mongoCount, pgCount, notes });
  };

  // Track migrated UUIDs so dangling references are handled cleanly
  const ids = {
    users: new Set(),
    categories: new Set(),
    shippingPartners: new Set(),
    customers: new Set(),
    products: new Set(),
    productVariants: new Set(),
    orders: new Set(),
    transactions: new Set(),
  };

  try {
    // 1. users
    {
      const { docs } = await readCollection(mongoDb, ['users']);
      for (const d of docs) {
        const id = objectIdToUuid(d._id);
        await pool.query(
          `INSERT INTO users (id, first_name, last_name, role, email, password_hash, phone, dob, is_active, is_verified, created_at, updated_at)
           VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12)
           ON CONFLICT (id) DO NOTHING`,
          [
            id,
            d.firstName || 'User',
            d.lastName || '',
            d.role || 'User',
            String(d.email || '').toLowerCase(),
            d.password_hash || '',
            d.phone || null,
            toDate(d.dob),
            d.is_active !== false,
            Boolean(d.is_verified),
            toDate(d.created_at || d.createdAt, new Date().toISOString()),
            toDate(d.updated_at || d.updatedAt, new Date().toISOString()),
          ]
        );
        ids.users.add(id);
      }
      const { rows } = await pool.query('SELECT COUNT(*)::int AS c FROM users');
      track('users', docs.length, rows[0].c);
    }

    // 2. categories
    {
      const { docs } = await readCollection(mongoDb, ['categories']);
      for (const d of docs) {
        const id = objectIdToUuid(d._id);
        await pool.query(
          `INSERT INTO categories (id, name, image_url, description, available_materials, created_at)
           VALUES ($1,$2,$3,$4,$5,$6)
           ON CONFLICT (id) DO NOTHING`,
          [
            id,
            d.name,
            d.image_url || null,
            d.description || null,
            Array.isArray(d.available_materials) ? d.available_materials : [],
            toDate(d.created_at || d.createdAt, new Date().toISOString()),
          ]
        );
        ids.categories.add(id);
      }
      const { rows } = await pool.query('SELECT COUNT(*)::int AS c FROM categories');
      track('categories', docs.length, rows[0].c);
    }

    // 3. shipping_partners
    {
      const { docs } = await readCollection(mongoDb, ['shippingpartners', 'shipping_partners']);
      for (const d of docs) {
        const id = objectIdToUuid(d._id);
        await pool.query(
          `INSERT INTO shipping_partners (id, partner_name, type, tracking_url, delivery_days, status, created_at)
           VALUES ($1,$2,$3,$4,$5,$6,$7)
           ON CONFLICT (id) DO NOTHING`,
          [
            id,
            d.partner_name || null,
            d.type || null,
            d.tracking_url || null,
            toNum(d.delivery_days, 7),
            d.status !== false,
            toDate(d.created_at || d.createdAt, new Date().toISOString()),
          ]
        );
        ids.shippingPartners.add(id);
      }
      const { rows } = await pool.query('SELECT COUNT(*)::int AS c FROM shipping_partners');
      track('shipping_partners', docs.length, rows[0].c);
    }

    // 4. coupons
    {
      const { docs } = await readCollection(mongoDb, ['coupons']);
      for (const d of docs) {
        await pool.query(
          `INSERT INTO coupons (id, coupon_code, discount, discount_type, min_order_amount, max_discount, valid_until, is_active, created_at)
           VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9)
           ON CONFLICT (id) DO NOTHING`,
          [
            objectIdToUuid(d._id),
            d.coupon_code,
            toNum(d.discount, 0),
            d.discount_type === '$' ? '$' : '%',
            toNum(d.min_order_amount),
            toNum(d.max_discount),
            toDate(d.valid_until),
            d.is_active !== false,
            toDate(d.created_at || d.createdAt, new Date().toISOString()),
          ]
        );
      }
      const { rows } = await pool.query('SELECT COUNT(*)::int AS c FROM coupons');
      track('coupons', docs.length, rows[0].c);
    }

    // 5. banners
    {
      const { docs } = await readCollection(mongoDb, ['banners']);
      for (const d of docs) {
        await pool.query(
          `INSERT INTO banners (id, title, location, status, created_at, updated_at)
           VALUES ($1,$2,$3,$4,$5,$6)
           ON CONFLICT (id) DO NOTHING`,
          [
            objectIdToUuid(d._id),
            d.title || 'Banner',
            d.location || null,
            d.status !== false,
            toDate(d.created_at || d.createdAt, new Date().toISOString()),
            toDate(d.updated_at || d.updatedAt, new Date().toISOString()),
          ]
        );
      }
      const { rows } = await pool.query('SELECT COUNT(*)::int AS c FROM banners');
      track('banners', docs.length, rows[0].c);
    }

    // 6. content_pages
    {
      const { docs } = await readCollection(mongoDb, ['contentpages', 'content_pages']);
      for (const d of docs) {
        await pool.query(
          `INSERT INTO content_pages (id, page_name, url, slug, content, pdf_url, social_links, status, created_at, updated_at)
           VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10)
           ON CONFLICT (id) DO NOTHING`,
          [
            objectIdToUuid(d._id),
            d.page_name || 'Page',
            d.url || null,
            d.slug || null,
            d.content || null,
            d.pdf_url || null,
            d.social_links ? JSON.stringify(d.social_links) : null,
            d.status !== false,
            toDate(d.createdAt || d.created_at, new Date().toISOString()),
            toDate(d.updated_at || d.updatedAt, new Date().toISOString()),
          ]
        );
      }
      const { rows } = await pool.query('SELECT COUNT(*)::int AS c FROM content_pages');
      track('content_pages', docs.length, rows[0].c);
    }

    // 7. payment_options
    {
      const { docs } = await readCollection(mongoDb, ['paymentoptions', 'payment_options']);
      for (const d of docs) {
        await pool.query(
          `INSERT INTO payment_options (id, category, bank_details, option_details, status, created_at)
           VALUES ($1,$2,$3,$4,$5,$6)
           ON CONFLICT (id) DO NOTHING`,
          [
            objectIdToUuid(d._id),
            d.category || null,
            d.bank_details ? JSON.stringify(d.bank_details) : null,
            d.option_details ? JSON.stringify(d.option_details) : null,
            d.status !== false,
            toDate(d.created_at || d.createdAt, new Date().toISOString()),
          ]
        );
      }
      const { rows } = await pool.query('SELECT COUNT(*)::int AS c FROM payment_options');
      track('payment_options', docs.length, rows[0].c);
    }

    // 8. admin_security (singleton id = 1)
    {
      const { docs } = await readCollection(mongoDb, ['adminsecurities', 'admin_security']);
      if (docs.length > 0) {
        const d = docs[0];
        await pool.query(
          `INSERT INTO admin_security (id, route_slug, rotated_at, updated_at)
           VALUES (1,$1,$2,$3)
           ON CONFLICT (id) DO UPDATE SET route_slug = EXCLUDED.route_slug, rotated_at = EXCLUDED.rotated_at, updated_at = EXCLUDED.updated_at`,
          [
            d.route_slug,
            toDate(d.rotated_at, new Date().toISOString()),
            toDate(d.updated_at || d.updatedAt, new Date().toISOString()),
          ]
        );
      }
      const { rows } = await pool.query('SELECT COUNT(*)::int AS c FROM admin_security');
      track('admin_security', Math.min(docs.length, 1), rows[0].c, 'singleton');
    }

    // 9. site_settings (singleton id = 1)
    {
      const { docs } = await readCollection(mongoDb, ['sitesettings', 'site_settings']);
      if (docs.length > 0) {
        const d = docs[0];
        await pool.query(
          `INSERT INTO site_settings (id, maintenance_enabled, maintenance_message, maintenance_starts_at, maintenance_ends_at, updated_at)
           VALUES (1,$1,$2,$3,$4,$5)
           ON CONFLICT (id) DO UPDATE SET
             maintenance_enabled = EXCLUDED.maintenance_enabled,
             maintenance_message = EXCLUDED.maintenance_message,
             maintenance_starts_at = EXCLUDED.maintenance_starts_at,
             maintenance_ends_at = EXCLUDED.maintenance_ends_at,
             updated_at = EXCLUDED.updated_at`,
          [
            Boolean(d.maintenance_enabled),
            d.maintenance_message || null,
            toDate(d.maintenance_starts_at),
            toDate(d.maintenance_ends_at),
            toDate(d.updated_at || d.updatedAt, new Date().toISOString()),
          ]
        );
      }
      const { rows } = await pool.query('SELECT COUNT(*)::int AS c FROM site_settings');
      track('site_settings', Math.min(docs.length, 1), rows[0].c, 'singleton');
    }

    // 10. user_addresses
    {
      const { docs } = await readCollection(mongoDb, ['useraddresses', 'user_addresses']);
      let skipped = 0;
      for (const d of docs) {
        const userId = safeRef(ids.users, d.user_id);
        if (!userId) { skipped++; continue; }
        await pool.query(
          `INSERT INTO user_addresses (id, user_id, address_line, is_default, created_at)
           VALUES ($1,$2,$3,$4,$5)
           ON CONFLICT (id) DO NOTHING`,
          [
            objectIdToUuid(d._id),
            userId,
            d.address_line || '',
            Boolean(d.is_default),
            toDate(d.created_at || d.createdAt, new Date().toISOString()),
          ]
        );
      }
      const { rows } = await pool.query('SELECT COUNT(*)::int AS c FROM user_addresses');
      track('user_addresses', docs.length, rows[0].c, skipped ? `${skipped} orphaned skipped` : '');
    }

    // 11. customers
    {
      const { docs } = await readCollection(mongoDb, ['customers']);
      for (const d of docs) {
        const id = objectIdToUuid(d._id);
        await pool.query(
          `INSERT INTO customers (id, user_id, customer_name, location, created_at)
           VALUES ($1,$2,$3,$4,$5)
           ON CONFLICT (id) DO NOTHING`,
          [
            id,
            safeRef(ids.users, d.user_id),
            d.customer_name || 'Customer',
            d.location || 'N/A',
            toDate(d.created_at || d.createdAt, new Date().toISOString()),
          ]
        );
        ids.customers.add(id);
      }
      const { rows } = await pool.query('SELECT COUNT(*)::int AS c FROM customers');
      track('customers', docs.length, rows[0].c);
    }

    // 12. products
    {
      const { docs } = await readCollection(mongoDb, ['products']);
      for (const d of docs) {
        const id = objectIdToUuid(d._id);
        await pool.query(
          `INSERT INTO products (id, category_id, name, description, price, material, gender, craftsmanship_video, is_active, is_deleted, specifications, created_at, updated_at)
           VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13)
           ON CONFLICT (id) DO NOTHING`,
          [
            id,
            safeRef(ids.categories, d.category_id),
            d.name || 'Unnamed Product',
            d.description || null,
            toNum(d.price, 0),
            d.material || null,
            d.gender || null,
            d.craftsmanship_video || '',
            d.is_active !== false,
            Boolean(d.is_deleted),
            JSON.stringify(d.specifications || {}),
            toDate(d.created_at || d.createdAt, new Date().toISOString()),
            toDate(d.updated_at || d.updatedAt, new Date().toISOString()),
          ]
        );
        ids.products.add(id);
      }
      const { rows } = await pool.query('SELECT COUNT(*)::int AS c FROM products');
      track('products', docs.length, rows[0].c);
    }

    // 13. shipping_zones
    {
      const { docs } = await readCollection(mongoDb, ['shippingzones', 'shipping_zones']);
      for (const d of docs) {
        await pool.query(
          `INSERT INTO shipping_zones (id, zone_name, areas, location, shipping_rate, delivery_time, partner_id, status, created_at)
           VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9)
           ON CONFLICT (id) DO NOTHING`,
          [
            objectIdToUuid(d._id),
            d.zone_name || null,
            d.areas || null,
            d.location || null,
            toNum(d.shipping_rate),
            d.delivery_time || null,
            safeRef(ids.shippingPartners, d.partner_id),
            d.status !== false,
            toDate(d.created_at || d.createdAt, new Date().toISOString()),
          ]
        );
      }
      const { rows } = await pool.query('SELECT COUNT(*)::int AS c FROM shipping_zones');
      track('shipping_zones', docs.length, rows[0].c);
    }

    // 14. inquiries
    {
      const { docs } = await readCollection(mongoDb, ['inquiries']);
      for (const d of docs) {
        await pool.query(
          `INSERT INTO inquiries (id, user_id, name, email, phone, inquiry_category, message, status, created_at)
           VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9)
           ON CONFLICT (id) DO NOTHING`,
          [
            objectIdToUuid(d._id),
            safeRef(ids.users, d.user_id),
            d.name || null,
            d.email || null,
            d.phone || null,
            d.inquiry_category || null,
            d.message || null,
            d.status || 'Unread',
            toDate(d.created_at || d.createdAt, new Date().toISOString()),
          ]
        );
      }
      const { rows } = await pool.query('SELECT COUNT(*)::int AS c FROM inquiries');
      track('inquiries', docs.length, rows[0].c);
    }

    // 15. product_variants
    {
      const { docs } = await readCollection(mongoDb, ['productvariants', 'product_variants']);
      let skipped = 0;
      for (const d of docs) {
        const productId = safeRef(ids.products, d.product_id);
        if (!productId) { skipped++; continue; }
        const id = objectIdToUuid(d._id);
        await pool.query(
          `INSERT INTO product_variants (
            id, product_id, material, metal_type, metal_purity, metal_color, metal_weight,
            gemstone_type, gemstone_tcw, gemstone_color, gemstone_clarity, gemstone_cut,
            gemstone_shape, gemstone_setting, gemstone_center_carat, gemstone_cert_agency,
            gemstone_cert_number, description, price, stock, is_active, created_at
          ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18,$19,$20,$21,$22)
          ON CONFLICT (id) DO NOTHING`,
          [
            id,
            productId,
            d.material || 'Default',
            d.metal_type || null,
            d.metal_purity || null,
            d.metal_color || null,
            toNum(d.metal_weight),
            d.gemstone_type || 'None',
            toNum(d.gemstone_tcw),
            d.gemstone_color || null,
            d.gemstone_clarity || null,
            d.gemstone_cut || null,
            d.gemstone_shape || null,
            d.gemstone_setting || null,
            toNum(d.gemstone_center_carat),
            d.gemstone_cert_agency || null,
            d.gemstone_cert_number || null,
            d.description || null,
            toNum(d.price),
            Math.max(0, toNum(d.stock, 0)),
            d.is_active !== false,
            toDate(d.created_at || d.createdAt, new Date().toISOString()),
          ]
        );
        ids.productVariants.add(id);
      }
      const { rows } = await pool.query('SELECT COUNT(*)::int AS c FROM product_variants');
      track('product_variants', docs.length, rows[0].c, skipped ? `${skipped} orphaned skipped` : '');
    }

    // 16. product_images
    {
      const { docs } = await readCollection(mongoDb, ['productimages', 'product_images']);
      let skipped = 0;
      for (const d of docs) {
        const productId = safeRef(ids.products, d.product_id);
        if (!productId) { skipped++; continue; }
        await pool.query(
          `INSERT INTO product_images (id, product_id, variant_id, media_url, media_type, is_primary, is_hover, created_at)
           VALUES ($1,$2,$3,$4,$5,$6,$7,$8)
           ON CONFLICT (id) DO NOTHING`,
          [
            objectIdToUuid(d._id),
            productId,
            safeRef(ids.productVariants, d.variant_id),
            d.media_url,
            d.media_type === 'video' ? 'video' : 'image',
            Boolean(d.is_primary),
            Boolean(d.is_hover),
            toDate(d.created_at || d.createdAt, new Date().toISOString()),
          ]
        );
      }
      const { rows } = await pool.query('SELECT COUNT(*)::int AS c FROM product_images');
      track('product_images', docs.length, rows[0].c, skipped ? `${skipped} orphaned skipped` : '');
    }

    // 17. cart_items
    {
      const { docs } = await readCollection(mongoDb, ['cartitems', 'cart_items']);
      let skipped = 0;
      for (const d of docs) {
        const userId = safeRef(ids.users, d.user_id);
        const productId = safeRef(ids.products, d.product_id);
        if (!userId || !productId) { skipped++; continue; }
        await pool.query(
          `INSERT INTO cart_items (id, user_id, product_id, variant_id, quantity, created_at)
           VALUES ($1,$2,$3,$4,$5,$6)
           ON CONFLICT DO NOTHING`,
          [
            objectIdToUuid(d._id),
            userId,
            productId,
            safeRef(ids.productVariants, d.variant_id),
            Math.max(1, toNum(d.quantity, 1)),
            toDate(d.created_at || d.createdAt, new Date().toISOString()),
          ]
        );
      }
      const { rows } = await pool.query('SELECT COUNT(*)::int AS c FROM cart_items');
      track('cart_items', docs.length, rows[0].c, skipped ? `${skipped} orphaned skipped` : '');
    }

    // 18. user_likes
    {
      const { docs } = await readCollection(mongoDb, ['userlikes', 'user_likes']);
      let skipped = 0;
      for (const d of docs) {
        const userId = safeRef(ids.users, d.user_id);
        const productId = safeRef(ids.products, d.product_id);
        if (!userId || !productId) { skipped++; continue; }
        await pool.query(
          `INSERT INTO user_likes (id, user_id, product_id, variant_id, is_custom, created_at)
           VALUES ($1,$2,$3,$4,$5,$6)
           ON CONFLICT DO NOTHING`,
          [
            objectIdToUuid(d._id),
            userId,
            productId,
            safeRef(ids.productVariants, d.variant_id),
            Boolean(d.is_custom),
            toDate(d.created_at || d.createdAt, new Date().toISOString()),
          ]
        );
      }
      const { rows } = await pool.query('SELECT COUNT(*)::int AS c FROM user_likes');
      track('user_likes', docs.length, rows[0].c, skipped ? `${skipped} orphaned skipped` : '');
    }

    // 19. checkout_sessions (remap product_id/variant_id inside JSONB items array)
    {
      const { docs } = await readCollection(mongoDb, ['checkoutsessions', 'checkout_sessions']);
      let skipped = 0;
      for (const d of docs) {
        const userId = safeRef(ids.users, d.user_id);
        if (!userId) { skipped++; continue; }
        const remappedItems = Array.isArray(d.items)
          ? d.items.map((it) => ({
              ...it,
              product_id: objectIdToUuid(it.product_id),
              variant_id: objectIdToUuid(it.variant_id),
            }))
          : [];
        await pool.query(
          `INSERT INTO checkout_sessions (id, checkout_id, user_id, items, pricing, shipping_address, provider, provider_order_id, status, expires_at, created_at, updated_at)
           VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12)
           ON CONFLICT (id) DO NOTHING`,
          [
            objectIdToUuid(d._id),
            d.checkout_id,
            userId,
            JSON.stringify(remappedItems),
            JSON.stringify(d.pricing || {}),
            d.shipping_address || '',
            d.provider || null,
            d.provider_order_id || null,
            d.status || 'OPEN',
            toDate(d.expires_at, new Date().toISOString()),
            toDate(d.created_at || d.createdAt, new Date().toISOString()),
            toDate(d.updated_at || d.updatedAt, new Date().toISOString()),
          ]
        );
      }
      const { rows } = await pool.query('SELECT COUNT(*)::int AS c FROM checkout_sessions');
      track('checkout_sessions', docs.length, rows[0].c, skipped ? `${skipped} orphaned skipped` : '');
    }

    // 20. orders
    let mongoOrdersTotalPaise = 0;
    {
      const { docs } = await readCollection(mongoDb, ['orders']);
      for (const d of docs) {
        const id = objectIdToUuid(d._id);
        mongoOrdersTotalPaise += toNum(d.total_paise, 0);
        await pool.query(
          `INSERT INTO orders (
            id, customer_id, checkout_id, order_date, payment_method, provider,
            payment_key, payment_id, receipt_url, shipping_address, is_paid,
            subtotal_paise, discount_paise, tax_paise, shipping_paise, total_paise,
            status, is_refunded, refund_status, refund_id, refund_amount_paise, refund_reason,
            shipping_partner, tracking_url, expected_delivery_date,
            delivery_received, delivery_remarks, delivery_feedback, delivery_confirmed_at, created_at
          ) VALUES (
            $1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18,$19,$20,$21,$22,$23,$24,$25,$26,$27,$28,$29,$30
          ) ON CONFLICT (id) DO NOTHING`,
          [
            id,
            safeRef(ids.customers, d.customer_id),
            d.checkout_id || null,
            toDate(d.order_date, new Date().toISOString()),
            d.payment_method || null,
            d.provider || null,
            d.payment_key || null,
            d.payment_id || null,
            d.receipt_url || null,
            d.shipping_address || null,
            Boolean(d.is_paid),
            toNum(d.subtotal_paise),
            toNum(d.discount_paise, 0),
            toNum(d.tax_paise, 0),
            toNum(d.shipping_paise, 0),
            toNum(d.total_paise),
            d.status || 'Processing',
            Boolean(d.is_refunded),
            d.refund_status || 'NONE',
            d.refund_id || null,
            toNum(d.refund_amount_paise, 0),
            d.refund_reason || null,
            d.shipping_partner || null,
            d.tracking_url || null,
            toDate(d.expected_delivery_date),
            d.delivery_received !== undefined ? d.delivery_received : null,
            d.delivery_remarks || null,
            d.delivery_feedback || null,
            toDate(d.delivery_confirmed_at),
            toDate(d.created_at || d.createdAt, new Date().toISOString()),
          ]
        );
        ids.orders.add(id);
      }
      const { rows } = await pool.query('SELECT COUNT(*)::int AS c, COALESCE(SUM(total_paise),0)::bigint AS s FROM orders');
      track('orders', docs.length, rows[0].c, `mongo paise=${mongoOrdersTotalPaise}, pg paise=${rows[0].s}`);
    }

    // 21. order_items
    {
      const { docs } = await readCollection(mongoDb, ['orderitems', 'order_items']);
      let skipped = 0;
      for (const d of docs) {
        const orderId = safeRef(ids.orders, d.order_id);
        const productId = safeRef(ids.products, d.product_id);
        if (!orderId || !productId) { skipped++; continue; }
        await pool.query(
          `INSERT INTO order_items (id, order_id, product_id, variant_id, quantity, price, created_at)
           VALUES ($1,$2,$3,$4,$5,$6,$7)
           ON CONFLICT (id) DO NOTHING`,
          [
            objectIdToUuid(d._id),
            orderId,
            productId,
            safeRef(ids.productVariants, d.variant_id),
            Math.max(1, toNum(d.quantity, 1)),
            toNum(d.price, 0),
            toDate(d.created_at || d.createdAt, new Date().toISOString()),
          ]
        );
      }
      const { rows } = await pool.query('SELECT COUNT(*)::int AS c FROM order_items');
      track('order_items', docs.length, rows[0].c, skipped ? `${skipped} orphaned skipped` : '');
    }

    // 22. transactions
    let mongoTxTotalPaise = 0;
    {
      const { docs } = await readCollection(mongoDb, ['transactions']);
      for (const d of docs) {
        const id = objectIdToUuid(d._id);
        mongoTxTotalPaise += toNum(d.amount_paise, 0);
        await pool.query(
          `INSERT INTO transactions (id, order_id, customer_id, provider, payment_key, payment_id, amount, amount_paise, currency, payment_method, status, created_at)
           VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12)
           ON CONFLICT (id) DO NOTHING`,
          [
            id,
            safeRef(ids.orders, d.order_id),
            safeRef(ids.customers, d.customer_id),
            d.provider || null,
            d.payment_key || null,
            d.payment_id || null,
            toNum(d.amount),
            toNum(d.amount_paise),
            d.currency || 'INR',
            d.payment_method || null,
            d.status || null,
            toDate(d.created_at || d.createdAt, new Date().toISOString()),
          ]
        );
        ids.transactions.add(id);
      }
      const { rows } = await pool.query('SELECT COUNT(*)::int AS c, COALESCE(SUM(amount_paise),0)::bigint AS s FROM transactions');
      track('transactions', docs.length, rows[0].c, `mongo paise=${mongoTxTotalPaise}, pg paise=${rows[0].s}`);
    }

    // 23. reviews
    {
      const { docs } = await readCollection(mongoDb, ['reviews']);
      for (const d of docs) {
        await pool.query(
          `INSERT INTO reviews (id, user_id, order_id, rating, review_message, created_at)
           VALUES ($1,$2,$3,$4,$5,$6)
           ON CONFLICT (id) DO NOTHING`,
          [
            objectIdToUuid(d._id),
            safeRef(ids.users, d.user_id),
            safeRef(ids.orders, d.order_id),
            toNum(d.rating),
            d.review_message || null,
            toDate(d.created_at || d.createdAt, new Date().toISOString()),
          ]
        );
      }
      const { rows } = await pool.query('SELECT COUNT(*)::int AS c FROM reviews');
      track('reviews', docs.length, rows[0].c);
    }

    // 24. payment_processing
    {
      const { docs } = await readCollection(mongoDb, ['paymentprocessings', 'payment_processing']);
      let skipped = 0;
      for (const d of docs) {
        const userId = safeRef(ids.users, d.user_id);
        if (!userId) { skipped++; continue; }
        await pool.query(
          `INSERT INTO payment_processing (
            id, payment_key, provider, payment_id, checkout_id, user_id, amount_paise,
            currency, status, lease_token, lease_expires_at, order_id, transaction_id,
            attempt_count, last_error, created_at, updated_at
          ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17)
          ON CONFLICT (id) DO NOTHING`,
          [
            objectIdToUuid(d._id),
            d.payment_key,
            d.provider,
            d.payment_id,
            d.checkout_id,
            userId,
            toNum(d.amount_paise, 0),
            d.currency || 'INR',
            d.status || 'INITIATED',
            d.lease_token || null,
            toDate(d.lease_expires_at),
            safeRef(ids.orders, d.order_id),
            safeRef(ids.transactions, d.transaction_id),
            toNum(d.attempt_count, 0),
            d.last_error || null,
            toDate(d.created_at || d.createdAt, new Date().toISOString()),
            toDate(d.updated_at || d.updatedAt, new Date().toISOString()),
          ]
        );
      }
      const { rows } = await pool.query('SELECT COUNT(*)::int AS c FROM payment_processing');
      track('payment_processing', docs.length, rows[0].c, skipped ? `${skipped} orphaned skipped` : '');
    }

    // 25. inventory_journals + inventory_journal_items
    {
      const { docs } = await readCollection(mongoDb, ['inventoryjournals', 'inventory_journals']);
      let itemCount = 0;
      for (const d of docs) {
        const journalId = objectIdToUuid(d._id);
        await pool.query(
          `INSERT INTO inventory_journals (id, operation_id, checkout_id, status, lease_token, lease_expires_at, attempt_count, created_at, updated_at)
           VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9)
           ON CONFLICT (id) DO NOTHING`,
          [
            journalId,
            d.operation_id,
            d.checkout_id,
            d.status || 'PENDING',
            d.lease_token || null,
            toDate(d.lease_expires_at),
            toNum(d.attempt_count, 0),
            toDate(d.created_at || d.createdAt, new Date().toISOString()),
            toDate(d.updated_at || d.updatedAt, new Date().toISOString()),
          ]
        );
        if (Array.isArray(d.items)) {
          for (const it of d.items) {
            const variantId = safeRef(ids.productVariants, it.variant_id);
            if (!variantId) continue;
            await pool.query(
              `INSERT INTO inventory_journal_items (journal_id, variant_id, quantity, allocated)
               VALUES ($1,$2,$3,$4)
               ON CONFLICT (journal_id, variant_id) DO NOTHING`,
              [journalId, variantId, Math.max(1, toNum(it.quantity, 1)), Boolean(it.allocated)]
            );
            itemCount++;
          }
        }
      }
      const { rows } = await pool.query('SELECT COUNT(*)::int AS c FROM inventory_journals');
      track('inventory_journals', docs.length, rows[0].c, `${itemCount} journal items`);
    }

    // 26. order_side_effects
    {
      const { docs } = await readCollection(mongoDb, ['ordersideeffects', 'order_side_effects']);
      let skipped = 0;
      for (const d of docs) {
        const orderId = safeRef(ids.orders, d.order_id);
        if (!orderId) { skipped++; continue; }
        await pool.query(
          `INSERT INTO order_side_effects (id, operation_key, type, order_id, status, lease_token, lease_expires_at, attempt_count, next_attempt_at, last_error, created_at, updated_at)
           VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12)
           ON CONFLICT (id) DO NOTHING`,
          [
            objectIdToUuid(d._id),
            d.operation_key,
            d.type,
            orderId,
            d.status || 'PENDING',
            d.lease_token || null,
            toDate(d.lease_expires_at),
            toNum(d.attempt_count, 0),
            toDate(d.next_attempt_at, new Date().toISOString()),
            d.last_error || null,
            toDate(d.created_at || d.createdAt, new Date().toISOString()),
            toDate(d.updated_at || d.updatedAt, new Date().toISOString()),
          ]
        );
      }
      const { rows } = await pool.query('SELECT COUNT(*)::int AS c FROM order_side_effects');
      track('order_side_effects', docs.length, rows[0].c, skipped ? `${skipped} orphaned skipped` : '');
    }

    // 27. refund_records (placeholder order_id values safely become NULL)
    {
      const { docs } = await readCollection(mongoDb, ['refundrecords', 'refund_records']);
      for (const d of docs) {
        await pool.query(
          `INSERT INTO refund_records (id, refund_operation_id, order_id, payment_key, provider, amount_paise, currency, provider_refund_id, status, lease_token, lease_expires_at, attempt_count, last_error, created_at, updated_at)
           VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15)
           ON CONFLICT (id) DO NOTHING`,
          [
            objectIdToUuid(d._id),
            d.refund_operation_id,
            safeRef(ids.orders, d.order_id),
            d.payment_key,
            d.provider,
            toNum(d.amount_paise, 0),
            d.currency || 'INR',
            d.provider_refund_id || null,
            d.status || 'REQUESTED',
            d.lease_token || null,
            toDate(d.lease_expires_at),
            toNum(d.attempt_count, 0),
            d.last_error || null,
            toDate(d.created_at || d.createdAt, new Date().toISOString()),
            toDate(d.updated_at || d.updatedAt, new Date().toISOString()),
          ]
        );
      }
      const { rows } = await pool.query('SELECT COUNT(*)::int AS c FROM refund_records');
      track('refund_records', docs.length, rows[0].c);
    }

    // 28. webhook_events
    {
      const { docs } = await readCollection(mongoDb, ['webhookevents', 'webhook_events']);
      for (const d of docs) {
        await pool.query(
          `INSERT INTO webhook_events (id, provider, event_id, event_type, processing_status, attempt_count, last_error, processed_at, received_at, updated_at)
           VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10)
           ON CONFLICT (id) DO NOTHING`,
          [
            objectIdToUuid(d._id),
            d.provider,
            d.event_id,
            d.event_type,
            d.processing_status || 'RECEIVED',
            toNum(d.attempt_count, 0),
            d.last_error || null,
            toDate(d.processed_at),
            toDate(d.received_at || d.createdAt, new Date().toISOString()),
            toDate(d.updated_at || d.updatedAt, new Date().toISOString()),
          ]
        );
      }
      const { rows } = await pool.query('SELECT COUNT(*)::int AS c FROM webhook_events');
      track('webhook_events', docs.length, rows[0].c);
    }

    console.log('\n=== Migration Verification Summary ===');
    console.table(stats);
  } finally {
    await pool.end();
    await mongoose.disconnect();
  }
}

migrate().catch((err) => {
  console.error('[mongo->pg] Migration failed:', err);
  process.exit(1);
});
