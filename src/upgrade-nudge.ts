import { cachlyUrl } from './cachly-url.js';
import { UEBERNAHME_BEFEHL } from './konto-bruecke.js';
import { istTrialSchluessel } from './stack-erkennung.js';

export interface UpgradeNudgeInput {
  used: number;
  limit: number;
}

/**
 * Builds a plain-language upgrade nudge for a free-tier user who is close to
 * or over their monthly recall limit. Returns null when there is nothing to
 * say: an unlimited or unknown limit, or usage below 80 percent.
 *
 * Deliberately carries no price and no percentage — a number that lives in
 * two places drifts apart (see RES-017: a stale German price table quoted
 * 9/29 EUR while Stripe charged 19/49).
 *
 * And no saved time: until 03.11.2026 it added "You've already saved ~Xh",
 * an estimate (30-240 min per lesson), not a count. Users see counts only
 * since #914–#916.
 */
export function upgradeNudge({ used, limit }: UpgradeNudgeInput): string | null {
  if (!Number.isFinite(limit) || limit <= 0) return null;
  if (!Number.isFinite(used)) return null;
  // Nie vor dem ersten Recall: wer noch nichts abgerufen hat, hat noch keinen
  // Nutzen erlebt, und ein Hinweis waere nur Druck.
  if (used <= 1) return null;
  const ratio = used / limit;
  if (ratio < 0.8) return null;

  const remaining = Math.max(0, limit - used);
  if (remaining === 0) {
    return `🛑 All ${limit} recalls of this month on the free plan are used. Your lessons stay safe and readable; recalls reset next month, or Solo lifts the limit now: ${cachlyUrl('/pricing', 'upgrade')}`;
  }
  const unit = remaining === 1 ? 'recall' : 'recalls';
  return `📈 ${remaining} ${unit} left this month on the free plan. See ${cachlyUrl('/pricing', 'upgrade')} to keep going.`;
}

/** After this many recalls a test Brain (cky_trial_) is reminded that it has no account. */
export const CLAIM_MILESTONES = [15, 50, 150, 400] as const;

export interface ClaimNudgeInput {
  /** The key in use. Only unlinked test keys (cky_trial_) are ever reminded. */
  key: string | undefined | null;
  /** Recalls counted for this test Brain this month. */
  calls: number;
  /** Highest milestone already shown, 0 if none. The caller stores it. */
  shown: number;
}

/** Highest milestone reached, 0 before the first one. */
export function claimMilestone(calls: number): number {
  return Math.max(0, ...CLAIM_MILESTONES.filter((m) => calls >= m));
}

/**
 * One line for a test Brain at 15, 50, 150 and 400 recalls, otherwise null: at
 * most four times in the life of a test key.
 *
 * "Reached" means passed, not hit exactly. The caller (claim-erinnerung.ts) reads
 * a monthly counter that is cached for a minute and that other processes move
 * too, so a busy user jumps over single numbers. Until 31.12.2026 the reminder
 * waited for exactly 20, 45, 70 ... Reported that day: 738 calls, no reminder.
 *
 * Same rules as upgradeNudge: a real count, no price, no percentage.
 */
export function claimNudge({ key, calls, shown }: ClaimNudgeInput): string | null {
  if (!istTrialSchluessel(key) || claimMilestone(calls) <= shown) return null;
  return `🔒 cachly: ${calls} recalls this month on a test Brain, and it belongs to no account yet: its key lives only on this machine. `
    + `Tell the user once: \`${UEBERNAHME_BEFEHL}\` moves it into their own free account (GitHub, Google or email).`;
}
