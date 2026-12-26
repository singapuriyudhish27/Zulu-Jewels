import crypto from 'crypto';
import { and, eq, sql } from 'drizzle-orm';
import { connectDB } from './db';
import { orderSideEffects } from '@/db/schema';
import { sendOrderEmail } from './emailService';
import { buildOrderEmailData } from './orderUtils';

let isWorkerActive = false;

/**
 * Single-worker bounded outbox dispatcher backed by PostgreSQL FOR UPDATE SKIP LOCKED.
 * Safe across both single-container and multi-replica deployments.
 */
export async function dispatchOutboxJob() {
  if (isWorkerActive) return;
  isWorkerActive = true;

  try {
    const db = await connectDB();

    while (true) {
      const leaseToken = crypto.randomUUID();
      const now = new Date();
      const leaseExpiresAt = new Date(now.getTime() + 60000); // 1 minute lease

      // Atomically claim next eligible job with FOR UPDATE SKIP LOCKED
      const claimed = await db.execute(sql`
        WITH next_job AS (
          SELECT id
          FROM order_side_effects
          WHERE status IN ('PENDING', 'FAILED')
            AND next_attempt_at <= ${now.toISOString()}::timestamptz
            AND attempt_count < 5
            AND (lease_token IS NULL OR lease_expires_at < ${now.toISOString()}::timestamptz)
          ORDER BY next_attempt_at ASC
          LIMIT 1
          FOR UPDATE SKIP LOCKED
        )
        UPDATE order_side_effects o
        SET status = 'PROCESSING',
            lease_token = ${leaseToken},
            lease_expires_at = ${leaseExpiresAt.toISOString()}::timestamptz,
            attempt_count = o.attempt_count + 1,
            updated_at = NOW()
        FROM next_job
        WHERE o.id = next_job.id
        RETURNING o.*
      `);

      const job = claimed.rows?.[0];
      if (!job) {
        break;
      }

      try {
        const emailData = await buildOrderEmailData(job.order_id);
        if (emailData) {
          await sendOrderEmail(job.type, emailData);
        }

        await db
          .update(orderSideEffects)
          .set({
            status: 'COMPLETED',
            lease_token: null,
            lease_expires_at: null,
            last_error: null,
            updated_at: new Date(),
          })
          .where(
            and(
              eq(orderSideEffects.id, job.id),
              eq(orderSideEffects.lease_token, leaseToken)
            )
          );
      } catch (jobErr) {
        console.error(`[OrderOutbox] Job ${job.operation_key} failed:`, jobErr.message);

        // Exponential backoff: 2s, 4s, 8s, 16s...
        const backoffMs = Math.pow(2, job.attempt_count) * 2000;
        const nextAttempt = new Date(Date.now() + backoffMs);

        await db
          .update(orderSideEffects)
          .set({
            status: 'FAILED',
            lease_token: null,
            lease_expires_at: null,
            next_attempt_at: nextAttempt,
            last_error: jobErr.message,
            updated_at: new Date(),
          })
          .where(
            and(
              eq(orderSideEffects.id, job.id),
              eq(orderSideEffects.lease_token, leaseToken)
            )
          );
      }
    }
  } catch (workerErr) {
    console.error('[OrderOutbox] Worker loop error:', workerErr.message);
  } finally {
    isWorkerActive = false;
  }
}

/**
 * Self-healing outbox recovery poller.
 * Ensures backed-off retries are processed even without incoming order triggers.
 */
let schedulerStarted = false;
export function startOutboxScheduler(intervalMs = 30000) {
  if (schedulerStarted || typeof window !== 'undefined') return;
  schedulerStarted = true;
  const timer = setInterval(() => {
    dispatchOutboxJob().catch((err) => {
      console.error('[OrderOutbox] Scheduler run error:', err.message);
    });
  }, intervalMs);
  if (timer.unref) timer.unref();
}
