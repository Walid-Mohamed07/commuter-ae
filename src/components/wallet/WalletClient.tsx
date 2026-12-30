"use client";

import { useCallback, useEffect, useState } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import {
  Wallet as WalletIcon,
  Plus,
  ArrowDownLeft,
  ArrowUpRight,
  RotateCcw,
  Loader2,
  Banknote,
  Landmark,
  Smartphone,
  ArrowRightLeft,
} from "lucide-react";
import { useClientLocale } from "@/lib/locale.client";
import { toArabicDigits } from "@/lib/i18n";

interface Tx {
  id: string;
  type:
    | "topup"
    | "payment"
    | "refund"
    | "compensation"
    | "earning"
    | "referral_bonus"
    | "withdrawal"
    | "debt_repayment";
  amountEgp: number;
  status: "pending" | "completed" | "failed";
  description: string;
  balanceAfterEgp: number | null;
  createdAt: string;
}

interface WalletData {
  balanceEgp: number;
  owedEgp?: number;
  reserveAmount?: number;
  pendingWithdrawalAmount?: number;
  withdrawalLimit?: number | null;
  withdrawableEgp?: number;
  status: string;
  role?: string;
  transactions: Tx[];
}

interface WithdrawalRequestItem {
  id: string;
  amountEgp: number;
  fee?: number;
  netAmount?: number;
  isExpress?: boolean;
  status: "pending" | "processing" | "completed" | "rejected" | "cancelled";
  rejectionReason?: string | null;
  requestedAt: string;
  resolvedAt?: string | null;
}

interface PayoutMethod {
  payoutMethod: "mobile_wallet" | "instapay" | "bank" | null;
  payoutMobile: string;
  payoutBankName: string;
  payoutAccountNumber: string;
  payoutAccountHolder: string;
}

interface DriverPaymentMethod {
  type: "instapay" | "wallet" | "bank";
  details?: {
    phone?: string;
    provider?: string;
    accountNumber?: string;
    bankName?: string;
    accountHolderName?: string;
    iban?: string;
  };
}

function toPayoutMethod(method: DriverPaymentMethod | null | undefined): PayoutMethod {
  if (!method) {
    return {
      payoutMethod: null,
      payoutMobile: "",
      payoutBankName: "",
      payoutAccountNumber: "",
      payoutAccountHolder: "",
    };
  }

  return {
    payoutMethod: method.type === "wallet" ? "mobile_wallet" : method.type,
    payoutMobile: method.details?.phone ?? "",
    payoutBankName: method.details?.bankName ?? "",
    payoutAccountNumber: method.details?.accountNumber ?? "",
    payoutAccountHolder: method.details?.accountHolderName ?? "",
  };
}

const PRESETS = [50, 100, 200, 500];
const WITHDRAW_PRESETS = [100, 200, 500, 1000];

export default function WalletClient({ role: initialRole }: { role?: string }) {
  const router = useRouter();
  const params = useSearchParams();
  const topupId = params.get("topupId");

  const [data, setData] = useState<WalletData | null>(null);
  const [amount, setAmount] = useState<number>(100);
  const [withdrawAmount, setWithdrawAmount] = useState<number>(200);
  const [busy, setBusy] = useState(false);
  const [resumingTopupId, setResumingTopupId] = useState<string | null>(null);
  const [withdrawBusy, setWithdrawBusy] = useState(false);
  const [payoutBusy, setPayoutBusy] = useState(false);
  const [error, setError] = useState("");
  const [withdrawError, setWithdrawError] = useState("");
  const [payoutError, setPayoutError] = useState("");
  const [notice, setNotice] = useState("");
  const [payout, setPayout] = useState<PayoutMethod>({
    payoutMethod: null,
    payoutMobile: "",
    payoutBankName: "",
    payoutAccountNumber: "",
    payoutAccountHolder: "",
  });
  const [payoutDraft, setPayoutDraft] = useState<PayoutMethod>({
    payoutMethod: "mobile_wallet",
    payoutMobile: "",
    payoutBankName: "",
    payoutAccountNumber: "",
    payoutAccountHolder: "",
  });
  const [withdrawalRequests, setWithdrawalRequests] = useState<
    WithdrawalRequestItem[]
  >([]);
  const [cancellingId, setCancellingId] = useState<string | null>(null);

  const role = data?.role ?? initialRole ?? "passenger";
  const isDriver = role === "driver";
  const { locale, dir, t } = useClientLocale();

  const formatAmountLabel = (key: string, value: number) =>
    t(key).replace(
      "{amount}",
      locale === "ar" ? toArabicDigits(value.toString()) : value.toString(),
    );

  const formatLabel = (key: string, values: Record<string, string | number>) =>
    t(key).replace(/\{(\w+)\}/g, (_, placeholder) => {
      const raw = String(values[placeholder] ?? "");
      return locale === "ar" ? toArabicDigits(raw) : raw;
    });

  const formatNumber = (value: number | undefined) => {
    if (value === undefined || value === null || !isFinite(value)) return "0";
    const out = value.toLocaleString(locale === "ar" ? "ar-EG" : "en-EG");
    return locale === "ar" ? toArabicDigits(out) : out;
  };

  const formatTransactionDescription = (transaction: Tx) => {
    if (transaction.type === "earning") {
      const match = transaction.description.match(/^Trip #(\d+) earnings$/);
      if (match) {
        return formatLabel("wallet.earning_description", {
          tripNumber: match[1],
        });
      }
      if (transaction.description === "Trip earnings") {
        return t("wallet.earning_description_no_number");
      }
    }
    if (transaction.type === "debt_repayment") {
      return t("wallet.debt_repayment_description");
    }
    if (transaction.type === "withdrawal") {
      const match = transaction.description.match(/^Withdrawal to (.+)$/);
      if (match) {
        return formatLabel("wallet.withdrawal_to", {
          destination: match[1],
        });
      }
    }
    if (transaction.type === "topup") {
      const match = transaction.description.match(
        /^Wallet top-up of (\d+) EGP$/,
      );
      if (match) {
        return formatLabel("wallet.topup_description", { amount: match[1] });
      }
    }
    if (transaction.type === "payment") {
      if (/^Payment for booking /.test(transaction.description)) {
        return t("wallet.payment_description");
      }
    }
    if (transaction.type === "refund") {
      if (/already paid$/.test(transaction.description)) {
        return t("wallet.refund_description");
      }
    }
    return transaction.description;
  };

  const load = useCallback(async () => {
    const endpoint = initialRole === "driver" ? "/api/driver/wallet" : "/api/wallet";
    const res = await fetch(endpoint, { cache: "no-store" });
    if (res.ok) {
      const json = await res.json();
      // Driver endpoint returns { wallet, requests }
      if (initialRole === "driver") {
          const w = json.wallet ?? {};
        setData({
          balanceEgp: w.balanceEgp ?? w.balance ?? 0,
          owedEgp: 0,
          reserveAmount: w.reserveAmount ?? 200,
          pendingWithdrawalAmount:
            w.pendingWithdrawalAmount ?? w.pendingWithdrawals ?? 0,
          withdrawalLimit: w.maxWithdrawalLimit ?? null,
          withdrawableEgp: w.availableBalance ?? 0,
          status: "active",
          role: "driver",
          transactions: [],
        });
        setWithdrawalRequests(json.requests ?? []);
      } else {
        setData(json);
      }
    }
  }, [initialRole]);

  const loadRequests = useCallback(async () => {
    if (initialRole === "driver") return; // Already loaded in load()
    const res = await fetch("/api/wallet/withdraw", { cache: "no-store" });
    if (res.ok) {
      const json = await res.json();
      setWithdrawalRequests(json.requests ?? []);
    }
  }, [initialRole]);

  const loadPayoutMethod = useCallback(async () => {
    const endpoint = initialRole === "driver"
      ? "/api/driver/wallet/payment-method"
      : "/api/wallet/payout-method";
    const res = await fetch(endpoint, { cache: "no-store" });
    if (!res.ok) return;
    const json = await res.json();
    if (initialRole === "driver") {
      const next = toPayoutMethod(json.paymentMethod);
      setPayout(next);
      setPayoutDraft({
        ...next,
        payoutMethod: next.payoutMethod ?? "mobile_wallet",
      });
      return;
    }
    const next: PayoutMethod = {
      payoutMethod: json.payoutMethod ?? null,
      payoutMobile: json.payoutMobile ?? "",
      payoutBankName: json.payoutBankName ?? "",
      payoutAccountNumber: json.payoutAccountNumber ?? "",
      payoutAccountHolder: json.payoutAccountHolder ?? "",
    };
    setPayout(next);
    setPayoutDraft({
      ...next,
      payoutMethod: next.payoutMethod ?? "mobile_wallet",
    });
  }, [initialRole]);

  // On return from Kashier: verify the pending top-up, then refresh.
  useEffect(() => {
    let cancelled = false;
    (async () => {
      if (topupId) {
        setNotice(t("wallet.topup_confirming"));
        try {
          const res = await fetch("/api/wallet/topup/verify", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ topupId }),
          });
          const json = await res.json();
          if (!cancelled) {
            if (json.status === "paid") setNotice(t("wallet.topup_added"));
            else if (json.status === "failed")
              setNotice(t("wallet.topup_failed"));
            else setNotice(t("wallet.topup_processing"));
          }
        } catch {
          if (!cancelled) setNotice(t("wallet.topup_confirm_error"));
        }
        // Clean the URL so a refresh doesn't re-verify.
        router.replace("/wallet");
      }
      // Self-heal: settle any top-ups Kashier confirmed but we missed.
      if (!isDriver) {
        try {
          await fetch("/api/wallet/reconcile", { method: "POST" });
        } catch {
          /* non-fatal */
        }
      }
      await load();
      if (initialRole === "driver") {
        await loadPayoutMethod();
        await loadRequests();
      }
    })();
    return () => {
      cancelled = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [topupId]);

  async function handleTopup() {
    setError("");
    const amt = Math.round(Number(amount));
    if (!isFinite(amt) || amt < 10 || amt > 5000) {
      setError(t("wallet.enter_amount_range"));
      return;
    }
    setBusy(true);
    try {
      const res = await fetch("/api/wallet/topup", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ amount: amt }),
      });
      const json = await res.json();
      if (!res.ok) {
        setError(json.error ?? t("wallet.topup_error"));
        setBusy(false);
        return;
      }
      window.location.assign(json.sessionUrl);
    } catch {
      setError(t("wallet.network_error"));
      setBusy(false);
    }
  }

  async function handleResumeTopup(topupId: string) {
    setError("");
    setResumingTopupId(topupId);
    try {
      const res = await fetch("/api/wallet/topup", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ topupId }),
      });
      const json = await res.json();
      if (!res.ok) {
        setError(json.error ?? t("wallet.topup_error"));
        return;
      }
      if (json.status === "paid") {
        setNotice(t("wallet.topup_added"));
        await load();
        return;
      }
      if (typeof json.sessionUrl !== "string") {
        setError(t("wallet.topup_error"));
        return;
      }
      window.location.assign(json.sessionUrl);
    } catch {
      setError(t("wallet.network_error"));
    } finally {
      setResumingTopupId(null);
    }
  }

  async function handleSavePayoutMethod() {
    setPayoutError("");
    setPayoutBusy(true);
    try {
      const body = initialRole === "driver"
        ? payoutDraft.payoutMethod === "mobile_wallet" ||
          payoutDraft.payoutMethod === "instapay"
          ? {
              type: payoutDraft.payoutMethod === "instapay" ? "instapay" : "wallet",
              details: { phone: payoutDraft.payoutMobile },
            }
          : {
              type: "bank",
              details: {
                bankName: payoutDraft.payoutBankName,
                accountNumber: payoutDraft.payoutAccountNumber,
                accountHolderName: payoutDraft.payoutAccountHolder,
              },
            }
        : payoutDraft.payoutMethod === "mobile_wallet"
          ? {
              payoutMethod: "mobile_wallet",
              payoutMobile: payoutDraft.payoutMobile,
            }
          : {
              payoutMethod: "bank",
              payoutBankName: payoutDraft.payoutBankName,
              payoutAccountNumber: payoutDraft.payoutAccountNumber,
              payoutAccountHolder: payoutDraft.payoutAccountHolder,
            };
      const endpoint = initialRole === "driver"
        ? "/api/driver/wallet/payment-method"
        : "/api/wallet/payout-method";
      const method = initialRole === "driver" ? "PUT" : "PATCH";
      const res = await fetch(endpoint, {
        method,
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(body),
      });
      const json = await res.json();
      if (!res.ok) {
        setPayoutError(json.error ?? t("wallet.topup_error"));
        return;
      }
      const next: PayoutMethod = initialRole === "driver"
        ? toPayoutMethod(json.paymentMethod)
        : {
            payoutMethod: json.payoutMethod,
            payoutMobile: json.payoutMobile ?? "",
            payoutBankName: json.payoutBankName ?? "",
            payoutAccountNumber: json.payoutAccountNumber ?? "",
            payoutAccountHolder: json.payoutAccountHolder ?? "",
          };
      setPayout(next);
      setPayoutDraft(next);
      setNotice(t("wallet.saved_notice"));
    } catch {
      setPayoutError(t("wallet.network_error"));
    } finally {
      setPayoutBusy(false);
    }
  }

  async function handleWithdraw() {
    setWithdrawError("");
    const amt = Math.round(Number(withdrawAmount));
    if (!isFinite(amt) || amt < 50 || amt > 10000) {
      setWithdrawError(t("wallet.enter_withdraw_range"));
      return;
    }
    if (!payout.payoutMethod) {
      setWithdrawError(t("wallet.save_payout_first"));
      return;
    }
    setWithdrawBusy(true);
    try {
      const endpoint = initialRole === "driver"
        ? "/api/driver/wallet/withdraw"
        : "/api/wallet/withdraw";
      const res = await fetch(endpoint, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(
          initialRole === "driver"
            ? { amountEgp: amt, isExpress: false }
            : { amount: amt }
        ),
      });
      const json = await res.json();
      if (!res.ok) {
        setWithdrawError(json.error ?? t("wallet.withdraw_error"));
        return;
      }
      setNotice(json.message ?? t("wallet.saved_notice"));
      await load();
      if (initialRole !== "driver") {
        await loadRequests();
      }
    } catch {
      setWithdrawError(t("wallet.network_error"));
    } finally {
      setWithdrawBusy(false);
    }
  }

  async function handleCancelRequest(requestId: string) {
    setCancellingId(requestId);
    try {
      const cancelEndpoint = initialRole === "driver"
        ? `/api/driver/wallet/requests/${requestId}/cancel`
        : `/api/wallet/withdraw/${requestId}/cancel`;
      const res = await fetch(cancelEndpoint, {
        method: "POST",
      });
      const json = await res.json();
      if (!res.ok) {
        setNotice(json.error ?? t("wallet.cancel_request_failed"));
      } else {
        setNotice(json.message ?? t("wallet.cancel_request_success"));
        await load();
        await loadRequests();
      }
    } catch {
      setNotice(t("wallet.generic_network_error"));
    } finally {
      setCancellingId(null);
    }
  }

  const cardStyle: React.CSSProperties = {
    background: "#fff",
    border: "1px solid #eef0f3",
    borderRadius: 14,
    padding: "18px",
    marginBottom: 24,
  };

  const inputStyle: React.CSSProperties = {
    width: "100%",
    height: 48,
    borderRadius: 10,
    border: "1.5px solid #eef0f3",
    padding: "0 14px",
    fontSize: 15,
    fontFamily: "inherit",
    color: "#0B1E3D",
    marginBottom: 12,
    boxSizing: "border-box",
    textAlign: "center",
  };

  return (
    <main
      className={isDriver ? "wallet-page wallet-driver-page" : "wallet-page"}
      style={{
        width: "100%",
        maxWidth: 1200,
        margin: "0 auto",
        padding: "32px 24px 64px",
        boxSizing: "border-box",
        direction: dir,
      }}
    >
      {isDriver && (
        <header className="wallet-page-heading">
          <div>
            <p className="wallet-page-kicker">{t("wallet.earnings_balance")}</p>
            <h1>{t("wallet.driver_wallet_title")}</h1>
            <p className="wallet-page-description">
              {t("wallet.driver_wallet_description")}
            </p>
          </div>
          <div className="wallet-page-heading-icon" aria-hidden="true">
            <WalletIcon size={24} />
          </div>
        </header>
      )}

      {/* Balance card */}
      <div
        className="wallet-balance-card"
        style={{
          background: "linear-gradient(135deg, #0B1E3D 0%, #14315c 100%)",
          borderRadius: 18,
          padding: "24px 22px",
          color: "#fff",
          marginBottom: 22,
        }}
      >
        <div
          style={{
            display: "flex",
            alignItems: "center",
            gap: 8,
            opacity: 0.8,
            marginBottom: 8,
          }}
        >
          <WalletIcon size={16} aria-hidden="true" />
          <span style={{ fontSize: 13, fontWeight: 600 }}>
            {isDriver
              ? t("wallet.earnings_balance")
              : t("wallet.balance_label")}
          </span>
        </div>
        <div
          style={{
            fontSize: 34,
            fontWeight: 900,
            letterSpacing: "-0.02em",
            fontVariantNumeric: "tabular-nums",
          }}
        >
          {data
            ? formatNumber(data.balanceEgp) + " " + t("wallet.egp_suffix")
            : "—"}
        </div>

        {isDriver && data && (
          <div
            style={{
              marginTop: 16,
              paddingTop: 14,
              borderTop: "1px solid rgba(255,255,255,0.15)",
              display: "grid",
              gridTemplateColumns: "1fr 1fr",
              gap: "12px 16px",
              fontSize: 12,
              color: "rgba(255,255,255,0.9)",
            }}
          >
            {(data.owedEgp ?? 0) > 0 && (
              <div style={{ gridColumn: "1 / -1" }}>
                <span
                  style={{ opacity: 0.75, display: "block", marginBottom: 2 }}
                >
                  {t("wallet.outstanding_amount")}
                </span>
                <strong style={{ fontSize: 14 }}>
                  {formatNumber(data.owedEgp ?? 0)} {t("wallet.egp_suffix")}
                </strong>
              </div>
            )}
            <div>
              <span
                style={{ opacity: 0.75, display: "block", marginBottom: 2 }}
              >
                {t("wallet.total_balance")}
              </span>
              <strong style={{ fontSize: 14 }}>
                {formatNumber(data.balanceEgp)} {t("wallet.egp_suffix")}
              </strong>
            </div>
            <div>
              <span
                style={{ opacity: 0.75, display: "block", marginBottom: 2 }}
              >
                {t("wallet.reserve_floor")}
              </span>
              <strong style={{ fontSize: 14 }}>
                {formatNumber(data.reserveAmount ?? 200)}{" "}
                {t("wallet.egp_suffix")}
              </strong>
            </div>
            <div>
              <span
                style={{ opacity: 0.75, display: "block", marginBottom: 2 }}
              >
                {t("wallet.pending_withdrawal")}
              </span>
              <strong style={{ fontSize: 14, color: "#F5A623" }}>
                {formatNumber(data.pendingWithdrawalAmount ?? 0)}{" "}
                {t("wallet.egp_suffix")}
              </strong>
            </div>
            <div>
              <span
                style={{ opacity: 0.75, display: "block", marginBottom: 2 }}
              >
                {t("wallet.withdrawable")}
              </span>
              <strong style={{ fontSize: 14, color: "#00C2A8" }}>
                {formatNumber(data.withdrawableEgp ?? 0)}{" "}
                {t("wallet.egp_suffix")}
              </strong>
            </div>
            {data.withdrawalLimit != null && (
              <div
                style={{
                  gridColumn: "1 / -1",
                  fontSize: 11,
                  opacity: 0.8,
                  marginTop: 2,
                }}
              >
                {t("wallet.max_withdrawal_limit_prefix")}{" "}
                <strong>
                  {formatNumber(data.withdrawalLimit)} {t("wallet.egp_suffix")}
                </strong>
              </div>
            )}
          </div>
        )}
      </div>

      {notice && (
        <p
          className="wallet-notice"
          style={{
            fontSize: 13,
            color: "#0B1E3D",
            background: "#E8F5E9",
            border: "1px solid #c8e6c9",
            borderRadius: 10,
            padding: "10px 14px",
            marginBottom: 16,
          }}
        >
          {notice}
        </p>
      )}

      {isDriver ? (
        <div className="wallet-driver-tools">
          <section style={cardStyle}>
            <h2
              style={{
                fontSize: 15,
                fontWeight: 800,
                color: "#0B1E3D",
                margin: "0 0 14px",
              }}
            >
              {t("wallet.payout_method")}
            </h2>
            <p style={{ fontSize: 13, color: "#5A6A7A", margin: "0 0 14px" }}>
              {t("wallet.payout_method_description")}
            </p>

            <div style={{ display: "flex", gap: 8, marginBottom: 14 }}>
              {(
                [
                  ["mobile_wallet", t("wallet.mobile_wallet"), Smartphone],
                  ["instapay", t("wallet.instapay"), ArrowRightLeft],
                  ["bank", t("wallet.bank_account"), Landmark],
                ] as const
              ).map(([key, label, Icon]) => (
                <button
                  key={key}
                  type="button"
                  onClick={() =>
                    setPayoutDraft((p) => ({ ...p, payoutMethod: key }))
                  }
                  style={{
                    flex: 1,
                    height: 44,
                    borderRadius: 10,
                    border:
                      payoutDraft.payoutMethod === key
                        ? "1.5px solid #00C2A8"
                        : "1.5px solid #eef0f3",
                    background:
                      payoutDraft.payoutMethod === key
                        ? "rgba(0,194,168,0.08)"
                        : "#fff",
                    color: "#0B1E3D",
                    fontWeight: 700,
                    fontSize: 13,
                    cursor: "pointer",
                    fontFamily: "inherit",
                    display: "flex",
                    flexDirection: dir === "rtl" ? "row-reverse" : "row",
                    alignItems: "center",
                    justifyContent: "center",
                    gap: 6,
                  }}
                >
                  <Icon size={16} aria-hidden="true" />
                  {label}
                </button>
              ))}
            </div>

            {payoutDraft.payoutMethod === "mobile_wallet" ||
            payoutDraft.payoutMethod === "instapay" ? (
              <input
                type="tel"
                placeholder={
                  payoutDraft.payoutMethod === "instapay"
                    ? t("wallet.instapay_placeholder")
                    : t("wallet.mobile_wallet_placeholder")
                }
                value={payoutDraft.payoutMobile}
                onChange={(e) =>
                  setPayoutDraft((p) => ({
                    ...p,
                    payoutMobile: e.target.value
                      .replace(/\D/g, "")
                      .slice(0, 11),
                  }))
                }
                aria-label={
                  payoutDraft.payoutMethod === "instapay"
                    ? t("wallet.instapay_label")
                    : t("wallet.mobile_wallet_label")
                }
                style={inputStyle}
              />
            ) : (
              <>
                <input
                  type="text"
                  placeholder={t("wallet.bank_name_placeholder")}
                  value={payoutDraft.payoutBankName}
                  onChange={(e) =>
                    setPayoutDraft((p) => ({
                      ...p,
                      payoutBankName: e.target.value,
                    }))
                  }
                  style={inputStyle}
                />
                <input
                  type="text"
                  placeholder={t("wallet.account_number_placeholder")}
                  value={payoutDraft.payoutAccountNumber}
                  onChange={(e) =>
                    setPayoutDraft((p) => ({
                      ...p,
                      payoutAccountNumber: e.target.value,
                    }))
                  }
                  style={inputStyle}
                />
                <input
                  type="text"
                  placeholder={t("wallet.account_holder_placeholder")}
                  value={payoutDraft.payoutAccountHolder}
                  onChange={(e) =>
                    setPayoutDraft((p) => ({
                      ...p,
                      payoutAccountHolder: e.target.value,
                    }))
                  }
                  style={inputStyle}
                />
              </>
            )}

            {payoutError && (
              <p style={{ fontSize: 13, color: "#e74c3c", margin: "0 0 12px" }}>
                {payoutError}
              </p>
            )}

            <button
              type="button"
              onClick={handleSavePayoutMethod}
              disabled={payoutBusy}
              style={{
                width: "100%",
                height: 46,
                borderRadius: 12,
                border: "none",
                background: payoutBusy ? "#5A6A7A" : "#00C2A8",
                color: "#fff",
                fontWeight: 700,
                fontSize: 14,
                cursor: payoutBusy ? "not-allowed" : "pointer",
                fontFamily: "inherit",
                textAlign: "center",
              }}
            >
              {payoutBusy ? t("wallet.saving") : t("wallet.save_payout_method")}
            </button>
          </section>

          <section style={cardStyle}>
            <h2
              style={{
                fontSize: 15,
                fontWeight: 800,
                color: "#0B1E3D",
                margin: "0 0 14px",
              }}
            >
              {t("wallet.withdraw_earnings")}
            </h2>
            <div
              style={{
                display: "flex",
                gap: 8,
                flexWrap: "wrap",
                marginBottom: 12,
                justifyContent: dir === "rtl" ? "flex-end" : "flex-start",
              }}
            >
              {WITHDRAW_PRESETS.map((p) => (
                <button
                  key={p}
                  type="button"
                  onClick={() => setWithdrawAmount(p)}
                  style={{
                    flex: "1 1 0",
                    minWidth: 64,
                    height: 42,
                    borderRadius: 10,
                    border:
                      withdrawAmount === p
                        ? "1.5px solid #00C2A8"
                        : "1.5px solid #eef0f3",
                    background:
                      withdrawAmount === p ? "rgba(0,194,168,0.08)" : "#fff",
                    color: "#0B1E3D",
                    fontWeight: 700,
                    fontSize: 14,
                    cursor: "pointer",
                    fontFamily: "inherit",
                    display: "flex",
                    alignItems: "center",
                    justifyContent: "center",
                    textAlign: "center",
                  }}
                >
                  {formatNumber(p)}
                </button>
              ))}
            </div>

            <input
              type="number"
              min={50}
              max={10000}
              value={withdrawAmount}
              onChange={(e) => setWithdrawAmount(Number(e.target.value))}
              aria-label={t("wallet.withdraw_amount_label")}
              style={inputStyle}
            />

            {withdrawError && (
              <p style={{ fontSize: 13, color: "#e74c3c", margin: "0 0 12px" }}>
                {withdrawError}
              </p>
            )}

            <button
              type="button"
              onClick={handleWithdraw}
              disabled={withdrawBusy || !payout.payoutMethod}
              style={{
                width: "100%",
                height: 50,
                borderRadius: 12,
                border: "none",
                background:
                  withdrawBusy || !payout.payoutMethod ? "#5A6A7A" : "#0B1E3D",
                color: "#fff",
                fontWeight: 700,
                fontSize: 15,
                cursor:
                  withdrawBusy || !payout.payoutMethod
                    ? "not-allowed"
                    : "pointer",
                fontFamily: "inherit",
                display: "flex",
                flexDirection: dir === "rtl" ? "row-reverse" : "row",
                alignItems: "center",
                justifyContent: "center",
                gap: 8,
              }}
            >
              {withdrawBusy ? (
                <Loader2 size={18} className="spin" aria-hidden="true" />
              ) : (
                <Banknote size={18} aria-hidden="true" />
              )}
              {withdrawBusy
                ? t("wallet.processing")
                : formatAmountLabel("wallet.withdraw_button", withdrawAmount)}
            </button>
          </section>

          {/* Withdrawal Requests List */}
          {withdrawalRequests.length > 0 && (
            <section style={cardStyle}>
              <h2
                style={{
                  fontSize: 15,
                  fontWeight: 800,
                  color: "#0B1E3D",
                  margin: "0 0 14px",
                }}
              >
                {t("wallet.withdrawal_requests_title")}
              </h2>
              <div
                style={{ display: "flex", flexDirection: "column", gap: 10 }}
              >
                {withdrawalRequests.map((req) => {
                  const isPending = req.status === "pending";
                  const isProcessing = req.status === "processing";
                  const isCompleted = req.status === "completed";
                  const isRejected = req.status === "rejected";
                  return (
                    <div
                      key={req.id}
                      style={{
                        display: "flex",
                        justifyContent: "space-between",
                        alignItems: "center",
                        padding: "12px 14px",
                        borderRadius: 10,
                        background: "#F8FAFC",
                        border: "1px solid #E2E8F0",
                      }}
                    >
                      <div>
                        <div
                          style={{
                            display: "flex",
                            alignItems: "center",
                            gap: 8,
                          }}
                        >
                          <strong style={{ fontSize: 15, color: "#0B1E3D" }}>
                            {formatNumber(req.amountEgp)}{" "}
                            {t("wallet.egp_suffix")}
                          </strong>
                          {req.isExpress && (
                            <span
                              style={{
                                fontSize: 10,
                                fontWeight: 700,
                                padding: "2px 6px",
                                borderRadius: 8,
                                background: "rgba(245, 166, 35, 0.2)",
                                color: "#D97706",
                              }}
                            >
                              {t("wallet.express")}
                            </span>
                          )}
                          <span
                            style={{
                              fontSize: 11,
                              fontWeight: 700,
                              padding: "2px 8px",
                              borderRadius: 12,
                              background: isPending || isProcessing
                                ? "rgba(245, 166, 35, 0.15)"
                                : isCompleted
                                  ? "rgba(0, 194, 168, 0.15)"
                                  : isRejected
                                    ? "rgba(231, 76, 60, 0.15)"
                                    : "#E2E8F0",
                              color: isPending || isProcessing
                                ? "#D97706"
                                : isCompleted
                                  ? "#00A38D"
                                  : isRejected
                                    ? "#E74C3C"
                                    : "#64748B",
                            }}
                          >
                            {t(`wallet.request_status.${req.status}`)}
                          </span>
                        </div>
                        <p
                          style={{
                            fontSize: 12,
                            color: "#64748B",
                            margin: "4px 0 0",
                          }}
                        >
                          {new Date(req.requestedAt).toLocaleDateString(
                            locale === "ar" ? "ar-EG" : "en-EG",
                          )}
                          {req.fee && req.fee > 0 && (
                            <>
                              {" • "}
                              {t("wallet.fee_label")}: {formatNumber(req.fee)} {t("wallet.egp_suffix")}
                            </>
                          )}
                        </p>
                        {req.rejectionReason && (
                          <p
                            style={{
                              fontSize: 12,
                              color: "#E74C3C",
                              margin: "4px 0 0",
                            }}
                          >
                            {t("wallet.rejection_reason_prefix")}{" "}
                            {req.rejectionReason}
                          </p>
                        )}
                      </div>
                      {isPending && (
                        <button
                          type="button"
                          onClick={() => handleCancelRequest(req.id)}
                          disabled={cancellingId === req.id}
                          style={{
                            padding: "6px 12px",
                            borderRadius: 8,
                            border: "1px solid #E2E8F0",
                            background: "#fff",
                            color: "#E74C3C",
                            fontSize: 12,
                            fontWeight: 600,
                            cursor: "pointer",
                          }}
                        >
                          {cancellingId === req.id
                            ? t("wallet.cancelling")
                            : t("wallet.cancel_button")}
                        </button>
                      )}
                    </div>
                  );
                })}
              </div>
            </section>
          )}
        </div>
      ) : (
        <section style={cardStyle}>
          <h2
            style={{
              fontSize: 15,
              fontWeight: 800,
              color: "#0B1E3D",
              margin: "0 0 14px",
            }}
          >
            {t("wallet.add_funds")}
          </h2>

          <div
            style={{
              display: "flex",
              gap: 8,
              flexWrap: "wrap",
              marginBottom: 12,
              justifyContent: dir === "rtl" ? "flex-end" : "flex-start",
            }}
          >
            {PRESETS.map((p) => (
              <button
                key={p}
                type="button"
                onClick={() => setAmount(p)}
                style={{
                  flex: "1 1 0",
                  minWidth: 64,
                  height: 42,
                  borderRadius: 10,
                  border:
                    amount === p
                      ? "1.5px solid #00C2A8"
                      : "1.5px solid #eef0f3",
                  background: amount === p ? "rgba(0,194,168,0.08)" : "#fff",
                  color: "#0B1E3D",
                  fontWeight: 700,
                  fontSize: 14,
                  cursor: "pointer",
                  fontFamily: "inherit",
                  display: "flex",
                  alignItems: "center",
                  justifyContent: "center",
                }}
              >
                {formatNumber(p)}
              </button>
            ))}
          </div>

          <input
            type="number"
            min={10}
            max={5000}
            value={amount}
            onChange={(e) => setAmount(Number(e.target.value))}
            aria-label={t("wallet.topup_amount_label")}
            style={inputStyle}
          />

          {error && (
            <p style={{ fontSize: 13, color: "#e74c3c", margin: "0 0 12px" }}>
              {error}
            </p>
          )}

          <button
            type="button"
            onClick={handleTopup}
            disabled={busy}
            style={{
              width: "100%",
              height: 50,
              borderRadius: 12,
              border: "none",
              background: busy ? "#5A6A7A" : "#0B1E3D",
              color: "#fff",
              fontWeight: 700,
              fontSize: 15,
              cursor: busy ? "not-allowed" : "pointer",
              fontFamily: "inherit",
              display: "flex",
              flexDirection: dir === "rtl" ? "row-reverse" : "row",
              alignItems: "center",
              justifyContent: "center",
              gap: 8,
            }}
          >
            {busy ? (
              <Loader2 size={18} className="spin" aria-hidden="true" />
            ) : (
              <Plus size={18} aria-hidden="true" />
            )}
            {busy
              ? t("wallet.redirecting")
              : formatAmountLabel("wallet.charge_button", amount)}
          </button>
        </section>
      )}

      {/* Ledger */}
      <section className="wallet-history">
      <h2
        style={{
          fontSize: 15,
          fontWeight: 800,
          color: "#0B1E3D",
          margin: "0 0 12px",
        }}
      >
        {t("wallet.history_title")}
      </h2>

      {!data ? (
        <p style={{ fontSize: 14, color: "#5A6A7A" }}>{t("wallet.loading")}</p>
      ) : data.transactions.length === 0 ? (
        <p style={{ fontSize: 14, color: "#5A6A7A" }}>
          {t("wallet.no_transactions")}
        </p>
      ) : (
        <div style={{ display: "flex", flexDirection: "column", gap: 8 }}>
          {data.transactions.map((transaction) => {
            const isCredit =
              transaction.type === "topup" ||
              transaction.type === "refund" ||
              transaction.type === "compensation" ||
              transaction.type === "earning" ||
              transaction.type === "referral_bonus";
            const Icon =
              transaction.type === "topup" ||
              transaction.type === "earning" ||
              transaction.type === "referral_bonus"
                ? ArrowDownLeft
                : transaction.type === "refund" ||
                    transaction.type === "compensation"
                  ? RotateCcw
                  : transaction.type === "withdrawal"
                    ? Banknote
                    : ArrowUpRight;
            return (
              <div
                key={transaction.id}
                style={{
                  display: "flex",
                  alignItems: "center",
                  gap: 12,
                  background: "#fff",
                  border: "1px solid #eef0f3",
                  borderRadius: 12,
                  padding: "12px 14px",
                }}
              >
                <div
                  style={{
                    width: 34,
                    height: 34,
                    borderRadius: 9,
                    flexShrink: 0,
                    display: "flex",
                    alignItems: "center",
                    justifyContent: "center",
                    background: isCredit ? "#E8F5E9" : "#FFF3E0",
                    color: isCredit ? "#27AE60" : "#E65100",
                  }}
                >
                  <Icon size={16} aria-hidden="true" />
                </div>
                <div style={{ flex: 1, minWidth: 0 }}>
                  <div
                    style={{
                      fontSize: 13.5,
                      fontWeight: 600,
                      color: "#0B1E3D",
                      whiteSpace: "nowrap",
                      overflow: "hidden",
                      textOverflow: "ellipsis",
                    }}
                  >
                    {formatTransactionDescription(transaction)}
                  </div>
                  <div style={{ fontSize: 12, color: "#5A6A7A" }}>
                    {new Date(transaction.createdAt).toLocaleString(
                      locale === "ar" ? "ar-EG" : "en-EG",
                      {
                        month: "short",
                        day: "numeric",
                        hour: "2-digit",
                        minute: "2-digit",
                      },
                    )}
                    {transaction.status !== "completed"
                      ? ` · ${t(`wallet.status.${transaction.status}`)}`
                      : ""}
                  </div>
                  {transaction.type === "topup" &&
                    transaction.status === "pending" && (
                      <button
                        type="button"
                        onClick={() => handleResumeTopup(transaction.id)}
                        disabled={resumingTopupId !== null}
                        style={{
                          marginTop: 6,
                          padding: 0,
                          border: 0,
                          background: "transparent",
                          color: "#00A88F",
                          fontSize: 12,
                          fontWeight: 700,
                          cursor:
                            resumingTopupId !== null ? "wait" : "pointer",
                        }}
                      >
                        {resumingTopupId === transaction.id
                          ? t("wallet.resuming_topup")
                          : t("wallet.continue_topup")}
                      </button>
                    )}
                </div>
                <span
                  style={{
                    fontWeight: 800,
                    fontSize: 14,
                    fontVariantNumeric: "tabular-nums",
                    color: isCredit ? "#27AE60" : "#FF2C2C",
                  }}
                >
                  {isCredit ? "+" : "−"}
                  {formatNumber(Math.abs(transaction.amountEgp))}
                </span>
              </div>
            );
          })}
        </div>
      )}
      </section>

      <style>{`
        .wallet-page-heading {
          grid-column: 1 / -1;
          display: flex;
          align-items: flex-end;
          justify-content: space-between;
          gap: 20px;
          margin-bottom: 2px;
        }
        .wallet-page-kicker {
          margin: 0 0 8px;
          color: #00a990;
          font-size: 12px;
          font-weight: 800;
          letter-spacing: 0.14em;
          text-transform: uppercase;
        }
        .wallet-page-heading h1 {
          margin: 0;
          color: #0b1e3d;
          font-size: clamp(28px, 3vw, 38px);
          line-height: 1.1;
          font-weight: 900;
        }
        .wallet-page-description {
          max-width: 620px;
          margin: 10px 0 0;
          color: #5a6a7a;
          font-size: 14px;
          line-height: 1.6;
        }
        .wallet-page-heading-icon {
          display: flex;
          align-items: center;
          justify-content: center;
          width: 54px;
          height: 54px;
          flex: 0 0 54px;
          border-radius: 14px;
          color: #0b1e3d;
          background: #e2f8f4;
        }
        .wallet-driver-page {
          display: grid;
          grid-template-columns: minmax(0, 1.45fr) minmax(350px, 0.85fr);
          align-items: start;
          gap: 24px;
        }
        .wallet-driver-page .wallet-balance-card {
          grid-column: 1;
          margin-bottom: 0 !important;
        }
        .wallet-driver-page .wallet-notice {
          grid-column: 1 / -1;
        }
        .wallet-driver-tools {
          grid-column: 2;
          grid-row: 2 / span 2;
          min-width: 0;
        }
        .wallet-driver-tools > section:last-child {
          margin-bottom: 0 !important;
        }
        .wallet-history {
          grid-column: 1;
          min-width: 0;
        }
        .wallet-page input:focus,
        .wallet-page button:focus-visible {
          outline: 3px solid rgba(0, 194, 168, 0.24);
          outline-offset: 2px;
        }
        .spin { animation: spin 0.7s linear infinite; }
        @keyframes spin { to { transform: rotate(360deg); } }
        @media (max-width: 900px) {
          .wallet-page {
            padding: 24px 16px 52px !important;
          }
          .wallet-driver-page {
            display: block;
          }
          .wallet-page-heading {
            margin-bottom: 20px;
          }
          .wallet-page-heading h1 {
            font-size: 30px;
          }
          .wallet-driver-page .wallet-balance-card {
            margin-bottom: 22px !important;
          }
          .wallet-driver-tools {
            margin-top: 22px;
          }
          .wallet-history {
            margin-top: 22px;
          }
        }
        @media (max-width: 560px) {
          .wallet-page-heading-icon {
            display: none;
          }
          .wallet-driver-tools > section {
            padding: 16px !important;
          }
        }
      `}</style>
    </main>
  );
}
