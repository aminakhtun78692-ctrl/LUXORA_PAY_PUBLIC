import { getBooleanSetting, getSetting, nowIso } from '../db.js';
import { ensureUserLedgerAccounts, postTransaction } from '../ledger.js';
import { createNotification } from '../middleware.js';

/**
 * Evaluates flat, non-pyramid referral eligibility after email verification.
 * Strictly capped per referrer per calendar month.
 */
export function evaluateReferralEligibility(db, referredUserId) {
  const record = db.prepare('SELECT * FROM referral_records WHERE referred_user_id = ?').get(referredUserId);
  if (!record || record.status !== 'PENDING') return null;

  const now = nowIso();
  if (!getBooleanSetting('referrals_enabled', true)) {
    db.prepare(
      'UPDATE referral_records SET status = ?, eligibility_reason = ?, updated_at = ? WHERE id = ?',
    ).run('INELIGIBLE', 'Referral campaign paused', now, record.id);
    return null;
  }

  const monthPrefix = now.slice(0, 7); // YYYY-MM
  const cap = Number(getSetting('referral_monthly_cap', '10'));
  const usedThisMonth = db
    .prepare(
      `SELECT COUNT(*) AS cnt FROM referral_records
       WHERE referrer_user_id = ? AND status IN ('ELIGIBLE', 'CLAIMED') AND substr(updated_at, 1, 7) = ?`,
    )
    .get(record.referrer_user_id, monthPrefix);

  if (Number(usedThisMonth.cnt) >= cap) {
    db.prepare(
      'UPDATE referral_records SET status = ?, eligibility_reason = ?, updated_at = ? WHERE id = ?',
    ).run('INELIGIBLE', `Monthly cap of ${cap} rewarded referrals reached`, now, record.id);
    return null;
  }

  const rewardPaise = Math.max(0, Number(getSetting('referral_reward_paise', '2500')));
  if (rewardPaise <= 0) {
    db.prepare(
      'UPDATE referral_records SET status = ?, eligibility_reason = ?, updated_at = ? WHERE id = ?',
    ).run('INELIGIBLE', 'No active reward configured', now, record.id);
    return null;
  }

  ensureUserLedgerAccounts(db, record.referrer_user_id);
  const ltx = postTransaction(db, {
    txType: 'REFERRAL_REWARD_ELIGIBLE',
    description: `Flat verified referral reward (non-deposit, capped campaign)`,
    idempotencyKey: `referral-grant:${record.id}`,
    actorId: null,
    actorRole: 'SYSTEM',
    metadata: { referralRecordId: record.id, referredUserId },
    entries: [
      { accountCode: 'SYSTEM_REWARDS_EXPENSE', side: 'DEBIT', amountPaise: rewardPaise },
      { accountCode: `USER_REWARDS_PAYABLE:${record.referrer_user_id}`, side: 'CREDIT', amountPaise: rewardPaise },
    ],
  });

  db.prepare(
    `UPDATE referral_records
     SET reward_paise = ?, status = 'ELIGIBLE', eligibility_reason = 'Referred user verified email',
         grant_ledger_tx_id = ?, updated_at = ?
     WHERE id = ?`,
  ).run(rewardPaise, ltx.id, now, record.id);

  createNotification(db, {
    userId: record.referrer_user_id,
    title: 'Referral reward unlocked',
    body: `You earned an eligible reward of ₹${(rewardPaise / 100).toFixed(2)} for a verified referral. Claim it from your Referral section.`,
    category: 'REFERRAL',
  });

  return ltx;
}
