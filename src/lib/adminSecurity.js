import crypto from 'crypto';
import { eq } from 'drizzle-orm';
import { connectDB } from '@/lib/db';
import { adminSecurity } from '@/db/schema';

export function generateAdminSlug() {
  return crypto.randomBytes(16).toString('base64url');
}

export async function getCurrentAdminSlug() {
  const db = await connectDB();
  const [record] = await db
    .select()
    .from(adminSecurity)
    .where(eq(adminSecurity.id, 1))
    .limit(1);

  if (!record) {
    const slug = generateAdminSlug();
    const [inserted] = await db
      .insert(adminSecurity)
      .values({ id: 1, route_slug: slug })
      .onConflictDoNothing({ target: adminSecurity.id })
      .returning();

    if (inserted) return inserted.route_slug;

    const [existing] = await db
      .select()
      .from(adminSecurity)
      .where(eq(adminSecurity.id, 1))
      .limit(1);
    return existing.route_slug;
  }

  return record.route_slug;
}

export async function validateAdminSlug(slug) {
  if (!slug || typeof slug !== 'string') return false;
  const current = await getCurrentAdminSlug();
  return slug === current;
}

export async function rotateAdminSlug() {
  const db = await connectDB();
  const newSlug = generateAdminSlug();
  const now = new Date();

  await db
    .insert(adminSecurity)
    .values({
      id: 1,
      route_slug: newSlug,
      rotated_at: now,
      updated_at: now,
    })
    .onConflictDoUpdate({
      target: adminSecurity.id,
      set: {
        route_slug: newSlug,
        rotated_at: now,
        updated_at: now,
      },
    });

  return newSlug;
}

export function getAdminPortalPath(slug) {
  return `/portal/${slug}`;
}
