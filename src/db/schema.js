import {
  pgTable,
  pgEnum,
  uuid,
  text,
  integer,
  bigint,
  boolean,
  timestamp,
  jsonb,
  doublePrecision,
  index,
  uniqueIndex,
  check,
} from 'drizzle-orm/pg-core';
import { sql } from 'drizzle-orm';

// ── Enums ────────────────────────────────────────────────────────────────────

export const paymentProviderEnum = pgEnum('payment_provider', ['stripe', 'razorpay']);

export const mediaTypeEnum = pgEnum('media_type', ['image', 'video']);

export const checkoutStatusEnum = pgEnum('checkout_status', [
  'OPEN',
  'LOCKED',
  'COMPLETED',
  'EXPIRED',
]);

export const orderStatusEnum = pgEnum('order_status', [
  'Pending',
  'Paid',
  'Processing',
  'Shipped',
  'Delivered',
  'Cancelled',
  'RefundPending',
  'Refunded',
]);

export const refundStatusEnum = pgEnum('refund_status', [
  'NONE',
  'REFUND_PENDING',
  'REFUND_REQUESTED',
  'REFUND_PROCESSING',
  'REFUNDED',
  'REFUND_FAILED',
]);

export const refundRecordStatusEnum = pgEnum('refund_record_status', [
  'REQUESTED',
  'PROCESSING',
  'REFUNDED',
  'FAILED',
]);

export const paymentProcessingStatusEnum = pgEnum('payment_processing_status', [
  'INITIATED',
  'VERIFIED',
  'INVENTORY_ALLOCATING',
  'INVENTORY_ALLOCATED',
  'ORDER_CREATING',
  'ORDER_CREATED',
  'TRANSACTION_CREATED',
  'COMPLETED',
  'FAILED',
  'REQUIRES_RECONCILIATION',
]);

export const inventoryJournalStatusEnum = pgEnum('inventory_journal_status', [
  'PENDING',
  'APPLYING',
  'APPLIED',
  'ROLLING_BACK',
  'ROLLED_BACK',
]);

export const orderSideEffectTypeEnum = pgEnum('order_side_effect_type', [
  'order_placed',
  'order_shipped',
  'order_delivered',
  'order_cancelled',
  'order_refunded',
]);

export const orderSideEffectStatusEnum = pgEnum('order_side_effect_status', [
  'PENDING',
  'PROCESSING',
  'COMPLETED',
  'FAILED',
]);

export const webhookStatusEnum = pgEnum('webhook_processing_status', [
  'RECEIVED',
  'PROCESSING',
  'PROCESSED',
  'FAILED',
  'IGNORED',
]);

export const discountTypeEnum = pgEnum('discount_type', ['%', '$']);

// ── 1. Users & Identity ──────────────────────────────────────────────────────

export const users = pgTable('users', {
  id: uuid('id').primaryKey().defaultRandom(),
  firstName: text('first_name').notNull(),
  lastName: text('last_name').notNull(),
  role: text('role').notNull().default('User'),
  email: text('email').notNull().unique(),
  password_hash: text('password_hash').notNull(),
  phone: text('phone'),
  dob: timestamp('dob', { withTimezone: true }),
  is_active: boolean('is_active').notNull().default(true),
  is_verified: boolean('is_verified').notNull().default(false),
  created_at: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  updated_at: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
});

export const userAddresses = pgTable(
  'user_addresses',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    user_id: uuid('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    address_line: text('address_line').notNull(),
    is_default: boolean('is_default').notNull().default(false),
    created_at: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [index('user_addresses_user_id_idx').on(table.user_id)]
);

export const customers = pgTable(
  'customers',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    user_id: uuid('user_id').references(() => users.id, { onDelete: 'set null' }),
    customer_name: text('customer_name').notNull(),
    location: text('location').notNull(),
    created_at: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [index('customers_user_id_idx').on(table.user_id)]
);

// ── 2. Catalog ───────────────────────────────────────────────────────────────

export const categories = pgTable('categories', {
  id: uuid('id').primaryKey().defaultRandom(),
  name: text('name').notNull().unique(),
  image_url: text('image_url'),
  description: text('description'),
  available_materials: text('available_materials').array().notNull().default(sql`'{}'::text[]`),
  created_at: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
});

export const products = pgTable(
  'products',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    category_id: uuid('category_id').references(() => categories.id, { onDelete: 'restrict' }),
    name: text('name').notNull(),
    description: text('description'),
    price: doublePrecision('price').notNull(),
    material: text('material'),
    gender: text('gender'),
    craftsmanship_video: text('craftsmanship_video').notNull().default(''),
    is_active: boolean('is_active').notNull().default(true),
    is_deleted: boolean('is_deleted').notNull().default(false),
    specifications: jsonb('specifications').notNull().default({}),
    created_at: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    updated_at: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    index('products_deleted_category_idx').on(table.is_deleted, table.category_id),
    index('products_deleted_active_category_idx').on(
      table.is_deleted,
      table.is_active,
      table.category_id
    ),
    index('products_deleted_created_idx').on(table.is_deleted, table.created_at),
  ]
);

export const productVariants = pgTable(
  'product_variants',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    product_id: uuid('product_id')
      .notNull()
      .references(() => products.id, { onDelete: 'cascade' }),
    material: text('material').notNull(),
    metal_type: text('metal_type'),
    metal_purity: text('metal_purity'),
    metal_color: text('metal_color'),
    metal_weight: doublePrecision('metal_weight'),
    gemstone_type: text('gemstone_type').default('None'),
    gemstone_tcw: doublePrecision('gemstone_tcw'),
    gemstone_color: text('gemstone_color'),
    gemstone_clarity: text('gemstone_clarity'),
    gemstone_cut: text('gemstone_cut'),
    gemstone_shape: text('gemstone_shape'),
    gemstone_setting: text('gemstone_setting'),
    gemstone_center_carat: doublePrecision('gemstone_center_carat'),
    gemstone_cert_agency: text('gemstone_cert_agency'),
    gemstone_cert_number: text('gemstone_cert_number'),
    description: text('description'),
    price: doublePrecision('price'),
    stock: integer('stock').notNull().default(0),
    is_active: boolean('is_active').notNull().default(true),
    created_at: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    index('product_variants_product_active_idx').on(table.product_id, table.is_active),
    check('product_variants_stock_non_negative', sql`${table.stock} >= 0`),
  ]
);

export const productImages = pgTable(
  'product_images',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    product_id: uuid('product_id')
      .notNull()
      .references(() => products.id, { onDelete: 'cascade' }),
    variant_id: uuid('variant_id').references(() => productVariants.id, { onDelete: 'cascade' }),
    media_url: text('media_url').notNull(),
    media_type: mediaTypeEnum('media_type').notNull().default('image'),
    is_primary: boolean('is_primary').notNull().default(false),
    is_hover: boolean('is_hover').notNull().default(false),
    created_at: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    index('product_images_product_variant_idx').on(table.product_id, table.variant_id),
    index('product_images_product_id_idx').on(table.product_id),
    index('product_images_variant_id_idx').on(table.variant_id),
  ]
);

// ── 3. Cart & Wishlist (with PG 12–17 compatible partial unique indexes) ─────

export const cartItems = pgTable(
  'cart_items',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    user_id: uuid('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    product_id: uuid('product_id')
      .notNull()
      .references(() => products.id, { onDelete: 'cascade' }),
    variant_id: uuid('variant_id').references(() => productVariants.id, { onDelete: 'cascade' }),
    quantity: integer('quantity').notNull().default(1),
    created_at: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    uniqueIndex('cart_items_user_product_variant_uniq')
      .on(table.user_id, table.product_id, table.variant_id)
      .where(sql`${table.variant_id} IS NOT NULL`),
    uniqueIndex('cart_items_user_product_null_variant_uniq')
      .on(table.user_id, table.product_id)
      .where(sql`${table.variant_id} IS NULL`),
    check('cart_items_quantity_positive', sql`${table.quantity} > 0`),
  ]
);

export const userLikes = pgTable(
  'user_likes',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    user_id: uuid('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    product_id: uuid('product_id')
      .notNull()
      .references(() => products.id, { onDelete: 'cascade' }),
    variant_id: uuid('variant_id').references(() => productVariants.id, { onDelete: 'cascade' }),
    is_custom: boolean('is_custom').notNull().default(false),
    created_at: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    uniqueIndex('user_likes_user_product_variant_uniq')
      .on(table.user_id, table.product_id, table.variant_id)
      .where(sql`${table.variant_id} IS NOT NULL`),
    uniqueIndex('user_likes_user_product_null_variant_uniq')
      .on(table.user_id, table.product_id)
      .where(sql`${table.variant_id} IS NULL`),
  ]
);

// ── 4. Checkout, Orders & Payments ───────────────────────────────────────────

export const checkoutSessions = pgTable(
  'checkout_sessions',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    checkout_id: text('checkout_id').notNull().unique(),
    user_id: uuid('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    items: jsonb('items').notNull().default([]),
    pricing: jsonb('pricing').notNull(),
    shipping_address: text('shipping_address').notNull().default(''),
    provider: paymentProviderEnum('provider'),
    provider_order_id: text('provider_order_id'),
    status: checkoutStatusEnum('status').notNull().default('OPEN'),
    expires_at: timestamp('expires_at', { withTimezone: true }).notNull(),
    created_at: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    updated_at: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    index('checkout_sessions_user_id_idx').on(table.user_id),
    index('checkout_sessions_provider_order_id_idx').on(table.provider_order_id),
    index('checkout_sessions_expires_at_idx').on(table.expires_at),
  ]
);

export const orders = pgTable(
  'orders',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    customer_id: uuid('customer_id').references(() => customers.id, { onDelete: 'set null' }),
    checkout_id: text('checkout_id'),
    order_date: timestamp('order_date', { withTimezone: true }).notNull().defaultNow(),
    payment_method: text('payment_method'),
    provider: paymentProviderEnum('provider'),
    payment_key: text('payment_key').unique(),
    payment_id: text('payment_id').unique(),
    receipt_url: text('receipt_url'),
    shipping_address: text('shipping_address'),
    is_paid: boolean('is_paid').notNull().default(false),

    subtotal_paise: bigint('subtotal_paise', { mode: 'number' }),
    discount_paise: bigint('discount_paise', { mode: 'number' }).notNull().default(0),
    tax_paise: bigint('tax_paise', { mode: 'number' }).notNull().default(0),
    shipping_paise: bigint('shipping_paise', { mode: 'number' }).notNull().default(0),
    total_paise: bigint('total_paise', { mode: 'number' }),

    status: orderStatusEnum('status').notNull().default('Processing'),

    is_refunded: boolean('is_refunded').notNull().default(false),
    refund_status: refundStatusEnum('refund_status').notNull().default('NONE'),
    refund_id: text('refund_id'),
    refund_amount_paise: bigint('refund_amount_paise', { mode: 'number' }).notNull().default(0),
    refund_reason: text('refund_reason'),

    shipping_partner: text('shipping_partner'),
    tracking_url: text('tracking_url'),
    expected_delivery_date: timestamp('expected_delivery_date', { withTimezone: true }),

    delivery_received: boolean('delivery_received'),
    delivery_remarks: text('delivery_remarks'),
    delivery_feedback: text('delivery_feedback'),
    delivery_confirmed_at: timestamp('delivery_confirmed_at', { withTimezone: true }),

    created_at: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    index('orders_checkout_id_idx').on(table.checkout_id),
    index('orders_customer_created_idx').on(table.customer_id, table.created_at),
    index('orders_status_created_idx').on(table.status, table.created_at),
  ]
);

export const orderItems = pgTable(
  'order_items',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    order_id: uuid('order_id')
      .notNull()
      .references(() => orders.id, { onDelete: 'cascade' }),
    product_id: uuid('product_id')
      .notNull()
      .references(() => products.id, { onDelete: 'restrict' }),
    variant_id: uuid('variant_id').references(() => productVariants.id, { onDelete: 'set null' }),
    quantity: integer('quantity').notNull(),
    price: doublePrecision('price').notNull(),
    created_at: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    index('order_items_order_id_idx').on(table.order_id),
    index('order_items_product_id_idx').on(table.product_id),
    check('order_items_quantity_positive', sql`${table.quantity} > 0`),
  ]
);

export const transactions = pgTable(
  'transactions',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    order_id: uuid('order_id').references(() => orders.id, { onDelete: 'set null' }),
    customer_id: uuid('customer_id').references(() => customers.id, { onDelete: 'set null' }),
    provider: paymentProviderEnum('provider'),
    payment_key: text('payment_key').unique(),
    payment_id: text('payment_id').unique(),
    amount: doublePrecision('amount'),
    amount_paise: bigint('amount_paise', { mode: 'number' }),
    currency: text('currency').notNull().default('INR'),
    payment_method: text('payment_method'),
    status: text('status'),
    created_at: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    index('transactions_created_at_idx').on(table.created_at),
    index('transactions_order_id_idx').on(table.order_id),
    index('transactions_customer_created_idx').on(table.customer_id, table.created_at),
  ]
);

export const paymentProcessing = pgTable(
  'payment_processing',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    payment_key: text('payment_key').notNull().unique(),
    provider: paymentProviderEnum('provider').notNull(),
    payment_id: text('payment_id').notNull(),
    checkout_id: text('checkout_id').notNull(),
    user_id: uuid('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    amount_paise: bigint('amount_paise', { mode: 'number' }).notNull(),
    currency: text('currency').notNull().default('INR'),
    status: paymentProcessingStatusEnum('status').notNull().default('INITIATED'),
    lease_token: text('lease_token'),
    lease_expires_at: timestamp('lease_expires_at', { withTimezone: true }),
    order_id: uuid('order_id').references(() => orders.id, { onDelete: 'set null' }),
    transaction_id: uuid('transaction_id').references(() => transactions.id, {
      onDelete: 'set null',
    }),
    attempt_count: integer('attempt_count').notNull().default(0),
    last_error: text('last_error'),
    created_at: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    updated_at: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    index('payment_processing_checkout_id_idx').on(table.checkout_id),
    index('payment_processing_user_id_idx').on(table.user_id),
    index('payment_processing_status_lease_idx').on(table.status, table.lease_expires_at),
  ]
);

export const inventoryJournals = pgTable(
  'inventory_journals',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    operation_id: text('operation_id').notNull().unique(),
    checkout_id: text('checkout_id').notNull(),
    status: inventoryJournalStatusEnum('status').notNull().default('PENDING'),
    lease_token: text('lease_token'),
    lease_expires_at: timestamp('lease_expires_at', { withTimezone: true }),
    attempt_count: integer('attempt_count').notNull().default(0),
    created_at: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    updated_at: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    index('inventory_journals_checkout_id_idx').on(table.checkout_id),
    index('inventory_journals_status_lease_idx').on(table.status, table.lease_expires_at),
  ]
);

export const inventoryJournalItems = pgTable(
  'inventory_journal_items',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    journal_id: uuid('journal_id')
      .notNull()
      .references(() => inventoryJournals.id, { onDelete: 'cascade' }),
    variant_id: uuid('variant_id')
      .notNull()
      .references(() => productVariants.id, { onDelete: 'cascade' }),
    quantity: integer('quantity').notNull(),
    allocated: boolean('allocated').notNull().default(false),
  },
  (table) => [
    uniqueIndex('inventory_journal_items_journal_variant_uniq').on(
      table.journal_id,
      table.variant_id
    ),
  ]
);

export const orderSideEffects = pgTable(
  'order_side_effects',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    operation_key: text('operation_key').notNull().unique(),
    type: orderSideEffectTypeEnum('type').notNull(),
    order_id: uuid('order_id')
      .notNull()
      .references(() => orders.id, { onDelete: 'cascade' }),
    status: orderSideEffectStatusEnum('status').notNull().default('PENDING'),
    lease_token: text('lease_token'),
    lease_expires_at: timestamp('lease_expires_at', { withTimezone: true }),
    attempt_count: integer('attempt_count').notNull().default(0),
    next_attempt_at: timestamp('next_attempt_at', { withTimezone: true }).notNull().defaultNow(),
    last_error: text('last_error'),
    created_at: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    updated_at: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    index('order_side_effects_order_id_idx').on(table.order_id),
    index('order_side_effects_next_attempt_idx').on(table.next_attempt_at),
    index('order_side_effects_status_next_idx').on(table.status, table.next_attempt_at),
  ]
);

export const refundRecords = pgTable(
  'refund_records',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    refund_operation_id: text('refund_operation_id').notNull().unique(),
    // Nullable so reconciliation refunds created before an order exists do not fail FK checks
    order_id: uuid('order_id').references(() => orders.id, { onDelete: 'set null' }),
    payment_key: text('payment_key').notNull(),
    provider: paymentProviderEnum('provider').notNull(),
    amount_paise: bigint('amount_paise', { mode: 'number' }).notNull(),
    currency: text('currency').notNull().default('INR'),
    provider_refund_id: text('provider_refund_id'),
    status: refundRecordStatusEnum('status').notNull().default('REQUESTED'),
    lease_token: text('lease_token'),
    lease_expires_at: timestamp('lease_expires_at', { withTimezone: true }),
    attempt_count: integer('attempt_count').notNull().default(0),
    last_error: text('last_error'),
    created_at: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    updated_at: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    index('refund_records_order_id_idx').on(table.order_id),
    index('refund_records_payment_key_idx').on(table.payment_key),
    index('refund_records_status_lease_idx').on(table.status, table.lease_expires_at),
  ]
);

export const webhookEvents = pgTable(
  'webhook_events',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    provider: paymentProviderEnum('provider').notNull(),
    event_id: text('event_id').notNull(),
    event_type: text('event_type').notNull(),
    processing_status: webhookStatusEnum('processing_status').notNull().default('RECEIVED'),
    attempt_count: integer('attempt_count').notNull().default(0),
    last_error: text('last_error'),
    processed_at: timestamp('processed_at', { withTimezone: true }),
    received_at: timestamp('received_at', { withTimezone: true }).notNull().defaultNow(),
    updated_at: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [uniqueIndex('webhook_events_provider_event_uniq').on(table.provider, table.event_id)]
);

// ── 5. Marketing, Content & Feedback ─────────────────────────────────────────

export const coupons = pgTable('coupons', {
  id: uuid('id').primaryKey().defaultRandom(),
  coupon_code: text('coupon_code').notNull().unique(),
  discount: doublePrecision('discount').notNull(),
  discount_type: discountTypeEnum('discount_type').notNull(),
  min_order_amount: doublePrecision('min_order_amount'),
  max_discount: doublePrecision('max_discount'),
  valid_until: timestamp('valid_until', { withTimezone: true }),
  is_active: boolean('is_active').notNull().default(true),
  created_at: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
});

export const banners = pgTable('banners', {
  id: uuid('id').primaryKey().defaultRandom(),
  title: text('title').notNull(),
  location: text('location'),
  status: boolean('status').notNull().default(true),
  created_at: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  updated_at: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
});

export const contentPages = pgTable(
  'content_pages',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    page_name: text('page_name').notNull(),
    url: text('url'),
    slug: text('slug'),
    content: text('content'),
    pdf_url: text('pdf_url'),
    social_links: jsonb('social_links'),
    status: boolean('status').notNull().default(true),
    created_at: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    updated_at: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [index('content_pages_slug_idx').on(table.slug)]
);

export const inquiries = pgTable(
  'inquiries',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    user_id: uuid('user_id').references(() => users.id, { onDelete: 'set null' }),
    name: text('name'),
    email: text('email'),
    phone: text('phone'),
    inquiry_category: text('inquiry_category'),
    message: text('message'),
    status: text('status').notNull().default('Unread'),
    created_at: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    index('inquiries_created_at_idx').on(table.created_at),
    index('inquiries_status_idx').on(table.status),
  ]
);

export const reviews = pgTable(
  'reviews',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    user_id: uuid('user_id').references(() => users.id, { onDelete: 'set null' }),
    order_id: uuid('order_id').references(() => orders.id, { onDelete: 'set null' }),
    rating: integer('rating'),
    review_message: text('review_message'),
    created_at: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    index('reviews_rating_created_idx').on(table.rating, table.created_at),
    check('reviews_rating_range', sql`${table.rating} IS NULL OR (${table.rating} BETWEEN 1 AND 5)`),
  ]
);

// ── 6. Shipping & Payments Configuration ─────────────────────────────────────

export const shippingPartners = pgTable('shipping_partners', {
  id: uuid('id').primaryKey().defaultRandom(),
  partner_name: text('partner_name'),
  type: text('type'),
  tracking_url: text('tracking_url'),
  delivery_days: integer('delivery_days').notNull().default(7),
  status: boolean('status').notNull().default(true),
  created_at: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
});

export const shippingZones = pgTable('shipping_zones', {
  id: uuid('id').primaryKey().defaultRandom(),
  zone_name: text('zone_name'),
  areas: text('areas'),
  location: text('location'),
  shipping_rate: doublePrecision('shipping_rate'),
  delivery_time: text('delivery_time'),
  partner_id: uuid('partner_id').references(() => shippingPartners.id, { onDelete: 'set null' }),
  status: boolean('status').notNull().default(true),
  created_at: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
});

export const paymentOptions = pgTable('payment_options', {
  id: uuid('id').primaryKey().defaultRandom(),
  category: text('category'),
  bank_details: jsonb('bank_details'),
  option_details: jsonb('option_details'),
  status: boolean('status').notNull().default(true),
  created_at: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
});

// ── 7. Singleton Settings & Admin Security ───────────────────────────────────

export const adminSecurity = pgTable(
  'admin_security',
  {
    id: integer('id').primaryKey().default(1),
    route_slug: text('route_slug').notNull(),
    rotated_at: timestamp('rotated_at', { withTimezone: true }).notNull().defaultNow(),
    updated_at: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [check('admin_security_singleton', sql`${table.id} = 1`)]
);

export const siteSettings = pgTable(
  'site_settings',
  {
    id: integer('id').primaryKey().default(1),
    maintenance_enabled: boolean('maintenance_enabled').notNull().default(false),
    maintenance_message: text('maintenance_message'),
    maintenance_starts_at: timestamp('maintenance_starts_at', { withTimezone: true }),
    maintenance_ends_at: timestamp('maintenance_ends_at', { withTimezone: true }),
    updated_at: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [check('site_settings_singleton', sql`${table.id} = 1`)]
);
