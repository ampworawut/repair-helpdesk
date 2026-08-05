// db/schema.ts — Drizzle table definitions for RepairDesk (Neon Postgres).
//
// Mirrors neon/schema.sql 1:1. Keep these in sync with the SQL schema:
// if you ALTER the DB, update both files. The CHECK constraints from the SQL
// are NOT re-declared here (Drizzle can't enforce them client-side anyway);
// the DB remains the source of truth for constraint enforcement.
//
// Types are inferred from these definitions via `InferSelectModel` /
// `InferInsertModel`. The data-access layer in db/index.ts maps these rows
// to the hand-written interfaces in types/index.ts so UI code is unchanged.

import {
  pgTable, uuid, text, integer, boolean, timestamp, date, jsonb,
  numeric, primaryKey, uniqueIndex, index, pgEnum,
} from 'drizzle-orm/pg-core'

// ── Enums (text-based to match the SQL CHECK constraints) ────────────────
// We use text columns with CHECK in the DB (not pg enums) to match the
// original schema exactly. Declared here only for documentation; not used
// as column types.

// ── users (Auth.js identity) ─────────────────────────────────────────────
export const users = pgTable('users', {
  id: uuid('id').primaryKey().defaultRandom(),
  email: text('email').notNull().unique(),
  passwordHash: text('password_hash').notNull(),
  emailVerified: timestamp('email_verified', { withTimezone: true }),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
})

// ── user_profiles ────────────────────────────────────────────────────────
export const userProfiles = pgTable('user_profiles', {
  id: uuid('id').primaryKey(), // FK -> users(id) ON DELETE CASCADE (in DB)
  displayName: text('display_name').notNull(),
  role: text('role').notNull().default('helpdesk'),
  vendorId: uuid('vendor_id'),
  email: text('email'),
  phone: text('phone'),
  isActive: boolean('is_active').default(true),
  createdAt: timestamp('created_at', { withTimezone: true }).defaultNow(),
  updatedAt: timestamp('updated_at', { withTimezone: true }).defaultNow(),
  vendorGroupId: uuid('vendor_group_id'),
})

// ── vendor_groups ────────────────────────────────────────────────────────
export const vendorGroups = pgTable('vendor_groups', {
  id: uuid('id').primaryKey().defaultRandom(),
  name: text('name').notNull(),
  description: text('description'),
  createdAt: timestamp('created_at', { withTimezone: true }).defaultNow(),
  updatedAt: timestamp('updated_at', { withTimezone: true }).defaultNow(),
  lineNotifyConfig: jsonb('line_notify_config'),
  lineGroupId: text('line_group_id'),
})

// ── vendors ──────────────────────────────────────────────────────────────
export const vendors = pgTable('vendors', {
  id: uuid('id').primaryKey().defaultRandom(),
  name: text('name').notNull(),
  code: text('code').unique(),
  contact: text('contact'),
  email: text('email'),
  phone: text('phone'),
  isActive: boolean('is_active').default(true),
  autoAssignEnabled: boolean('auto_assign_enabled').default(false),
  maxActiveTickets: integer('max_active_tickets').default(10),
  autoAssignStrategy: text('auto_assign_strategy').default('round_robin'),
  escalationChain: jsonb('escalation_chain').default([]),
  createdAt: timestamp('created_at', { withTimezone: true }).defaultNow(),
  updatedAt: timestamp('updated_at', { withTimezone: true }).defaultNow(),
  groupId: uuid('group_id'),
  vendorType: text('vendor_type').default('company'),
  lastAssignedIndex: integer('last_assigned_index').notNull().default(0),
  lastAssignedAt: timestamp('last_assigned_at', { withTimezone: true }),
})

// ── locations ────────────────────────────────────────────────────────────
export const locations = pgTable('locations', {
  id: uuid('id').primaryKey().defaultRandom(),
  name: text('name').notNull().unique(),
  building: text('building'),
  floor: text('floor'),
  isActive: boolean('is_active').default(true),
  sortOrder: integer('sort_order').default(0),
  createdAt: timestamp('created_at', { withTimezone: true }).defaultNow(),
  updatedAt: timestamp('updated_at', { withTimezone: true }).defaultNow(),
})

// ── vendor_staff_skills ──────────────────────────────────────────────────
export const vendorStaffSkills = pgTable('vendor_staff_skills', {
  id: uuid('id').primaryKey().defaultRandom(),
  staffId: uuid('staff_id').notNull(),
  skill: text('skill').notNull(),
  createdAt: timestamp('created_at', { withTimezone: true }).defaultNow(),
}, (t) => ({
  staffSkillUniq: uniqueIndex('vendor_staff_skills_staff_id_skill_key').on(t.staffId, t.skill),
}))

// ── assets ───────────────────────────────────────────────────────────────
export const assets = pgTable('assets', {
  id: uuid('id').primaryKey().defaultRandom(),
  assetCode: text('asset_code').notNull().unique(),
  serialNumber: text('serial_number'),
  model: text('model'),
  macLan: text('mac_lan'),
  macWlan: text('mac_wlan'),
  vendorId: uuid('vendor_id'),
  monthlyRent: numeric('monthly_rent', { precision: 10, scale: 2 }),
  location: text('location'),
  assignedTo: text('assigned_to'),
  status: text('status').default('available'),
  description: text('description'),
  contractStart: date('contract_start'),
  contractEnd: date('contract_end'),
  isActive: boolean('is_active').default(true),
  createdAt: timestamp('created_at', { withTimezone: true }).defaultNow(),
  updatedAt: timestamp('updated_at', { withTimezone: true }).defaultNow(),
})

// ── ticket_templates ─────────────────────────────────────────────────────
export const ticketTemplates = pgTable('ticket_templates', {
  id: uuid('id').primaryKey().defaultRandom(),
  name: text('name').notNull(),
  title: text('title').notNull(),
  description: text('description'),
  priority: text('priority').default('low'),
  category: text('category'),
  isActive: boolean('is_active').default(true),
  createdBy: uuid('created_by'),
  createdAt: timestamp('created_at', { withTimezone: true }).defaultNow(),
  updatedAt: timestamp('updated_at', { withTimezone: true }).defaultNow(),
})

// ── repair_cases ─────────────────────────────────────────────────────────
export const repairCases = pgTable('repair_cases', {
  id: uuid('id').primaryKey().defaultRandom(),
  // NOTE: the DB column is NOT NULL (the BEFORE INSERT trigger generate_case_no()
  // fills it), but Drizzle's type system doesn't know about triggers. Typed as
  // nullable here so inserts that omit caseNo compile; the DB enforces NOT NULL.
  caseNo: text('case_no').unique(),
  assetId: uuid('asset_id'),
  title: text('title').notNull(),
  description: text('description'),
  priority: text('priority').default('low'),
  status: text('status').default('pending'),
  serviceLocation: text('service_location'),
  createdBy: uuid('created_by'),
  assignedTo: uuid('assigned_to'),
  respondedAt: timestamp('responded_at', { withTimezone: true }),
  onsiteAt: timestamp('onsite_at', { withTimezone: true }),
  resolvedAt: timestamp('resolved_at', { withTimezone: true }),
  closedAt: timestamp('closed_at', { withTimezone: true }),
  closedBy: uuid('closed_by'),
  slaResponseDl: timestamp('sla_response_dl', { withTimezone: true }),
  slaOnsiteDl: timestamp('sla_onsite_dl', { withTimezone: true }),
  slaPausedTotalSeconds: integer('sla_paused_total_seconds').default(0),
  slaPausedAt: timestamp('sla_paused_at', { withTimezone: true }),
  escalationLevel: integer('escalation_level').default(0),
  confirmationStatus: text('confirmation_status').default('pending'),
  batchId: uuid('batch_id'),
  ownerChangeReason: text('owner_change_reason'),
  createdAt: timestamp('created_at', { withTimezone: true }).defaultNow(),
  updatedAt: timestamp('updated_at', { withTimezone: true }).defaultNow(),
  subCategory: text('sub_category'),
  category: text('category'),
})

// ── case_activity_log ────────────────────────────────────────────────────
export const caseActivityLog = pgTable('case_activity_log', {
  id: uuid('id').primaryKey().defaultRandom(),
  caseId: uuid('case_id'),
  userId: uuid('user_id'),
  action: text('action').notNull(),
  oldValue: text('old_value'),
  newValue: text('new_value'),
  metadata: jsonb('metadata'),
  createdAt: timestamp('created_at', { withTimezone: true }).defaultNow(),
})

// ── case_attachments ─────────────────────────────────────────────────────
export const caseAttachments = pgTable('case_attachments', {
  id: uuid('id').primaryKey().defaultRandom(),
  caseId: uuid('case_id'),
  filePath: text('file_path').notNull(),
  fileName: text('file_name').notNull(),
  fileSize: integer('file_size'),
  uploadedBy: uuid('uploaded_by'),
  createdAt: timestamp('created_at', { withTimezone: true }).defaultNow(),
  activityId: uuid('activity_id'),
})

// ── ticket_comments ──────────────────────────────────────────────────────
export const ticketComments = pgTable('ticket_comments', {
  id: uuid('id').primaryKey().defaultRandom(),
  caseId: uuid('case_id').notNull(),
  authorId: uuid('author_id').notNull(),
  content: text('content').notNull(),
  isInternal: boolean('is_internal').default(false),
  createdAt: timestamp('created_at', { withTimezone: true }).defaultNow(),
  updatedAt: timestamp('updated_at', { withTimezone: true }).defaultNow(),
})

// ── notifications (in-app feed) ──────────────────────────────────────────
export const notifications = pgTable('notifications', {
  id: uuid('id').primaryKey().defaultRandom(),
  userId: uuid('user_id'),
  caseId: uuid('case_id'),
  type: text('type').notNull(),
  message: text('message').notNull(),
  isRead: boolean('is_read').default(false),
  createdAt: timestamp('created_at', { withTimezone: true }).defaultNow(),
})

// ── line_webhook_logs ────────────────────────────────────────────────────
export const lineWebhookLogs = pgTable('line_webhook_logs', {
  id: uuid('id').primaryKey().defaultRandom(),
  eventType: text('event_type').notNull(),
  groupId: text('group_id'),
  userId: text('user_id'),
  messageType: text('message_type'),
  messageText: text('message_text'),
  receivedAt: timestamp('received_at', { withTimezone: true }).defaultNow(),
  processed: boolean('processed').default(false),
})

// ── admin_audit_log ──────────────────────────────────────────────────────
export const adminAuditLog = pgTable('admin_audit_log', {
  id: uuid('id').primaryKey().defaultRandom(),
  userId: uuid('user_id'),
  action: text('action').notNull(),
  entityType: text('entity_type').notNull(),
  entityId: text('entity_id'),
  details: jsonb('details'),
  ipAddress: text('ip_address'),
  createdAt: timestamp('created_at', { withTimezone: true }).defaultNow(),
})

// ── notification_outbox (transactional queue) ────────────────────────────
export const notificationOutbox = pgTable('notification_outbox', {
  id: uuid('id').primaryKey().defaultRandom(),
  caseId: uuid('case_id'),
  event: text('event').notNull(),
  channel: text('channel').notNull(),
  payload: jsonb('payload').notNull().default({}),
  status: text('status').notNull().default('pending'),
  attempts: integer('attempts').notNull().default(0),
  maxAttempts: integer('max_attempts').notNull().default(5),
  lastError: text('last_error'),
  nextAttemptAt: timestamp('next_attempt_at', { withTimezone: true }).notNull().defaultNow(),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  sentAt: timestamp('sent_at', { withTimezone: true }),
})

// ── singletons & misc ────────────────────────────────────────────────────
export const slaConfig = pgTable('sla_config', {
  id: integer('id').primaryKey(),
  responseHours: numeric('response_hours', { precision: 5, scale: 2 }).notNull().default('4'),
  onsiteHours: numeric('onsite_hours', { precision: 5, scale: 2 }).notNull().default('18'),
  workStartHour: integer('work_start_hour').notNull().default(8),
  workStartMin: integer('work_start_min').notNull().default(30),
  workEndHour: integer('work_end_hour').notNull().default(17),
  workEndMin: integer('work_end_min').notNull().default(30),
  updatedAt: timestamp('updated_at', { withTimezone: true }).defaultNow(),
  updatedBy: uuid('updated_by'),
})

export const emailConfig = pgTable('email_config', {
  id: integer('id').primaryKey(),
  enabled: boolean('enabled').notNull().default(false),
  provider: text('provider').notNull().default('resend'),
  fromAddress: text('from_address').notNull().default('RepairDesk <noreply@repairdesk.app>'),
  resendApiKey: text('resend_api_key').default(''),
  smtpHost: text('smtp_host').default(''),
  smtpPort: integer('smtp_port').default(587),
  smtpUser: text('smtp_user').default(''),
  smtpPass: text('smtp_pass').default(''),
  notifyOnCreate: boolean('notify_on_create').notNull().default(true),
  notifyOnAssign: boolean('notify_on_assign').notNull().default(true),
  notifyOnResolve: boolean('notify_on_resolve').notNull().default(true),
  notifyOnClose: boolean('notify_on_close').notNull().default(true),
  notifyOnSlaBreach: boolean('notify_on_sla_breach').notNull().default(true),
  updatedAt: timestamp('updated_at', { withTimezone: true }).defaultNow(),
  updatedBy: uuid('updated_by'),
})

export const holidays = pgTable('holidays', {
  id: uuid('id').primaryKey().defaultRandom(),
  date: date('date').notNull().unique(),
  name: text('name').notNull(),
  createdAt: timestamp('created_at', { withTimezone: true }).defaultNow(),
  createdBy: uuid('created_by'),
})

export const caseNumberSeq = pgTable('case_number_seq', {
  yearPrefix: text('year_prefix').primaryKey(),
  lastNumber: integer('last_number').notNull().default(0),
})

// ── Inferred row types (for internal use in db/index.ts) ─────────────────
export type User = typeof users.$inferSelect
export type UserInsert = typeof users.$inferInsert
export type UserProfileRow = typeof userProfiles.$inferSelect
export type RepairCaseRow = typeof repairCases.$inferSelect
export type AssetRow = typeof assets.$inferSelect
export type VendorRow = typeof vendors.$inferSelect
export type VendorGroupRow = typeof vendorGroups.$inferSelect
export type TicketCommentRow = typeof ticketComments.$inferSelect
export type CaseActivityRow = typeof caseActivityLog.$inferSelect
export type CaseAttachmentRow = typeof caseAttachments.$inferSelect
export type NotificationRow = typeof notifications.$inferSelect
export type NotificationOutboxRow = typeof notificationOutbox.$inferSelect
export type LocationRow = typeof locations.$inferSelect
export type TicketTemplateRow = typeof ticketTemplates.$inferSelect
export type LineWebhookLogRow = typeof lineWebhookLogs.$inferSelect
export type SlaConfigRow = typeof slaConfig.$inferSelect
export type EmailConfigRow = typeof emailConfig.$inferSelect
export type HolidayRow = typeof holidays.$inferSelect
