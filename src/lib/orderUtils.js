import crypto from 'crypto';
import { and, asc, eq, gte, inArray, or, sql } from 'drizzle-orm';
import { connectDB } from './db';
import {
  customers,
  users,
  orders,
  orderItems,
  cartItems,
  productVariants,
  products,
  transactions,
  userAddresses,
  checkoutSessions,
  paymentProcessing,
  inventoryJournals,
  inventoryJournalItems,
  orderSideEffects,
  refundRecords,
} from '@/db/schema';
import { dispatchOutboxJob, startOutboxScheduler } from './orderOutbox';

/**
 * Builds the full enriched data object needed by email templates & the PDF invoice.
 * Uses batched lookups to eliminate N+1 queries.
 */
export async function buildOrderEmailData(orderId) {
  try {
    const db = await connectDB();
    const [order] = await db.select().from(orders).where(eq(orders.id, orderId)).limit(1);
    if (!order) return null;

    const [customer] = order.customer_id
      ? await db.select().from(customers).where(eq(customers.id, order.customer_id)).limit(1)
      : [null];

    const [user] = customer?.user_id
      ? await db
          .select({
            id: users.id,
            firstName: users.firstName,
            lastName: users.lastName,
            email: users.email,
            phone: users.phone,
          })
          .from(users)
          .where(eq(users.id, customer.user_id))
          .limit(1)
      : [null];

    const rawItems = await db
      .select()
      .from(orderItems)
      .where(eq(orderItems.order_id, orderId))
      .orderBy(asc(orderItems.created_at));

    const productIds = [...new Set(rawItems.map((i) => i.product_id).filter(Boolean))];
    const variantIds = [...new Set(rawItems.map((i) => i.variant_id).filter(Boolean))];

    const [productRows, variantRows] = await Promise.all([
      productIds.length > 0
        ? db
            .select({ id: products.id, name: products.name, price: products.price })
            .from(products)
            .where(inArray(products.id, productIds))
        : [],
      variantIds.length > 0
        ? db
            .select({
              id: productVariants.id,
              material: productVariants.material,
              price: productVariants.price,
            })
            .from(productVariants)
            .where(inArray(productVariants.id, variantIds))
        : [],
    ]);

    const productMap = new Map(productRows.map((p) => [p.id, p]));
    const variantMap = new Map(variantRows.map((v) => [v.id, v]));

    const items = rawItems.map((oi) => {
      const product = oi.product_id ? productMap.get(oi.product_id) : null;
      const variant = oi.variant_id ? variantMap.get(oi.variant_id) : null;
      return {
        product_name: product?.name || 'Jewelry Item',
        product_id: oi.product_id,
        variant_id: oi.variant_id || null,
        quantity: oi.quantity,
        price: oi.price,
        variant_material: variant?.material || null,
      };
    });

    const [transaction] = await db
      .select()
      .from(transactions)
      .where(eq(transactions.order_id, orderId))
      .limit(1);

    return { order, customer, user, items, transaction: transaction || null };
  } catch (err) {
    console.error('[OrderUtils] buildOrderEmailData error:', err.message);
    return null;
  }
}

/**
 * Core Resumable, ACID-Transactional Payment Processing Pipeline (PostgreSQL).
 *
 * Guarantees:
 * 1. Provider-scoped identity (`payment_key = "${provider}:${payment_id}"`)
 * 2. Atomic lease fencing preventing concurrent worker execution collisions
 * 3. True PostgreSQL ACID transaction for inventory decrement, order, order items,
 *    transaction record, scoped cart cleanup, checkout completion, and outbox enqueue
 * 4. REQUIRES_RECONCILIATION state + RefundRecord (order_id = NULL) if inventory fails
 */
export async function processOrderSuccess(userId, details) {
  const {
    provider = 'stripe',
    payment_id = null,
    payment_method = provider === 'stripe' ? 'Stripe' : 'RazorPay',
    receipt_url = null,
    specificItem = null,
    checkout_id: passedCheckoutId = null,
  } = details;

  if (!payment_id) {
    throw new Error('Missing required payment_id for order processing');
  }

  const normalizedProvider = provider.toLowerCase();
  const payment_key = `${normalizedProvider}:${payment_id}`;
  const db = await connectDB();

  // 1. Fast path: Check if order already fully completed
  const [existingCompleted] = await db
    .select()
    .from(paymentProcessing)
    .where(
      and(
        eq(paymentProcessing.payment_key, payment_key),
        eq(paymentProcessing.status, 'COMPLETED')
      )
    )
    .limit(1);

  if (existingCompleted && existingCompleted.order_id) {
    console.log(
      `[OrderUtils] Idempotency fast-path: Order ${existingCompleted.order_id} already completed for ${payment_key}`
    );
    return { success: true, orderId: existingCompleted.order_id, duplicate: true };
  }

  // 2. Fallback check on orders directly (handles legacy orders)
  const [existingOrder] = await db
    .select()
    .from(orders)
    .where(or(eq(orders.payment_key, payment_key), eq(orders.payment_id, payment_id)))
    .limit(1);

  if (existingOrder) {
    console.log(`[OrderUtils] Existing order ${existingOrder.id} found for payment ${payment_key}`);
    if (!existingOrder.payment_key) {
      await db
        .update(orders)
        .set({ payment_key })
        .where(eq(orders.id, existingOrder.id));
    }
    return { success: true, orderId: existingOrder.id, duplicate: true };
  }

  // 3. Resolve CheckoutSession
  let checkoutSession = null;
  const checkout_id = passedCheckoutId || details.checkoutId || details.checkout_id;
  if (checkout_id) {
    const [found] = await db
      .select()
      .from(checkoutSessions)
      .where(eq(checkoutSessions.checkout_id, checkout_id))
      .limit(1);
    checkoutSession = found || null;
  }
  if (!checkoutSession) {
    const [found] = await db
      .select()
      .from(checkoutSessions)
      .where(eq(checkoutSessions.provider_order_id, payment_id))
      .limit(1);
    checkoutSession = found || null;
  }

  const amount_paise =
    checkoutSession?.pricing?.total_paise ||
    details.amount_paise ||
    Math.round(Number(details.amount || 0) * 100);
  const currency = checkoutSession?.pricing?.currency || details.currency || 'INR';

  // 4. Acquire / Resume Lease on payment_processing
  const leaseToken = crypto.randomUUID();
  const now = new Date();
  const leaseExpiresAt = new Date(now.getTime() + 30000);

  const leaseRes = await db.execute(sql`
    INSERT INTO payment_processing (
      payment_key, provider, payment_id, checkout_id, user_id,
      amount_paise, currency, status, lease_token, lease_expires_at,
      attempt_count, created_at, updated_at
    )
    VALUES (
      ${payment_key},
      ${normalizedProvider}::payment_provider,
      ${payment_id},
      ${checkout_id || `chk_${payment_id}`},
      ${userId}::uuid,
      ${amount_paise},
      ${currency},
      'VERIFIED'::payment_processing_status,
      ${leaseToken},
      ${leaseExpiresAt.toISOString()}::timestamptz,
      1,
      NOW(),
      NOW()
    )
    ON CONFLICT (payment_key) DO UPDATE SET
      lease_token = ${leaseToken},
      lease_expires_at = ${leaseExpiresAt.toISOString()}::timestamptz,
      attempt_count = payment_processing.attempt_count + 1,
      updated_at = NOW()
    WHERE payment_processing.lease_token IS NULL
       OR payment_processing.lease_expires_at < ${now.toISOString()}::timestamptz
    RETURNING *
  `);

  const procRecord = leaseRes.rows?.[0];
  if (!procRecord) {
    // Check if it finished while we raced
    const [latest] = await db
      .select()
      .from(paymentProcessing)
      .where(eq(paymentProcessing.payment_key, payment_key))
      .limit(1);

    if (latest?.status === 'COMPLETED' && latest.order_id) {
      return { success: true, orderId: latest.order_id, duplicate: true };
    }
    console.log(`[OrderUtils] Lease locked by another active process for ${payment_key}. Yielding.`);
    return { success: true, inProgress: true };
  }

  try {
    // 5. Build Items List for Inventory Allocation & Order Items
    let itemsToProcess = [];
    if (checkoutSession && Array.isArray(checkoutSession.items) && checkoutSession.items.length > 0) {
      itemsToProcess = checkoutSession.items.map((it) => ({
        product_id: it.product_id,
        variant_id: it.variant_id || null,
        quantity: it.quantity,
        unit_price_paise: it.unit_price_paise,
        item_total_paise: it.item_total_paise,
        price: it.unit_price_paise / 100,
      }));
    } else if (specificItem) {
      const qty = Math.max(parseInt(specificItem.quantity || 1, 10), 1);
      const unitPrice = Math.round(Number(specificItem.price || 0));
      itemsToProcess = [
        {
          product_id: specificItem.productId || specificItem.product_id,
          variant_id: specificItem.variantId || specificItem.variant_id || null,
          quantity: qty,
          unit_price_paise: unitPrice * 100,
          item_total_paise: unitPrice * qty * 100,
          price: unitPrice,
        },
      ];
    } else {
      const userCartItems = await db
        .select()
        .from(cartItems)
        .where(eq(cartItems.user_id, userId));

      if (userCartItems.length > 0) {
        const pIds = [...new Set(userCartItems.map((c) => c.product_id).filter(Boolean))];
        const vIds = [...new Set(userCartItems.map((c) => c.variant_id).filter(Boolean))];
        const [productRows, variantRows] = await Promise.all([
          pIds.length > 0 ? db.select().from(products).where(inArray(products.id, pIds)) : [],
          vIds.length > 0
            ? db.select().from(productVariants).where(inArray(productVariants.id, vIds))
            : [],
        ]);
        const pMap = new Map(productRows.map((p) => [p.id, p]));
        const vMap = new Map(variantRows.map((v) => [v.id, v]));

        for (const ci of userCartItems) {
          const variant = ci.variant_id ? vMap.get(ci.variant_id) : null;
          const product = ci.product_id ? pMap.get(ci.product_id) : null;
          const unitPrice = variant
            ? Number(variant.price || 0)
            : product
              ? Number(product.price || 0)
              : 0;
          const qty = Math.max(parseInt(ci.quantity || 1, 10), 1);
          itemsToProcess.push({
            product_id: ci.product_id,
            variant_id: ci.variant_id || null,
            quantity: qty,
            unit_price_paise: Math.round(unitPrice * 100),
            item_total_paise: Math.round(unitPrice * qty * 100),
            price: unitPrice,
          });
        }
      }
    }

    // 6. Resolve Shipping Address & Customer (outside main lock scope if read-only)
    let shipping_address = checkoutSession?.shipping_address || details.shipping_address;
    if (!shipping_address || shipping_address === 'N/A') {
      const [defaultAddr] = await db
        .select()
        .from(userAddresses)
        .where(and(eq(userAddresses.user_id, userId), eq(userAddresses.is_default, true)))
        .limit(1);
      shipping_address = defaultAddr ? defaultAddr.address_line : 'N/A';
    }

    const invOperationId = `inv_${payment_key}`;
    let failedVariantId = null;

    // 7. Execute Inventory Decrement + Order + Items + Transaction + Cart Cleanup + Outbox in ONE ACID Transaction
    const txResult = await db.transaction(async (tx) => {
      // Double-check order existence inside transaction
      const [orderInTx] = await tx
        .select()
        .from(orders)
        .where(eq(orders.payment_key, payment_key))
        .limit(1);

      if (orderInTx) {
        await tx
          .update(paymentProcessing)
          .set({
            status: 'COMPLETED',
            order_id: orderInTx.id,
            lease_token: null,
            lease_expires_at: null,
            last_error: null,
            updated_at: new Date(),
          })
          .where(eq(paymentProcessing.id, procRecord.id));
        return { orderId: orderInTx.id, duplicate: true };
      }

      // Check existing inventory journal
      let [journal] = await tx
        .select()
        .from(inventoryJournals)
        .where(eq(inventoryJournals.operation_id, invOperationId))
        .limit(1);

      if (!journal) {
        [journal] = await tx
          .insert(inventoryJournals)
          .values({
            operation_id: invOperationId,
            checkout_id: procRecord.checkout_id,
            status: 'APPLYING',
            lease_token: leaseToken,
            lease_expires_at: leaseExpiresAt,
            attempt_count: 1,
          })
          .returning();

        for (const it of itemsToProcess) {
          if (!it.variant_id) continue;
          await tx
            .insert(inventoryJournalItems)
            .values({
              journal_id: journal.id,
              variant_id: it.variant_id,
              quantity: it.quantity,
              allocated: false,
            })
            .onConflictDoNothing();
        }
      }

      // Atomically decrement stock for each variant not yet allocated
      if (journal.status !== 'APPLIED') {
        const journalItemsRows = await tx
          .select()
          .from(inventoryJournalItems)
          .where(eq(inventoryJournalItems.journal_id, journal.id));

        for (const item of journalItemsRows) {
          if (item.allocated) continue;

          const decRes = await tx
            .update(productVariants)
            .set({ stock: sql`${productVariants.stock} - ${item.quantity}` })
            .where(
              and(
                eq(productVariants.id, item.variant_id),
                gte(productVariants.stock, item.quantity)
              )
            )
            .returning({ id: productVariants.id });

          if (decRes.length === 0) {
            failedVariantId = item.variant_id;
            // Throw sentinel to automatically ROLLBACK all stock decrements in this transaction!
            const err = new Error(`INSUFFICIENT_STOCK: Variant ${item.variant_id}`);
            err.code = 'INSUFFICIENT_STOCK';
            throw err;
          }

          await tx
            .update(inventoryJournalItems)
            .set({ allocated: true })
            .where(eq(inventoryJournalItems.id, item.id));
        }

        await tx
          .update(inventoryJournals)
          .set({
            status: 'APPLIED',
            lease_token: null,
            lease_expires_at: null,
            updated_at: new Date(),
          })
          .where(eq(inventoryJournals.id, journal.id));
      }

      // Resolve or create Customer
      let [customer] = await tx
        .select()
        .from(customers)
        .where(eq(customers.user_id, userId))
        .limit(1);

      if (!customer) {
        const [user] = await tx.select().from(users).where(eq(users.id, userId)).limit(1);
        [customer] = await tx
          .insert(customers)
          .values({
            user_id: userId,
            customer_name: `${user?.firstName || ''} ${user?.lastName || ''}`.trim() || 'Valued Customer',
            location: shipping_address,
          })
          .returning();
      }

      // Create Order
      const [createdOrder] = await tx
        .insert(orders)
        .values({
          customer_id: customer.id,
          checkout_id: procRecord.checkout_id,
          payment_method,
          provider: normalizedProvider,
          payment_key,
          payment_id,
          receipt_url: receipt_url || `https://dashboard.${normalizedProvider}.com/payments/${payment_id}`,
          shipping_address,
          is_paid: true,
          status: 'Processing',
          subtotal_paise: checkoutSession?.pricing?.subtotal_paise || amount_paise,
          discount_paise: checkoutSession?.pricing?.discount_paise || 0,
          tax_paise: checkoutSession?.pricing?.tax_paise || 0,
          shipping_paise: checkoutSession?.pricing?.shipping_paise || 0,
          total_paise: amount_paise,
        })
        .returning();

      // Create OrderItems
      if (itemsToProcess.length > 0) {
        await tx.insert(orderItems).values(
          itemsToProcess.map((it) => ({
            order_id: createdOrder.id,
            product_id: it.product_id,
            variant_id: it.variant_id || null,
            quantity: it.quantity,
            price: it.price,
          }))
        );
      }

      // Create Transaction
      const [createdTx] = await tx
        .insert(transactions)
        .values({
          order_id: createdOrder.id,
          customer_id: customer.id,
          provider: normalizedProvider,
          payment_key,
          payment_id,
          amount: amount_paise / 100,
          amount_paise,
          currency,
          payment_method,
          status: 'Success',
        })
        .returning();

      // Scoped Cart Cleanup
      if (!specificItem && itemsToProcess.length > 0) {
        const variantIdsToClear = itemsToProcess.map((it) => it.variant_id).filter(Boolean);
        const productIdsToClear = itemsToProcess.map((it) => it.product_id).filter(Boolean);
        const matchConditions = [];
        if (variantIdsToClear.length > 0) {
          matchConditions.push(inArray(cartItems.variant_id, variantIdsToClear));
        }
        if (productIdsToClear.length > 0) {
          matchConditions.push(inArray(cartItems.product_id, productIdsToClear));
        }
        if (matchConditions.length > 0) {
          await tx
            .delete(cartItems)
            .where(and(eq(cartItems.user_id, userId), or(...matchConditions)));
        }
      }

      // Mark CheckoutSession as COMPLETED
      if (checkoutSession) {
        await tx
          .update(checkoutSessions)
          .set({ status: 'COMPLETED', updated_at: new Date() })
          .where(eq(checkoutSessions.id, checkoutSession.id));
      }

      // Enqueue transactional email side effect in durable outbox
      const emailOpKey = `email_placed_${createdOrder.id}`;
      await tx
        .insert(orderSideEffects)
        .values({
          operation_key: emailOpKey,
          type: 'order_placed',
          order_id: createdOrder.id,
          status: 'PENDING',
          next_attempt_at: new Date(),
        })
        .onConflictDoNothing({ target: orderSideEffects.operation_key });

      // Terminal Success Transition
      await tx
        .update(paymentProcessing)
        .set({
          status: 'COMPLETED',
          order_id: createdOrder.id,
          transaction_id: createdTx.id,
          lease_token: null,
          lease_expires_at: null,
          last_error: null,
          updated_at: new Date(),
        })
        .where(eq(paymentProcessing.id, procRecord.id));

      return { orderId: createdOrder.id, duplicate: false };
    });

    if (!txResult.duplicate) {
      startOutboxScheduler();
      dispatchOutboxJob().catch((err) =>
        console.error('[OrderUtils] Outbox trigger error:', err.message)
      );
    }

    return { success: true, orderId: txResult.orderId, duplicate: txResult.duplicate };
  } catch (error) {
    if (error.code === 'INSUFFICIENT_STOCK') {
      console.error(`[OrderUtils] INSUFFICIENT_STOCK: Variant ${failedVariantId} out of stock for ${payment_key}`);

      // Record ROLLED_BACK journal & reconciliation refund outside the rolled-back tx
      await db
        .insert(inventoryJournals)
        .values({
          operation_id: `inv_${payment_key}`,
          checkout_id: procRecord.checkout_id,
          status: 'ROLLED_BACK',
          lease_token: null,
          lease_expires_at: null,
          attempt_count: 1,
        })
        .onConflictDoUpdate({
          target: inventoryJournals.operation_id,
          set: { status: 'ROLLED_BACK', lease_token: null, updated_at: new Date() },
        });

      await db
        .update(paymentProcessing)
        .set({
          status: 'REQUIRES_RECONCILIATION',
          last_error: `INSUFFICIENT_STOCK: Variant ${failedVariantId}`,
          lease_token: null,
          lease_expires_at: null,
          updated_at: new Date(),
        })
        .where(
          and(
            eq(paymentProcessing.id, procRecord.id),
            eq(paymentProcessing.lease_token, leaseToken)
          )
        );

      const refundOpId = `ref_reconcile_${payment_key.replace(':', '_')}`;
      await db
        .insert(refundRecords)
        .values({
          refund_operation_id: refundOpId,
          order_id: null, // Nullable FK — order was never created
          payment_key,
          provider: normalizedProvider,
          amount_paise,
          currency,
          status: 'REQUESTED',
        })
        .onConflictDoNothing({ target: refundRecords.refund_operation_id });

      throw new Error(`INSUFFICIENT_STOCK: Inventory allocation failed for variant ${failedVariantId}`);
    }

    console.error('[OrderUtils] Error in processOrderSuccess:', error.message);

    // Release lease on unhandled error so retries or reconciliation can resume
    await db
      .update(paymentProcessing)
      .set({
        lease_token: null,
        lease_expires_at: null,
        last_error: error.message,
        updated_at: new Date(),
      })
      .where(
        and(
          eq(paymentProcessing.id, procRecord.id),
          eq(paymentProcessing.lease_token, leaseToken)
        )
      );

    throw error;
  }
}
