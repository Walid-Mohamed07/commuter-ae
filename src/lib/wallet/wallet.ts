import { connectDB } from "@/lib/db/mongoose";
import { Wallet } from "@/models/Wallet";
import { WalletTransaction } from "@/models/WalletTransaction";
import { WithdrawalRequest } from "@/models/WithdrawalRequest";
import { createNotification } from "@/lib/notifications/createNotification";
import { getAdminSettings } from "@/lib/cancellationPolicy";
import {
  applyEarningWithDebt,
  buildEarningWalletUpdate,
  computeWithdrawable,
} from "@/lib/walletPenalty";
import { Log } from "@/models/Log";
import mongoose, { Types, type ClientSession } from "mongoose";

const MAX_WALLET_AMOUNT_EGP = 1_000_000_000;

function objectId(value: string, field: string): Types.ObjectId {
  if (typeof value !== "string" || !Types.ObjectId.isValid(value))
    throw new TypeError(`Invalid ${field}`);
  return new Types.ObjectId(value);
}

function amount(value: number): number {
  if (
    !Number.isSafeInteger(value) ||
    value <= 0 ||
    value > MAX_WALLET_AMOUNT_EGP
  )
    throw new RangeError("Wallet amount must be a positive whole EGP value.");
  return value;
}

function reservationAmount(value: number): number {
  const piasters = Math.round(value * 100);
  if (
    !Number.isFinite(value) ||
    !Number.isSafeInteger(piasters) ||
    piasters <= 0 ||
    piasters > MAX_WALLET_AMOUNT_EGP * 100 ||
    Math.abs(value * 100 - piasters) > 1e-7
  )
    throw new RangeError(
      "Wallet reservation must be a positive amount with at most two decimals.",
    );
  return piasters / 100;
}

function description(value: string): string {
  if (typeof value !== "string") throw new TypeError("Invalid description");
  const normalized = value.normalize("NFKC").trim();
  if (
    !normalized ||
    normalized.length > 300 ||
    /[\u0000-\u001F\u007F<>]/.test(normalized)
  )
    throw new TypeError("Invalid description");
  return normalized;
}

/** Ensure a wallet doc exists for the user and return it. */
export async function getOrCreateWallet(userId: string) {
  await connectDB();
  const uid = objectId(userId, "userId");
  return Wallet.findOneAndUpdate(
    { userId: uid },
    { $setOnInsert: { balanceEgp: 0 } },
    { returnDocument: "after", upsert: true, runValidators: true },
  );
}

/**
 * Credit funds to a wallet atomically and write a completed ledger entry.
 * Used when a top-up is confirmed paid.
 */
export async function creditWallet(
  userId: string,
  amountEgp: number,
  opts: {
    description: string;
    transactionId?: string;
    type?: "topup" | "refund" | "compensation";
    paymentId?: string;
    bookingId?: string;
    tripId?: string;
  } = {
    description: "Wallet top-up",
  },
): Promise<number> {
  await connectDB();
  const uid = objectId(userId, "userId");
  const safeAmount = amount(amountEgp);
  const safeDescription = description(opts.description);
  const paymentId = opts.paymentId
    ? objectId(opts.paymentId, "paymentId")
    : undefined;
  const bookingId = opts.bookingId
    ? objectId(opts.bookingId, "bookingId")
    : undefined;
  const tripId = opts.tripId ? objectId(opts.tripId, "tripId") : undefined;
  const transactionId = opts.transactionId
    ? objectId(opts.transactionId, "transactionId")
    : undefined;
  const session = await mongoose.startSession();
  let balance = 0;

  try {
    await session.withTransaction(async () => {
      if (transactionId) {
        const claimed = await WalletTransaction.findOneAndUpdate(
          {
            _id: transactionId,
            userId: uid,
            type: "topup",
            status: "pending",
            amountEgp: safeAmount,
          },
          { $set: { status: "completed" } },
          { returnDocument: "after", session, runValidators: true },
        );
        if (!claimed) {
          const existing = await WalletTransaction.findOne({
            _id: transactionId,
            userId: uid,
            type: "topup",
            status: "completed",
            amountEgp: safeAmount,
          })
            .select("balanceAfterEgp")
            .session(session);
          if (typeof existing?.balanceAfterEgp !== "number")
            throw new Error("Top-up ledger entry not available for settlement");
          balance = existing.balanceAfterEgp;
          return;
        }
      }

      const wallet = await Wallet.findOneAndUpdate(
        { userId: uid },
        {
          $inc: { balanceEgp: safeAmount, totalCreditedEgp: safeAmount },
          $set: { lastTransactionAt: new Date() },
        },
        { returnDocument: "after", upsert: true, session, runValidators: true },
      );

      if (transactionId) {
        const ledger = await WalletTransaction.findOneAndUpdate(
          {
            _id: transactionId,
            userId: uid,
            type: "topup",
            status: "completed",
            balanceAfterEgp: { $exists: false },
          },
          { $set: { balanceAfterEgp: wallet.balanceEgp } },
          { returnDocument: "after", session, runValidators: true },
        );
        if (!ledger) throw new Error("Top-up ledger entry not found");
      } else {
        await WalletTransaction.create(
          [
            {
              userId: uid,
              type: opts.type ?? "topup",
              amountEgp: safeAmount,
              status: "completed",
              description: safeDescription,
              balanceAfterEgp: wallet.balanceEgp,
              paymentId,
              bookingId,
              tripId,
            },
          ],
          { session },
        );
      }
      balance = wallet.balanceEgp;
    });
    return balance;
  } finally {
    await session.endSession();
  }
}

/**
 * Debit funds from a wallet atomically. The conditional filter
 * (`balanceEgp >= amount`) makes the deduction race-safe without a transaction:
 * if two requests race, only one matches and decrements. Returns the new
 * balance, or null when the balance is insufficient (no change made).
 */
export async function debitWallet(
  userId: string,
  amountEgp: number,
  opts: { description: string; bookingId?: string },
): Promise<number | null> {
  await connectDB();
  const uid = objectId(userId, "userId");
  const safeAmount = amount(amountEgp);
  const safeDescription = description(opts.description);
  const bookingId = opts.bookingId
    ? objectId(opts.bookingId, "bookingId")
    : undefined;
  const session = await mongoose.startSession();
  let balance: number | null = null;

  try {
    await session.withTransaction(async () => {
      const wallet = await Wallet.findOneAndUpdate(
        { userId: uid, status: "active", balanceEgp: { $gte: safeAmount } },
        {
          $inc: { balanceEgp: -safeAmount, totalDebitedEgp: safeAmount },
          $set: { lastTransactionAt: new Date() },
        },
        { returnDocument: "after", session, runValidators: true },
      );
      if (!wallet) return;
      await WalletTransaction.create(
        [
          {
            userId: uid,
            type: "payment",
            amountEgp: safeAmount,
            status: "completed",
            description: safeDescription,
            balanceAfterEgp: wallet.balanceEgp,
            bookingId,
          },
        ],
        { session },
      );
      balance = wallet.balanceEgp;
    });
    return balance;
  } finally {
    await session.endSession();
  }
}

/**
 * Credit a driver after a completed trip. Idempotent when `tripId` is supplied.
 */
export async function creditDriverEarning(
  userId: string,
  amountEgp: number,
  opts: { description: string; tripId: string },
): Promise<number | null> {
  await connectDB();
  const uid = new Types.ObjectId(userId);
  const tripOid = new Types.ObjectId(opts.tripId);
  const session = await mongoose.startSession();
  let balance: number | null = null;

  try {
    await session.withTransaction(async () => {
      const [ledger] = await WalletTransaction.create(
        [
          {
            userId: uid,
            type: "earning",
            amountEgp,
            status: "pending",
            description: opts.description,
            tripId: tripOid,
          },
        ],
        { session },
      );

      const appliedAt = new Date();
      const walletBefore = await Wallet.findOneAndUpdate(
        { userId: uid },
        buildEarningWalletUpdate(uid, amountEgp, appliedAt),
        { returnDocument: "before", upsert: true, session },
      );
      const application = applyEarningWithDebt({
        balanceEgp: walletBefore?.balanceEgp ?? 0,
        owedEgp: walletBefore?.owedEgp ?? 0,
        earningEgp: amountEgp,
      });

      const settled = await WalletTransaction.findOneAndUpdate(
        { _id: ledger._id, status: "pending" },
        {
          $set: {
            status: "completed",
            balanceAfterEgp: application.newBalanceEgp,
          },
        },
        { returnDocument: "after", session },
      );
      if (!settled) throw new Error("Earning ledger claim failed");

      if (application.repaidEgp > 0) {
        await WalletTransaction.create(
          [
            {
              userId: uid,
              type: "debt_repayment",
              amountEgp: application.repaidEgp,
              status: "completed",
              description: "Driver earnings applied to outstanding debt",
              balanceAfterEgp: application.newBalanceEgp,
              tripId: tripOid,
            },
          ],
          { session },
        );
        await Log.create(
          [
            {
              tripId: tripOid,
              userId: uid,
              driverId: uid,
              status: "completed",
              action: "driver_earning_debt_repaid",
              description: "Driver earnings applied to outstanding debt.",
              actorType: "system",
              metadata: {
                earningEgp: amountEgp,
                repaidEgp: application.repaidEgp,
                creditedEgp: amountEgp - application.repaidEgp,
              },
            },
          ],
          { session },
        );
      }
      balance = application.newBalanceEgp;
    });
    return balance;
  } catch (error) {
    if (
      typeof error === "object" &&
      error !== null &&
      "code" in error &&
      error.code === 11000
    ) {
      const existing = await WalletTransaction.findOne({
        userId: uid,
        type: "earning",
        tripId: tripOid,
        status: "completed",
      }).select("balanceAfterEgp");
      return existing?.balanceAfterEgp ?? null;
    }
    throw error;
  } finally {
    await session.endSession();
  }
}

/**
 * Reserve wallet funds for an in-flight mixed payment. Atomic: succeeds only
 * when `balanceEgp - reservedBalanceEgp >= amount`. Writes a
 * `payment_reserved` ledger row (status: pending) so the reservation is
 * auditable. Returns the ledger row id + available balance after reserve.
 */
export async function reserveWallet(
  userId: string,
  amountEgp: number,
  opts: { description: string; paymentId: string; bookingId?: string },
): Promise<{ transactionId: string; availableEgp: number } | null> {
  await connectDB();
  const uid = objectId(userId, "userId");
  const safeAmount = reservationAmount(amountEgp);
  const safeDescription = description(opts.description);
  const paymentId = objectId(opts.paymentId, "paymentId");
  const bookingId = opts.bookingId
    ? objectId(opts.bookingId, "bookingId")
    : undefined;
  const session = await mongoose.startSession();
  let result: { transactionId: string; availableEgp: number } | null = null;

  try {
    await session.withTransaction(async () => {
      const wallet = await Wallet.findOneAndUpdate(
        {
          userId: uid,
          status: "active",
          $expr: {
            $gte: [
              {
                $subtract: [
                  { $ifNull: ["$balanceEgp", 0] },
                  { $ifNull: ["$reservedBalanceEgp", 0] },
                ],
              },
              safeAmount,
            ],
          },
        },
        {
          $inc: { reservedBalanceEgp: safeAmount },
          $set: { lastTransactionAt: new Date() },
        },
        { returnDocument: "after", session, runValidators: true },
      );
      if (!wallet) return;

      const [tx] = await WalletTransaction.create(
        [
          {
            userId: uid,
            type: "payment_reserved",
            amountEgp: safeAmount,
            status: "pending",
            description: safeDescription,
            balanceAfterEgp: wallet.balanceEgp,
            paymentId,
            bookingId,
          },
        ],
        { session },
      );
      result = {
        transactionId: String(tx._id),
        availableEgp: wallet.balanceEgp - wallet.reservedBalanceEgp,
      };
    });
    return result;
  } finally {
    await session.endSession();
  }
}

/**
 * Capture (finalize) a wallet reservation. Debits balanceEgp AND decrements
 * reservedBalanceEgp in one atomic op, then writes a `payment_captured` row.
 * Idempotent when guarded by the reservation ledger row (updated to
 * `completed`). Returns the new balance.
 */
export async function captureReservation(
  reservationTxId: string,
  opts: {
    description: string;
    paymentId: string;
    bookingId?: string;
    session?: ClientSession;
  },
): Promise<number | null> {
  await connectDB();
  const reservationId = objectId(reservationTxId, "reservationTxId");
  const safeDescription = description(opts.description);
  const paymentId = objectId(opts.paymentId, "paymentId");
  const bookingId = opts.bookingId
    ? objectId(opts.bookingId, "bookingId")
    : undefined;
  const session = opts.session ?? (await mongoose.startSession());
  const ownsSession = !opts.session;
  let balance: number | null = null;

  try {
    const capture = async () => {
      const reservation = await WalletTransaction.findOneAndUpdate(
        { _id: reservationId, type: "payment_reserved", status: "pending" },
        { $set: { status: "completed" } },
        { returnDocument: "after", session, runValidators: true },
      );
      if (!reservation) {
        const existingCapture = await WalletTransaction.findOne({
          type: "payment_captured",
          paymentId,
          bookingId,
        })
          .session(session)
          .select("balanceAfterEgp");
        if (existingCapture) {
          balance = existingCapture.balanceAfterEgp ?? 0;
          return;
        }
        return;
      }

      const wallet = await Wallet.findOneAndUpdate(
        {
          userId: reservation.userId,
          balanceEgp: { $gte: reservation.amountEgp },
          reservedBalanceEgp: { $gte: reservation.amountEgp },
        },
        {
          $inc: {
            balanceEgp: -reservation.amountEgp,
            reservedBalanceEgp: -reservation.amountEgp,
            totalDebitedEgp: reservation.amountEgp,
          },
          $set: { lastTransactionAt: new Date() },
        },
        { returnDocument: "after", session, runValidators: true },
      );
      if (!wallet) throw new Error("Wallet reservation invariant failed");

      await WalletTransaction.create(
        [
          {
            userId: reservation.userId,
            type: "payment_captured",
            amountEgp: reservation.amountEgp,
            status: "completed",
            description: safeDescription,
            balanceAfterEgp: wallet.balanceEgp,
            paymentId,
            bookingId,
          },
        ],
        { session },
      );
      balance = wallet.balanceEgp;
    };

    if (ownsSession) await session.withTransaction(capture);
    else await capture();
    return balance;
  } finally {
    if (ownsSession) await session.endSession();
  }
}

/**
 * Release a wallet reservation (Kashier failed/cancelled/expired). Decrements
 * reservedBalanceEgp; balanceEgp is unaffected. Writes `payment_released`.
 */
export async function releaseReservation(
  reservationTxId: string,
  opts: {
    description: string;
    paymentId: string;
    bookingId?: string;
    session?: ClientSession;
  },
): Promise<boolean> {
  await connectDB();
  const reservationId = objectId(reservationTxId, "reservationTxId");
  const safeDescription = description(opts.description);
  const paymentId = objectId(opts.paymentId, "paymentId");
  const bookingId = opts.bookingId
    ? objectId(opts.bookingId, "bookingId")
    : undefined;
  const session = opts.session ?? (await mongoose.startSession());
  const ownsSession = !opts.session;
  let released = false;

  try {
    const release = async () => {
      const reservation = await WalletTransaction.findOneAndUpdate(
        { _id: reservationId, type: "payment_reserved", status: "pending" },
        { $set: { status: "failed" } },
        { returnDocument: "after", session, runValidators: true },
      );
      if (!reservation) return;

      const wallet = await Wallet.findOneAndUpdate(
        {
          userId: reservation.userId,
          reservedBalanceEgp: { $gte: reservation.amountEgp },
        },
        {
          $inc: { reservedBalanceEgp: -reservation.amountEgp },
          $set: { lastTransactionAt: new Date() },
        },
        { returnDocument: "after", session, runValidators: true },
      );
      if (!wallet) throw new Error("Wallet reservation invariant failed");

      await WalletTransaction.create(
        [
          {
            userId: reservation.userId,
            type: "payment_released",
            amountEgp: reservation.amountEgp,
            status: "completed",
            description: safeDescription,
            balanceAfterEgp: wallet.balanceEgp,
            paymentId,
            bookingId,
          },
        ],
        { session },
      );
      released = true;
    };

    if (ownsSession) await session.withTransaction(release);
    else await release();
    return released;
  } finally {
    if (ownsSession) await session.endSession();
  }
}

export interface WalletReconciliation {
  repaired: boolean;
  hadDrift: boolean;
  before: {
    balanceEgp: number;
    reservedBalanceEgp: number;
    totalCreditedEgp: number;
    totalDebitedEgp: number;
  };
  expected: {
    balanceEgp: number;
    reservedBalanceEgp: number;
    totalCreditedEgp: number;
    totalDebitedEgp: number;
  };
}

/** Rebuild wallet summary fields from the immutable financial ledger. */
export async function reconcileWalletFromLedger(
  userId: string,
  repair = false,
): Promise<WalletReconciliation> {
  await connectDB();
  const uid = objectId(userId, "userId");
  const session = await mongoose.startSession();
  let result: WalletReconciliation | null = null;

  try {
    await session.withTransaction(async () => {
      const [totals] = await WalletTransaction.aggregate<{
        totalCreditedEgp: number;
        totalDebitedEgp: number;
        reservedBalanceEgp: number;
      }>([
        { $match: { userId: uid } },
        {
          $group: {
            _id: null,
            totalCreditedEgp: {
              $sum: {
                $cond: [
                  {
                    $and: [
                      { $eq: ["$status", "completed"] },
                      {
                        $in: [
                          "$type",
                          [
                            "topup",
                            "refund",
                            "earning",
                            "referral_bonus",
                            "compensation",
                          ],
                        ],
                      },
                    ],
                  },
                  "$amountEgp",
                  0,
                ],
              },
            },
            totalDebitedEgp: {
              $sum: {
                $cond: [
                  {
                    $or: [
                      {
                        $and: [
                          { $eq: ["$status", "completed"] },
                          {
                            $in: [
                              "$type",
                              [
                                "payment",
                                "payment_captured",
                                "cancellation_penalty",
                                "debt_repayment",
                              ],
                            ],
                          },
                        ],
                      },
                      {
                        $and: [
                          { $eq: ["$type", "withdrawal"] },
                          { $in: ["$status", ["pending", "completed"]] },
                        ],
                      },
                    ],
                  },
                  "$amountEgp",
                  0,
                ],
              },
            },
            reservedBalanceEgp: {
              $sum: {
                $cond: [
                  {
                    $and: [
                      { $eq: ["$type", "payment_reserved"] },
                      { $eq: ["$status", "pending"] },
                    ],
                  },
                  "$amountEgp",
                  0,
                ],
              },
            },
          },
        },
      ]).session(session);

      const expected = {
        totalCreditedEgp: totals?.totalCreditedEgp ?? 0,
        totalDebitedEgp: totals?.totalDebitedEgp ?? 0,
        reservedBalanceEgp: totals?.reservedBalanceEgp ?? 0,
        balanceEgp:
          (totals?.totalCreditedEgp ?? 0) - (totals?.totalDebitedEgp ?? 0),
      };
      if (expected.balanceEgp < 0)
        throw new Error(
          "Wallet ledger invariants are invalid; manual review required.",
        );

      const wallet = await Wallet.findOne({ userId: uid }).session(session);
      const before = {
        balanceEgp: wallet?.balanceEgp ?? 0,
        reservedBalanceEgp: wallet?.reservedBalanceEgp ?? 0,
        totalCreditedEgp: wallet?.totalCreditedEgp ?? 0,
        totalDebitedEgp: wallet?.totalDebitedEgp ?? 0,
      };
      const hadDrift = Object.keys(expected).some(
        (key) =>
          before[key as keyof typeof before] !==
          expected[key as keyof typeof expected],
      );

      if (repair && hadDrift) {
        await Wallet.findOneAndUpdate(
          { userId: uid },
          { $set: { ...expected, lastTransactionAt: new Date() } },
          { upsert: true, session, runValidators: true },
        );
        console.warn("Wallet summary drift repaired from ledger", {
          userId,
          before,
          expected,
        });
      }

      result = { repaired: repair && hadDrift, hadDrift, before, expected };
    });
    if (!result) throw new Error("Wallet reconciliation did not complete");
    return result;
  } finally {
    await session.endSession();
  }
}

/**
 * Driver submits a withdrawal request. Holds requested amount against pendingWithdrawalAmount.
 */
export async function createWithdrawalRequest(
  userId: string,
  amountEgp: number,
  payoutMethod: "mobile_wallet" | "bank",
  payoutDestination: string,
) {
  await connectDB();
  const uid = new Types.ObjectId(userId);
  const settings = await getAdminSettings();

  const wallet = await getOrCreateWallet(userId);
  const reserve = wallet.reserveAmount ?? settings.walletReserveAmount ?? 200;
  const limit =
    wallet.withdrawalLimit ?? settings.defaultWithdrawalLimit ?? null;
  const pending = wallet.pendingWithdrawalAmount ?? 0;
  const owed = wallet.owedEgp ?? 0;
  const withdrawable = Math.max(
    0,
    computeWithdrawable({
      balanceEgp: wallet.balanceEgp,
      owedEgp: owed,
      reserveEgp: reserve,
    }) - pending,
  );

  if (amountEgp <= 0) {
    throw new Error("Enter a valid amount.");
  }
  if (amountEgp > withdrawable) {
    throw new Error(
      `Amount exceeds your withdrawable balance. (Withdrawable: ${withdrawable} EGP)`,
    );
  }
  if (limit != null && amountEgp > limit) {
    throw new Error(`Amount exceeds your withdrawal limit of ${limit} EGP.`);
  }

  const updatedWallet = await Wallet.findOneAndUpdate(
    {
      userId: uid,
      status: "active",
      owedEgp: { $in: [0, null] },
      $expr: {
        $gte: [
          {
            $subtract: [
              { $ifNull: ["$balanceEgp", 0] },
              {
                $add: [reserve, { $ifNull: ["$pendingWithdrawalAmount", 0] }],
              },
            ],
          },
          amountEgp,
        ],
      },
    },
    {
      $inc: { pendingWithdrawalAmount: amountEgp },
      $set: { lastTransactionAt: new Date() },
    },
    { returnDocument: "after" },
  );

  if (!updatedWallet) {
    throw new Error("Insufficient withdrawable balance.");
  }

  const request = await WithdrawalRequest.create({
    driverId: uid,
    amountEgp,
    status: "pending",
    payoutMethod,
    payoutDestination,
    requestedAt: new Date(),
  });

  return { request, wallet: updatedWallet };
}

/**
 * Admin approves a withdrawal request. Debits balanceEgp & releases hold, logs transaction, sends notification.
 */
export async function approveWithdrawalRequest(
  requestId: string,
  adminUserId: string,
) {
  await connectDB();
  const reqOid = new Types.ObjectId(requestId);
  const adminOid = new Types.ObjectId(adminUserId);

  const request = await WithdrawalRequest.findById(reqOid);
  if (!request) {
    throw new Error("Withdrawal request not found.");
  }
  if (request.status !== "pending") {
    throw new Error("This request was already resolved.");
  }

  const wallet = await Wallet.findOne({ userId: request.driverId });
  if (!wallet) {
    throw new Error("Driver wallet not found.");
  }

  if (wallet.balanceEgp < request.amountEgp) {
    throw new Error(
      "Driver balance is no longer sufficient to approve this request.",
    );
  }
  if ((wallet.owedEgp ?? 0) > 0) {
    throw new Error("Driver has outstanding wallet debt.");
  }

  const updatedWallet = await Wallet.findOneAndUpdate(
    {
      userId: request.driverId,
      balanceEgp: { $gte: request.amountEgp },
      owedEgp: { $in: [0, null] },
    },
    {
      $inc: {
        balanceEgp: -request.amountEgp,
        pendingWithdrawalAmount: -request.amountEgp,
        totalDebitedEgp: request.amountEgp,
      },
      $set: { lastTransactionAt: new Date() },
    },
    { returnDocument: "after" },
  );

  if (!updatedWallet) {
    throw new Error("Failed to debit wallet due to insufficient balance.");
  }

  await WalletTransaction.create({
    userId: request.driverId,
    type: "withdrawal",
    amountEgp: request.amountEgp,
    status: "completed",
    description: `Withdrawal to ${request.payoutDestination}`,
    balanceAfterEgp: updatedWallet.balanceEgp,
    payoutMethod: request.payoutMethod,
    payoutDestination: request.payoutDestination,
  });

  request.status = "approved";
  request.resolvedAt = new Date();
  request.resolvedBy = adminOid;
  await request.save();

  await createNotification({
    userId: request.driverId,
    type: "withdrawal_approved",
    title: "Withdrawal Approved",
    body: `Your withdrawal request of ${request.amountEgp} EGP to ${request.payoutDestination} has been approved.`,
    data: { requestId: String(request._id), amountEgp: request.amountEgp },
  });

  return { request, wallet: updatedWallet };
}

/**
 * Admin rejects a withdrawal request with optional reason. Releases held amount.
 */
export async function rejectWithdrawalRequest(
  requestId: string,
  adminUserId: string,
  reason?: string,
) {
  await connectDB();
  const reqOid = new Types.ObjectId(requestId);
  const adminOid = new Types.ObjectId(adminUserId);

  const session = await mongoose.startSession();
  let result;
  try {
    result = await session.withTransaction(async () => {
      const request = await WithdrawalRequest.findOneAndUpdate(
        { _id: reqOid, status: "pending" },
        {
          $set: {
            status: "rejected",
            resolvedAt: new Date(),
            resolvedBy: adminOid,
            rejectionReason: reason || null,
          },
        },
        { returnDocument: "after", session, runValidators: true },
      );
      if (!request) {
        const exists = await WithdrawalRequest.exists({ _id: reqOid }).session(
          session,
        );
        throw new Error(
          exists ? "This request was already resolved." : "Withdrawal request not found.",
        );
      }

      const wallet = await Wallet.findOneAndUpdate(
        {
          userId: request.driverId,
          pendingWithdrawalAmount: { $gte: request.amountEgp },
        },
        {
          $inc: { pendingWithdrawalAmount: -request.amountEgp },
          $set: { lastTransactionAt: new Date() },
        },
        { returnDocument: "after", session, runValidators: true },
      );
      if (!wallet) throw new Error("Held withdrawal balance was not found.");
      return { request, wallet };
    });
  } finally {
    await session.endSession();
  }

  if (!result) throw new Error("Withdrawal rejection did not complete.");
  const { request, wallet } = result;

  await createNotification({
    userId: request.driverId,
    type: "withdrawal_rejected",
    title: "Withdrawal Rejected",
    body: `Your withdrawal request of ${request.amountEgp} EGP was rejected.${reason ? ` Reason: ${reason}` : ""}`,
    data: {
      requestId: String(request._id),
      amountEgp: request.amountEgp,
      reason,
    },
  });

  return { request, wallet };
}

/**
 * Driver cancels their own pending withdrawal request. Releases held amount.
 */
export async function cancelWithdrawalRequest(
  requestId: string,
  driverUserId: string,
) {
  await connectDB();
  const reqOid = new Types.ObjectId(requestId);
  const driverOid = new Types.ObjectId(driverUserId);

  const session = await mongoose.startSession();
  let result;
  try {
    result = await session.withTransaction(async () => {
      const request = await WithdrawalRequest.findOneAndUpdate(
        { _id: reqOid, driverId: driverOid, status: "pending" },
        { $set: { status: "cancelled", resolvedAt: new Date() } },
        { returnDocument: "after", session, runValidators: true },
      );
      if (!request) {
        const exists = await WithdrawalRequest.exists({
          _id: reqOid,
          driverId: driverOid,
        }).session(session);
        throw new Error(
          exists
            ? "This request can no longer be cancelled."
            : "Withdrawal request not found.",
        );
      }

      const wallet = await Wallet.findOneAndUpdate(
        {
          userId: driverOid,
          pendingWithdrawalAmount: { $gte: request.amountEgp },
        },
        {
          $inc: { pendingWithdrawalAmount: -request.amountEgp },
          $set: { lastTransactionAt: new Date() },
        },
        { returnDocument: "after", session, runValidators: true },
      );
      if (!wallet) throw new Error("Held withdrawal balance was not found.");
      return { request, wallet };
    });
  } finally {
    await session.endSession();
  }

  if (!result) throw new Error("Withdrawal cancellation did not complete.");
  return result;
}
