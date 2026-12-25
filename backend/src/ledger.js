import { generateCode, generateUuid } from './crypto.js';
import { getDb, nowIso } from './db.js';

export function ensureUserLedgerAccounts(db, userId) {
  const now = nowIso();
  const defs = [
    [`USER_AVAILABLE:${userId}`, 'USER_AVAILABLE', 'CREDIT'],
    [`USER_PENDING_WITHDRAWAL:${userId}`, 'USER_PENDING_WITHDRAWAL', 'CREDIT'],
    [`USER_REWARDS_PAYABLE:${userId}`, 'USER_REWARDS_PAYABLE', 'CREDIT'],
  ];
  const stmt = db.prepare(
    `INSERT OR IGNORE INTO ledger_accounts (id, account_code, owner_user_id, account_type, normal_side, currency, created_at)
     VALUES (?, ?, ?, ?, ?, 'INR', ?)`,
  );
  for (const [code, type, normalSide] of defs) {
    stmt.run(generateUuid(), code, userId, type, normalSide, now);
  }
}

export function getAccountByCode(db, accountCode) {
  const row = db.prepare('SELECT * FROM ledger_accounts WHERE account_code = ?').get(accountCode);
  if (!row) throw new Error(`Ledger account not found: ${accountCode}`);
  return row;
}

export function getAccountBalancePaise(db, accountCode) {
  const acct = getAccountByCode(db, accountCode);
  const agg = db
    .prepare(
      `SELECT
         COALESCE(SUM(CASE WHEN entry_side = 'DEBIT' THEN amount_paise ELSE 0 END), 0) AS debits,
         COALESCE(SUM(CASE WHEN entry_side = 'CREDIT' THEN amount_paise ELSE 0 END), 0) AS credits
       FROM ledger_entries WHERE account_id = ?`,
    )
    .get(acct.id);
  const debits = Number(agg.debits || 0);
  const credits = Number(agg.credits || 0);
  return acct.normal_side === 'CREDIT' ? credits - debits : debits - credits;
}

/**
 * Post an immutable, balanced double-entry transaction.
 * Must be called inside runInTransaction().
 */
export function postTransaction(db, { txType, description, idempotencyKey, actorId, actorRole, metadata = {}, entries }) {
  if (!idempotencyKey) throw new Error('idempotencyKey is required');
  if (!Array.isArray(entries) || entries.length < 2) {
    throw new Error('Double-entry transaction requires at least two entries');
  }

  const existing = db.prepare('SELECT * FROM ledger_transactions WHERE idempotency_key = ?').get(idempotencyKey);
  if (existing) return existing;

  let debitTotal = 0;
  let creditTotal = 0;
  const resolvedEntries = entries.map((e) => {
    const amt = Math.trunc(Number(e.amountPaise));
    if (!Number.isSafeInteger(amt) || amt <= 0) {
      throw new Error(`Invalid ledger entry amount: ${e.amountPaise}`);
    }
    if (e.side !== 'DEBIT' && e.side !== 'CREDIT') {
      throw new Error(`Invalid ledger entry side: ${e.side}`);
    }
    const account = getAccountByCode(db, e.accountCode);
    if (e.side === 'DEBIT') debitTotal += amt;
    else creditTotal += amt;
    return { accountId: account.id, side: e.side, amountPaise: amt };
  });

  if (debitTotal !== creditTotal || debitTotal <= 0) {
    throw new Error(`Unbalanced ledger transaction: debits=${debitTotal} credits=${creditTotal}`);
  }

  const txId = generateUuid();
  const refCode = generateCode('LTX', 10);
  const now = nowIso();

  db.prepare(
    `INSERT INTO ledger_transactions
       (id, reference_code, tx_type, description, idempotency_key, actor_id, actor_role, metadata_json, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
  ).run(txId, refCode, txType, description, idempotencyKey, actorId || null, actorRole, JSON.stringify(metadata), now);

  const entryStmt = db.prepare(
    `INSERT INTO ledger_entries (id, transaction_id, account_id, entry_side, amount_paise, created_at)
     VALUES (?, ?, ?, ?, ?, ?)`,
  );
  for (const e of resolvedEntries) {
    entryStmt.run(generateUuid(), txId, e.accountId, e.side, e.amountPaise, now);
  }

  return db.prepare('SELECT * FROM ledger_transactions WHERE id = ?').get(txId);
}

export function getUserWalletSummary(userId) {
  const db = getDb();
  ensureUserLedgerAccounts(db, userId);

  const availablePaise = getAccountBalancePaise(db, `USER_AVAILABLE:${userId}`);
  const pendingWithdrawalHoldPaise = getAccountBalancePaise(db, `USER_PENDING_WITHDRAWAL:${userId}`);
  const eligibleRewardsPaise = getAccountBalancePaise(db, `USER_REWARDS_PAYABLE:${userId}`);

  const depAgg = db
    .prepare(
      `SELECT
         COALESCE(SUM(CASE WHEN status IN ('PENDING','AWAITING_REVIEW') THEN amount_paise ELSE 0 END), 0) AS pending_dep,
         COALESCE(SUM(CASE WHEN status = 'APPROVED' THEN amount_paise ELSE 0 END), 0) AS approved_dep
       FROM deposit_requests WHERE user_id = ?`,
    )
    .get(userId);

  const wdAgg = db
    .prepare(
      `SELECT
         COALESCE(SUM(CASE WHEN status IN ('PENDING','PROCESSING') THEN gross_amount_paise ELSE 0 END), 0) AS pending_wd,
         COALESCE(SUM(CASE WHEN status = 'COMPLETED' THEN gross_amount_paise ELSE 0 END), 0) AS completed_wd
       FROM withdrawal_requests WHERE user_id = ?`,
    )
    .get(userId);

  return {
    currency: 'INR',
    availablePaise,
    pendingDepositPaise: Number(depAgg.pending_dep || 0),
    pendingWithdrawalPaise: Number(wdAgg.pending_wd || 0),
    pendingWithdrawalHoldPaise,
    totalApprovedDepositsPaise: Number(depAgg.approved_dep || 0),
    totalCompletedWithdrawalsPaise: Number(wdAgg.completed_wd || 0),
    eligibleRewardsPaise,
    totalBalancePaise: availablePaise + pendingWithdrawalHoldPaise + eligibleRewardsPaise,
  };
}

export function getUserLedgerHistory(userId, limit = 50) {
  const db = getDb();
  ensureUserLedgerAccounts(db, userId);
  return db
    .prepare(
      `SELECT
         lt.id AS transactionId,
         lt.reference_code AS referenceCode,
         lt.tx_type AS txType,
         lt.description,
         lt.created_at AS createdAt,
         la.account_type AS accountType,
         le.entry_side AS entrySide,
         le.amount_paise AS amountPaise
       FROM ledger_entries le
       JOIN ledger_accounts la ON la.id = le.account_id
       JOIN ledger_transactions lt ON lt.id = le.transaction_id
       WHERE la.owner_user_id = ?
       ORDER BY lt.created_at DESC, le.id DESC
       LIMIT ?`,
    )
    .all(userId, Math.min(200, Math.max(1, Number(limit) || 50)));
}

export function verifyLedgerIntegrity() {
  const db = getDb();
  const sum = db
    .prepare(
      `SELECT
         COALESCE(SUM(CASE WHEN entry_side = 'DEBIT' THEN amount_paise ELSE 0 END), 0) AS total_debits,
         COALESCE(SUM(CASE WHEN entry_side = 'CREDIT' THEN amount_paise ELSE 0 END), 0) AS total_credits,
         COUNT(*) AS entry_count
       FROM ledger_entries`,
    )
    .get();
  const unbalanced = db
    .prepare(
      `SELECT transaction_id,
              SUM(CASE WHEN entry_side = 'DEBIT' THEN amount_paise ELSE 0 END) AS d,
              SUM(CASE WHEN entry_side = 'CREDIT' THEN amount_paise ELSE 0 END) AS c
       FROM ledger_entries
       GROUP BY transaction_id
       HAVING d != c`,
    )
    .all();
  return {
    balanced: Number(sum.total_debits) === Number(sum.total_credits) && unbalanced.length === 0,
    totalDebitsPaise: Number(sum.total_debits),
    totalCreditsPaise: Number(sum.total_credits),
    entryCount: Number(sum.entry_count),
    unbalancedTransactions: unbalanced,
  };
}
