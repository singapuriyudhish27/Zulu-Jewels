import { eq } from 'drizzle-orm';
import { connectDB } from '@/lib/db';
import { siteSettings } from '@/db/schema';

function toIso(value) {
  if (!value) return null;
  return value instanceof Date ? value.toISOString() : new Date(value).toISOString();
}

export function computeMaintenanceActive(settings) {
  if (!settings?.maintenance_enabled) return false;
  if (!settings.maintenance_starts_at || !settings.maintenance_ends_at) return false;

  const now = Date.now();
  const start = new Date(settings.maintenance_starts_at).getTime();
  const end = new Date(settings.maintenance_ends_at).getTime();

  return now >= start && now <= end;
}

export async function getSiteSettings() {
  const db = await connectDB();
  const [existing] = await db
    .select()
    .from(siteSettings)
    .where(eq(siteSettings.id, 1))
    .limit(1);

  if (existing) return existing;

  const [inserted] = await db
    .insert(siteSettings)
    .values({
      id: 1,
      maintenance_enabled: false,
      maintenance_message: null,
      maintenance_starts_at: null,
      maintenance_ends_at: null,
    })
    .onConflictDoNothing({ target: siteSettings.id })
    .returning();

  if (inserted) return inserted;

  const [fallback] = await db
    .select()
    .from(siteSettings)
    .where(eq(siteSettings.id, 1))
    .limit(1);
  return fallback;
}

export async function getMaintenanceStatus() {
  const settings = await getSiteSettings();
  const active = computeMaintenanceActive(settings);

  return {
    active,
    message: settings.maintenance_message || 'We are currently performing scheduled maintenance. Please check back soon.',
    startsAt: toIso(settings.maintenance_starts_at),
    endsAt: toIso(settings.maintenance_ends_at),
    enabled: Boolean(settings.maintenance_enabled),
  };
}
