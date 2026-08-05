// db/index.ts — typed data-access layer for RepairDesk.
//
// This module is the single replacement for every `supabase.from(...)` call.
// Each function mirrors a Supabase query pattern from the original app and
// returns the hand-written interfaces from types/index.ts, so UI code is
// unchanged by the Supabase -> Neon migration.
//
// Conventions:
//   - All functions are server-only (imported from Server Actions, API routes,
//     or server components). Never call from a client component.
//   - Mutations that should attribute actions to a user run inside
//     withUserCtx(), which SETs app.user_id so DB triggers reading
//     current_app_user_id() attribute correctly.
//   - RPCs (record_case_event, merge_cases, bulk_update_cases,
//     auto_escalate_cases) stay as Postgres functions, called via sql`...`.

import { db, pool } from './client'
import {
  users, userProfiles, vendors, vendorGroups, locations, assets,
  repairCases, caseActivityLog, caseAttachments, ticketComments,
  notifications, notificationOutbox, ticketTemplates, lineWebhookLogs,
  slaConfig, emailConfig, holidays,
} from './schema'
import type {
  UserProfile, Vendor, VendorGroup, Asset, RepairCase,
  CaseAttachment, CaseActivity, TicketComment, Notification,
  NotificationOutbox, Location, TicketTemplate, LineNotifyEvent,
  CaseStatus, UserRole,
} from '@/types'
import { eq, ne, and, inArray, desc, asc, notInArray, isNotNull, sql } from 'drizzle-orm'

// ─── helpers ─────────────────────────────────────────────────────────────

/**
 * Coerce a Drizzle timestamp (Date) to an ISO string for the hand-written
 * interfaces in types/index.ts, which declare all timestamps as `string`.
 * Returns null for null/undefined. Passes strings through unchanged.
 */
function iso(v: Date | string | null | undefined): string | null {
  if (v == null) return null
  return typeof v === 'string' ? v : v.toISOString()
}

/** Like iso() but with a fallback (for NOT NULL timestamps). */
function isoOr(v: Date | string | null | undefined, fallback = new Date().toISOString()): string {
  return iso(v) ?? fallback
}

/**
 * Run a callback inside a transaction with `app.user_id` set, so DB triggers
 * that call current_app_user_id() attribute the action to the given user.
 * Use this for every mutation path that should be audited.
 *
 *   await withUserCtx(userId, async (tx) => { ... })
 *
 * The tx type is inferred from db.transaction's callback signature so we
 * accept the PgTransaction (not the top-level NodePgDatabase) without a cast.
 */
type Tx = Parameters<Parameters<typeof db.transaction>[0]>[0]

export async function withUserCtx<T>(
  userId: string | null,
  fn: (tx: Tx) => Promise<T>,
): Promise<T> {
  return db.transaction(async (tx) => {
    if (userId) {
      await tx.execute(sql`SELECT set_config('app.user_id', ${userId}, true)`)
    } else {
      await tx.execute(sql`SELECT set_config('app.user_id', '', true)`)
    }
    return fn(tx)
  })
}

/** Map a raw user_profiles row to the UserProfile interface. */
function toUserProfile(r: typeof userProfiles.$inferSelect | null): UserProfile | null {
  if (!r) return null
  return {
    id: r.id,
    display_name: r.displayName,
    role: r.role as UserRole,
    vendor_id: r.vendorId,
    vendor_group_id: r.vendorGroupId,
    email: r.email,
    phone: r.phone,
    is_active: r.isActive ?? true,
    password_changed_at: null,
    created_at: isoOr(r.createdAt),
    updated_at: isoOr(r.updatedAt),
  }
}

function toVendor(r: typeof vendors.$inferSelect): Vendor {
  return {
    id: r.id,
    name: r.name,
    code: r.code,
    contact: r.contact,
    email: r.email,
    phone: r.phone,
    is_active: r.isActive ?? true,
    group_id: r.groupId,
    vendor_type: (r.vendorType as Vendor['vendor_type']) ?? 'company',
    auto_assign_enabled: r.autoAssignEnabled ?? false,
    max_active_tickets: r.maxActiveTickets ?? 10,
    auto_assign_strategy: (r.autoAssignStrategy as Vendor['auto_assign_strategy']) ?? null,
    escalation_chain: (r.escalationChain as Vendor['escalation_chain']) ?? null,
    created_at: isoOr(r.createdAt),
    updated_at: isoOr(r.updatedAt),
  }
}

function toAsset(r: typeof assets.$inferSelect): Asset {
  return {
    id: r.id,
    asset_code: r.assetCode,
    serial_number: r.serialNumber,
    model: r.model,
    mac_lan: r.macLan,
    mac_wlan: r.macWlan,
    vendor_id: r.vendorId,
    monthly_rent: r.monthlyRent ? Number(r.monthlyRent) : null,
    location: r.location,
    assigned_to: r.assignedTo,
    status: (r.status as Asset['status']) ?? 'available',
    description: r.description,
    contract_start: r.contractStart ?? null,
    contract_end: r.contractEnd ?? null,
    is_active: r.isActive ?? true,
    created_at: isoOr(r.createdAt),
    updated_at: isoOr(r.updatedAt),
  }
}

function toRepairCase(r: typeof repairCases.$inferSelect): RepairCase {
  return {
    id: r.id,
    case_no: r.caseNo ?? '',
    asset_id: r.assetId,
    title: r.title,
    description: r.description,
    priority: (r.priority as RepairCase['priority']) ?? 'low',
    status: (r.status as CaseStatus) ?? 'pending',
    confirmation_status: (r.confirmationStatus as RepairCase['confirmation_status']) ?? 'pending',
    category: (r.category as RepairCase['category']) ?? null,
    service_location: r.serviceLocation,
    created_by: r.createdBy,
    assigned_to: r.assignedTo,
    responded_at: iso(r.respondedAt),
    onsite_at: iso(r.onsiteAt),
    resolved_at: iso(r.resolvedAt),
    closed_at: iso(r.closedAt),
    closed_by: r.closedBy,
    sla_response_dl: iso(r.slaResponseDl),
    sla_onsite_dl: iso(r.slaOnsiteDl),
    sla_paused_total_seconds: r.slaPausedTotalSeconds ?? 0,
    sla_paused_at: iso(r.slaPausedAt),
    escalation_level: r.escalationLevel ?? 0,
    batch_id: r.batchId,
    owner_change_reason: r.ownerChangeReason,
    created_at: isoOr(r.createdAt),
    updated_at: isoOr(r.updatedAt),
  }
}

// ─── auth (users table) ──────────────────────────────────────────────────

export async function getUserByEmail(email: string) {
  const rows = await db.select().from(users).where(eq(users.email, email.toLowerCase())).limit(1)
  return rows[0] ?? null
}

export async function getUserById(id: string) {
  const rows = await db.select().from(users).where(eq(users.id, id)).limit(1)
  return rows[0] ?? null
}

export async function createUserWithProfile(input: {
  email: string
  passwordHash: string
  displayName: string
  role: UserRole
  vendorId?: string | null
  vendorGroupId?: string | null
}): Promise<{ userId: string; profile: UserProfile }> {
  // Two-step with compensation, mirroring the old auth.admin.createUser path.
  return withUserCtx(null, async (tx) => {
    const [userRow] = await tx
      .insert(users)
      .values({
        email: input.email.toLowerCase(),
        passwordHash: input.passwordHash,
        emailVerified: new Date(),
      })
      .returning({ id: users.id })
    if (!userRow) throw new Error('Failed to create auth user')

    try {
      const [profileRow] = await tx
        .insert(userProfiles)
        .values({
          id: userRow.id,
          displayName: input.displayName,
          role: input.role,
          vendorId: input.vendorId ?? null,
          vendorGroupId: input.vendorGroupId ?? null,
          email: input.email.toLowerCase(),
          isActive: true,
        })
        .returning()
      return { userId: userRow.id, profile: toUserProfile(profileRow)! }
    } catch (err) {
      // Compensation: delete the auth user if profile insert failed.
      await tx.delete(users).where(eq(users.id, userRow.id))
      throw err
    }
  })
}

export async function deleteUserCascade(userId: string): Promise<void> {
  // Deleting from users cascades to user_profiles (FK ON DELETE CASCADE).
  await db.delete(users).where(eq(users.id, userId))
}

export async function updateUserPassword(userId: string, passwordHash: string): Promise<void> {
  await db.update(users).set({ passwordHash, updatedAt: new Date() }).where(eq(users.id, userId))
}

// ─── user_profiles ───────────────────────────────────────────────────────

export async function getProfileByUserId(userId: string): Promise<UserProfile | null> {
  const rows = await db.select().from(userProfiles).where(eq(userProfiles.id, userId)).limit(1)
  return toUserProfile(rows[0] ?? null)
}

export async function listProfilesByRole(role: UserRole): Promise<UserProfile[]> {
  const rows = await db.select().from(userProfiles).where(eq(userProfiles.role, role))
  return rows.map(toUserProfile).filter(Boolean) as UserProfile[]
}

export async function listActiveVendorStaff(vendorGroupId?: string | null, vendorId?: string | null): Promise<UserProfile[]> {
  let q = db.select().from(userProfiles)
    .where(and(eq(userProfiles.role, 'vendor_staff'), eq(userProfiles.isActive, true)))
  if (vendorGroupId) {
    q = db.select().from(userProfiles)
      .where(and(eq(userProfiles.role, 'vendor_staff'), eq(userProfiles.isActive, true), eq(userProfiles.vendorGroupId, vendorGroupId)))
  } else if (vendorId) {
    q = db.select().from(userProfiles)
      .where(and(eq(userProfiles.role, 'vendor_staff'), eq(userProfiles.isActive, true), eq(userProfiles.vendorId, vendorId)))
  }
  const rows = await q
  return rows.map(toUserProfile).filter(Boolean) as UserProfile[]
}

export async function listProfilesByIds(ids: string[]): Promise<UserProfile[]> {
  if (ids.length === 0) return []
  const rows = await db.select().from(userProfiles).where(inArray(userProfiles.id, ids))
  return rows.map(toUserProfile).filter(Boolean) as UserProfile[]
}

// ─── vendors & vendor_groups ─────────────────────────────────────────────

export async function listVendors(): Promise<Vendor[]> {
  const rows = await db.select().from(vendors).orderBy(asc(vendors.name))
  return rows.map(toVendor)
}

export async function getVendorById(id: string): Promise<Vendor | null> {
  const rows = await db.select().from(vendors).where(eq(vendors.id, id)).limit(1)
  return rows[0] ? toVendor(rows[0]) : null
}

export async function listVendorGroups(): Promise<VendorGroup[]> {
  const rows = await db.select().from(vendorGroups).orderBy(asc(vendorGroups.name))
  return rows.map((r) => ({
    id: r.id, name: r.name, description: r.description,
    line_group_id: r.lineGroupId,
    line_notify_config: (r.lineNotifyConfig as VendorGroup['line_notify_config']) ?? null,
    vendors: [], created_at: isoOr(r.createdAt),
    updated_at: isoOr(r.updatedAt),
  }))
}

export async function getVendorGroupByLineId(lineGroupId: string): Promise<{ id: string; name: string } | null> {
  const rows = await db.select({ id: vendorGroups.id, name: vendorGroups.name })
    .from(vendorGroups).where(eq(vendorGroups.lineGroupId, lineGroupId)).limit(1)
  return rows[0] ?? null
}

// ─── assets ──────────────────────────────────────────────────────────────

export async function getAssetById(id: string): Promise<Asset | null> {
  const rows = await db.select().from(assets).where(eq(assets.id, id)).limit(1)
  return rows[0] ? toAsset(rows[0]) : null
}

export async function findAssetByCode(code: string): Promise<Asset | null> {
  const rows = await db.select().from(assets).where(eq(assets.assetCode, code)).limit(1)
  return rows[0] ? toAsset(rows[0]) : null
}

export async function searchAssets(query: string, limit = 20): Promise<Asset[]> {
  // ILIKE search across code / model / serial.
  const rows = await db.select().from(assets)
    .where(sql`${assets.assetCode} ILIKE ${'%' + query + '%'}
       OR ${assets.model} ILIKE ${'%' + query + '%'}
       OR ${assets.serialNumber} ILIKE ${'%' + query + '%'}`)
    .limit(limit)
  return rows.map(toAsset)
}

// ─── repair_cases ────────────────────────────────────────────────────────

export async function getCaseById(id: string): Promise<RepairCase | null> {
  const rows = await db.select().from(repairCases).where(eq(repairCases.id, id)).limit(1)
  return rows[0] ? toRepairCase(rows[0]) : null
}

export async function getCaseByCaseNo(caseNo: string) {
  const rows = await db.select().from(repairCases).where(eq(repairCases.caseNo, caseNo)).limit(1)
  return rows[0] ? toRepairCase(rows[0]) : null
}

export async function listRecentCases(limit = 200): Promise<RepairCase[]> {
  const rows = await db.select().from(repairCases)
    .orderBy(desc(repairCases.createdAt)).limit(limit)
  return rows.map(toRepairCase)
}

export async function listCasesForVendorGroup(vendorGroupId: string, limit = 200): Promise<RepairCase[]> {
  // Cases whose asset's vendor belongs to this group.
  const rows = await db.select({ c: repairCases })
    .from(repairCases)
    .innerJoin(assets, eq(assets.id, repairCases.assetId))
    .innerJoin(vendors, eq(vendors.id, assets.vendorId))
    .where(eq(vendors.groupId, vendorGroupId))
    .orderBy(desc(repairCases.createdAt))
    .limit(limit)
  return rows.map((r) => toRepairCase(r.c))
}

export async function listCasesCreatedBy(userId: string, limit = 200): Promise<RepairCase[]> {
  const rows = await db.select().from(repairCases)
    .where(eq(repairCases.createdBy, userId))
    .orderBy(desc(repairCases.createdAt)).limit(limit)
  return rows.map(toRepairCase)
}

export async function listCasesAssignedTo(userId: string, limit = 200): Promise<RepairCase[]> {
  const rows = await db.select().from(repairCases)
    .where(eq(repairCases.assignedTo, userId))
    .orderBy(desc(repairCases.createdAt)).limit(limit)
  return rows.map(toRepairCase)
}

export async function findOpenCaseForAsset(assetId: string): Promise<RepairCase | null> {
  const rows = await db.select().from(repairCases)
    .where(and(
      eq(repairCases.assetId, assetId),
      notInArray(repairCases.status, ['closed', 'cancelled']),
    ))
    .limit(1)
  return rows[0] ? toRepairCase(rows[0]) : null
}

/**
 * The most recent open case belonging to a vendor group — used by the LINE
 * webhook to attach photos to the right case. The vendor-group filter MUST be
 * inside the query (3-hop join repair_cases -> assets -> vendors), matching
 * the bug fix from the original migration.
 */
export async function getRecentOpenCaseForVendorGroup(vendorGroupId: string): Promise<{ id: string; case_no: string | null; asset_id: string | null } | null> {
  const rows = await db.select({
    id: repairCases.id, case_no: repairCases.caseNo, asset_id: repairCases.assetId,
  })
    .from(repairCases)
    .innerJoin(assets, eq(assets.id, repairCases.assetId))
    .innerJoin(vendors, eq(vendors.id, assets.vendorId))
    .where(and(
      eq(vendors.groupId, vendorGroupId),
      notInArray(repairCases.status, ['closed', 'cancelled']),
    ))
    .orderBy(desc(repairCases.createdAt)).limit(1)
  return rows[0] ?? null
}

// ─── case children (attachments, activity, comments) ─────────────────────

export async function listAttachments(caseId: string): Promise<CaseAttachment[]> {
  const rows = await db.select().from(caseAttachments)
    .where(eq(caseAttachments.caseId, caseId))
    .orderBy(asc(caseAttachments.createdAt))
  return rows.map((r) => ({
    id: r.id, case_id: r.caseId ?? '', file_path: r.filePath,
    file_name: r.fileName, file_size: r.fileSize ?? null,
    uploaded_by: r.uploadedBy ?? null, created_at: isoOr(r.createdAt),
  }))
}

export async function insertAttachment(input: {
  caseId: string; filePath: string; fileName: string; fileSize: number | null;
  uploadedBy: string | null; activityId?: string | null;
}): Promise<void> {
  await db.insert(caseAttachments).values({
    caseId: input.caseId, filePath: input.filePath, fileName: input.fileName,
    fileSize: input.fileSize, uploadedBy: input.uploadedBy,
    activityId: input.activityId ?? null,
  })
}

export async function listActivity(caseId: string): Promise<CaseActivity[]> {
  const rows = await db.select().from(caseActivityLog)
    .where(eq(caseActivityLog.caseId, caseId))
    .orderBy(asc(caseActivityLog.createdAt))
  return rows.map((r) => ({
    id: r.id, case_id: r.caseId ?? '', user_id: r.userId ?? null,
    action: r.action, old_value: r.oldValue ?? null, new_value: r.newValue ?? null,
    metadata: (r.metadata as Record<string, unknown>) ?? null,
    created_at: isoOr(r.createdAt),
  }))
}

export async function insertActivity(input: {
  caseId: string; userId: string | null; action: string;
  oldValue?: string | null; newValue?: string | null; metadata?: Record<string, unknown> | null;
}): Promise<string> {
  const [row] = await db.insert(caseActivityLog).values({
    caseId: input.caseId, userId: input.userId, action: input.action,
    oldValue: input.oldValue ?? null, newValue: input.newValue ?? null,
    metadata: input.metadata ?? null,
  }).returning({ id: caseActivityLog.id })
  return row!.id
}

export async function listComments(caseId: string): Promise<TicketComment[]> {
  const rows = await db.select().from(ticketComments)
    .where(eq(ticketComments.caseId, caseId))
    .orderBy(asc(ticketComments.createdAt))
  return rows.map((r) => ({
    id: r.id, case_id: r.caseId, author_id: r.authorId, content: r.content,
    is_internal: r.isInternal ?? false,
    created_at: isoOr(r.createdAt),
    updated_at: isoOr(r.updatedAt),
    parent_id: null,
  }))
}

export async function insertComment(input: {
  caseId: string; authorId: string; content: string; isInternal?: boolean;
}): Promise<void> {
  await db.insert(ticketComments).values({
    caseId: input.caseId, authorId: input.authorId, content: input.content,
    isInternal: input.isInternal ?? false,
  })
}

// ─── notifications (in-app feed) ─────────────────────────────────────────

export async function getUnreadNotificationCount(userId: string): Promise<number> {
  const rows = await db.select({ count: sql<number>`count(*)::int` })
    .from(notifications)
    .where(and(eq(notifications.userId, userId), eq(notifications.isRead, false)))
  return rows[0]?.count ?? 0
}

export async function listNotifications(userId: string, limit = 50): Promise<Notification[]> {
  const rows = await db.select().from(notifications)
    .where(eq(notifications.userId, userId))
    .orderBy(desc(notifications.createdAt)).limit(limit)
  return rows.map((r) => ({
    id: r.id, user_id: r.userId ?? '', case_id: r.caseId ?? null,
    type: r.type as Notification['type'], message: r.message,
    is_read: r.isRead ?? false, created_at: isoOr(r.createdAt),
  }))
}

// ─── locations & templates & holidays ────────────────────────────────────

export async function listLocations(): Promise<Location[]> {
  const rows = await db.select().from(locations)
    .where(eq(locations.isActive, true)).orderBy(asc(locations.sortOrder))
  return rows.map((r) => ({
    id: r.id, name: r.name, building: r.building, floor: r.floor,
    is_active: r.isActive ?? true, sort_order: r.sortOrder ?? 0,
    created_at: isoOr(r.createdAt),
    updated_at: isoOr(r.updatedAt),
  }))
}

export async function listTemplates(): Promise<TicketTemplate[]> {
  const rows = await db.select().from(ticketTemplates)
    .where(eq(ticketTemplates.isActive, true))
    .orderBy(asc(ticketTemplates.name))
  return rows.map((r) => ({
    id: r.id, name: r.name, description: r.description ?? null,
    category: r.category ?? null,
    priority: (r.priority as TicketTemplate['priority']) ?? null,
    title_template: r.title, description_template: null,
    is_active: r.isActive ?? true, created_by: r.createdBy ?? null,
    created_at: isoOr(r.createdAt),
    updated_at: isoOr(r.updatedAt),
  }))
}

export async function listHolidays(): Promise<{ date: string; name: string }[]> {
  const rows = await db.select({ date: holidays.date, name: holidays.name })
    .from(holidays).orderBy(asc(holidays.date))
  return rows.map((r) => ({ date: r.date, name: r.name }))
}

// ─── config singletons ───────────────────────────────────────────────────

export async function getSlaConfig() {
  const rows = await db.select().from(slaConfig).limit(1)
  return rows[0] ?? null
}

export async function getEmailConfig() {
  const rows = await db.select().from(emailConfig).limit(1)
  return rows[0] ?? null
}

// ─── RPCs (kept as Postgres functions) ───────────────────────────────────

/**
 * Enqueue notification outbox rows for a case event. Runs in the caller's
 * transaction context. Must be called inside withUserCtx() if attribution
 * matters (the function itself takes p_actor_id but triggers read app.user_id).
 */
export async function recordCaseEvent(
  caseId: string,
  event: LineNotifyEvent,
  actorId: string | null = null,
  metadata: Record<string, unknown> | null = null,
): Promise<number> {
  const res = await db.execute(
    sql`SELECT record_case_event(${caseId}, ${event}, ${actorId}, ${metadata ?? null}) AS inserted`,
  )
  return (res.rows[0] as { inserted?: number } | undefined)?.inserted ?? 0
}

export async function mergeCases(sourceId: string, targetId: string) {
  const res = await db.execute(
    sql`SELECT * FROM merge_cases(${sourceId}, ${targetId})`,
  )
  return res.rows[0] as { ok: boolean; message: string; moved_comments: number; moved_attachments: number; moved_activities: number }
}

export async function bulkUpdateCases(ids: string[], status: string) {
  // Pass the array as a parameter and cast to uuid[] in SQL. Drizzle binds
  // JS arrays as a Postgres array parameter.
  const res = await db.execute(
    sql`SELECT * FROM bulk_update_cases(${ids}::uuid[], ${status})`,
  )
  return res.rows[0] as { updated_count: number; skipped_ids: string[]; skipped_reasons: string[] }
}

export async function autoEscalateCases() {
  await db.execute(sql`SELECT auto_escalate_cases()`)
}

// ─── notification outbox (drain worker reads these) ──────────────────────

export async function listDueOutbox(limit = 50): Promise<NotificationOutbox[]> {
  const rows = await db.select().from(notificationOutbox)
    .where(and(
      eq(notificationOutbox.status, 'pending'),
      sql`${notificationOutbox.nextAttemptAt} <= now()`,
    ))
    .orderBy(asc(notificationOutbox.nextAttemptAt)).limit(limit)
  return rows.map((r) => ({
    id: r.id, case_id: r.caseId ?? null, event: r.event as LineNotifyEvent,
    channel: r.channel as 'line' | 'email',
    payload: (r.payload as Record<string, unknown>) ?? {},
    status: r.status as NotificationOutbox['status'], attempts: r.attempts,
    max_attempts: r.maxAttempts, last_error: r.lastError ?? null,
    next_attempt_at: isoOr(r.nextAttemptAt),
    created_at: isoOr(r.createdAt), sent_at: iso(r.sentAt),
  }))
}

export async function markOutboxSent(id: string): Promise<void> {
  await db.update(notificationOutbox)
    .set({ status: 'sent', sentAt: new Date(), lastError: null })
    .where(eq(notificationOutbox.id, id))
}

export async function markOutboxFailed(id: string, attempts: number, isDead: boolean, nextAttemptAt: Date): Promise<void> {
  await db.update(notificationOutbox).set({
    status: isDead ? 'dead' : 'failed',
    attempts,
    nextAttemptAt,
    lastError: 'dispatch failed',
  }).where(eq(notificationOutbox.id, id))
}

// ─── LINE webhook logs ───────────────────────────────────────────────────

export async function insertLineWebhookLog(input: {
  eventType: string; groupId?: string | null; userId?: string | null;
  messageType?: string | null; messageText?: string | null;
}): Promise<void> {
  await db.insert(lineWebhookLogs).values({
    eventType: input.eventType, groupId: input.groupId ?? null,
    userId: input.userId ?? null, messageType: input.messageType ?? null,
    messageText: input.messageText ?? null, processed: false,
  })
}

export async function listRecentLineWebhookLogs(limit = 50) {
  const rows = await db.select().from(lineWebhookLogs)
    .orderBy(desc(lineWebhookLogs.receivedAt)).limit(limit)
  return rows
}

// ─── raw pool export (for routes that need SQL not expressible via Drizzle) ─
export { pool }
