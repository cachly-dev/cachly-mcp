import { cachlyUrl } from './cachly-url.js';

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
