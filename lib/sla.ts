/**
 * SLA — client-side display helpers.
 *
 * Deadline *computation* has moved to the database (migrations 024 + 025):
 *   - calc_response_deadline(ts) and calc_onsite_deadline(ts) are PL/pgSQL
 *     functions that read sla_config + holidays and operate in Asia/Bangkok.
 *   - A BEFORE INSERT trigger populates sla_response_dl on case creation.
 *   - The state-machine trigger populates sla_onsite_dl on transition into
 *     'responded'.
 *
 * This module now only contains helpers that READ the already-computed
 * deadline columns for display in the UI. Everything that previously WRITES
 * a deadline has been removed because it was dead code — no caller ever set
 * sla_response_dl / sla_onsite_dl, which is why the entire SLA subsystem
 * silently did nothing (audit finding #6).
 */

export type SLAStatus = 'ok' | 'warning' | 'breached';

export interface SLAInfo {
  status: SLAStatus;
  label: string;
  remainingMs: number | null; // milliseconds until deadline (null if breached)
}

/**
 * No-op stub. SLA config + holidays are now read by the DB functions
 * directly (migrations 024). This remains exported only because
 * components/sla-init.tsx imports it; the component is kept as a placeholder
 * so app/layout.tsx does not need to change. Safe to remove the component
 * and this function in a follow-up.
 */
export async function loadSLAConfig(): Promise<void> {
  return;
}

/**
 * Evaluate SLA status for a given deadline (already computed and stored).
 */
export function evaluateSLA(deadline: Date | string | null): SLAInfo {
  if (!deadline) {
    return { status: 'ok', label: 'ไม่มีกำหนด', remainingMs: null };
  }

  const dl = new Date(deadline);
  const now = new Date();
  const diff = dl.getTime() - now.getTime();

  if (diff <= 0) {
    return {
      status: 'breached',
      label: formatBreached(diff),
      remainingMs: null,
    };
  }

  const remainingHours = diff / (1000 * 60 * 60);

  if (remainingHours < 1) {
    return {
      status: 'warning',
      label: `⚠️ เหลือ ${formatDuration(diff)}`,
      remainingMs: diff,
    };
  }

  return {
    status: 'ok',
    label: `⏳ เหลือ ${formatDuration(diff)}`,
    remainingMs: diff,
  };
}

// ─── formatting ───────────────────────────────────────

function formatDuration(ms: number): string {
  const abs = Math.abs(ms);
  const hours = Math.floor(abs / (1000 * 60 * 60));
  const mins = Math.floor((abs % (1000 * 60 * 60)) / (1000 * 60));

  if (hours > 0 && mins > 0) return `${hours} ชม. ${mins} นาที`;
  if (hours > 0) return `${hours} ชม.`;
  return `${mins} นาที`;
}

function formatBreached(ms: number): string {
  const abs = Math.abs(ms);
  return `🔴 เกินกำหนด ${formatDuration(abs)}`;
}

/**
 * Format how long an SLA was met (e.g., "✅ ตอบรับภายใน 1 ชม. 20 นาที")
 */
export function formatMet(createdAt: string | Date, respondedAt: string | Date): string {
  const diff = new Date(respondedAt).getTime() - new Date(createdAt).getTime();
  if (diff <= 0) return '';
  return `✅ ตอบรับภายใน ${formatDuration(diff)}`;
}

// ─── SLA pause/resume ────────────────────────────────

interface SLACase {
  status?: string;
  sla_paused_at?: string | Date | null;
  sla_paused_total_seconds?: number | null;
}

/**
 * Call when case status changes — returns { shouldPause: true } when entering 'on_hold'.
 */
export function pauseSLA(kase: SLACase): { shouldPause: boolean } {
  return { shouldPause: kase.status === 'on_hold' };
}

/**
 * Call when case status changes — returns { shouldResume: true } when leaving 'on_hold'.
 */
export function resumeSLA(kase: SLACase): { shouldResume: boolean } {
  return { shouldResume: kase.status !== 'on_hold' };
}

/**
 * Calculate total paused duration in milliseconds.
 * If the SLA is currently paused (sla_paused_at is set), add the elapsed time since
 * sla_paused_at to the previously accumulated total.
 *
 * @param sla_paused_total_seconds  Accumulated paused seconds from prior pause cycles
 * @param sla_paused_at             Timestamp when current pause started (null if not paused)
 * @returns Total paused duration in milliseconds
 */
export function calculatePausedDuration(
  sla_paused_total_seconds: number | null | undefined,
  sla_paused_at: string | Date | null | undefined,
): number {
  const accumulatedMs = (sla_paused_total_seconds ?? 0) * 1000;

  if (!sla_paused_at) return accumulatedMs;

  const pausedAt = new Date(sla_paused_at).getTime();
  const now = Date.now();
  const currentPauseMs = Math.max(0, now - pausedAt);

  return accumulatedMs + currentPauseMs;
}

/**
 * Adjust an SLA deadline by adding the total paused time back,
 * so the clock effectively stops during pauses.
 *
 * @param deadline     Original SLA deadline
 * @param totalPausedMs Total paused duration in milliseconds (from calculatePausedDuration)
 * @returns New deadline with paused time added
 */
export function adjustDeadlineForPause(
  deadline: string | Date,
  totalPausedMs: number,
): Date {
  return new Date(new Date(deadline).getTime() + totalPausedMs);
}

// ─── Escalation helpers ──────────────────────────────

export interface EscalationInfo {
  label: string;
  color: string;
}

const ESCALATION_LEVELS: EscalationInfo[] = [
  { label: 'ปกติ', color: 'green' },
  { label: 'เลื่อนระดับ 1 (ผู้ให้เช่า)', color: 'yellow' },
  { label: 'เลื่อนระดับ 2 (ผู้ควบคุม)', color: 'orange' },
  { label: 'เลื่อนระดับ 3 (ผู้ดูแลระบบ)', color: 'red' },
];

/**
 * Get escalation level label and colour in Thai.
 * @param level 0=normal, 1=tenant, 2=supervisor, 3=admin
 */
export function getEscalationLevel(level: number): EscalationInfo {
  if (level < 0 || level >= ESCALATION_LEVELS.length) {
    return ESCALATION_LEVELS[0]; // fallback to normal
  }
  return ESCALATION_LEVELS[level];
}
