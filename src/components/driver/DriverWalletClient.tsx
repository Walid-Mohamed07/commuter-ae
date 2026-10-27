"use client";

import { useEffect, useState, useCallback } from "react";
import {
  Wallet,
  TrendingUp,
  TrendingDown,
  Clock,
  CreditCard,
  DollarSign,
  Zap,
  CheckCircle2,
  AlertCircle,
  Phone,
  Building2,
} from "lucide-react";

interface WalletData {
  balance: number;
  totalEarnings: number;
  totalWithdrawn: number;
  pendingWithdrawals: number;
  reserveAmount: number;
  availableBalance: number;
  maxWithdrawalLimit: number | null;
  expressWithdrawalFee: number;
  paymentMethod: {
    type: "instapay" | "wallet" | "bank" | null;
    details?: {
      phone?: string;
      provider?: string;
      accountNumber?: string;
      bankName?: string;
      accountHolderName?: string;
      iban?: string;
    };
  } | null;
}

interface WithdrawalRequest {
  id: string;
  amountEgp: number;
  fee: number;
  netAmount: number;
  isExpress: boolean;
  status: "pending" | "processing" | "completed" | "rejected" | "cancelled";
  rejectionReason?: string | null;
  requestedAt: string;
  resolvedAt?: string | null;
}

export default function DriverWalletClient() {
  const [wallet, setWallet] = useState<WalletData | null>(null);
  const [requests, setRequests] = useState<WithdrawalRequest[]>([]);
  const [loading, setLoading] = useState(true);
  const [showWithdrawalModal, setShowWithdrawalModal] = useState(false);
  const [showPaymentMethodModal, setShowPaymentMethodModal] = useState(false);
  const [withdrawalAmount, setWithdrawalAmount] = useState("");
  const [isExpress, setIsExpress] = useState(false);
  const [submitting, setSubmitting] = useState(false);

  // Payment method fields
  const [paymentType, setPaymentType] = useState<"instapay" | "wallet" | "bank">("instapay");
  const [phone, setPhone] = useState("");
  const [provider, setProvider] = useState("vodafone");
  const [bankName, setBankName] = useState("");
  const [accountNumber, setAccountNumber] = useState("");
  const [accountHolderName, setAccountHolderName] = useState("");
  const [iban, setIban] = useState("");

  const [notice, setNotice] = useState<{ type: "success" | "error"; text: string } | null>(null);

  const fetchWallet = useCallback(async () => {
    try {
      setLoading(true);
      const res = await fetch("/api/driver/wallet");
      if (res.ok) {
        const json = await res.json();
        setWallet(json.wallet);
        setRequests(json.requests ?? []);
      }
    } catch {
      setNotice({ type: "error", text: "Failed to load wallet data." });
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void fetchWallet();
  }, [fetchWallet]);

  async function handleWithdrawalSubmit() {
    if (!wallet || !withdrawalAmount || Number(withdrawalAmount) <= 0) {
      setNotice({ type: "error", text: "Please enter a valid amount." });
      return;
    }

    const amount = Number(withdrawalAmount);
    const netAmount = isExpress ? amount - wallet.expressWithdrawalFee : amount;

    if (amount > wallet.availableBalance) {
      setNotice({ type: "error", text: "Insufficient available balance." });
      return;
    }

    if (wallet.maxWithdrawalLimit && amount > wallet.maxWithdrawalLimit) {
      setNotice({
        type: "error",
        text: `Withdrawal amount exceeds limit of ${wallet.maxWithdrawalLimit} EGP.`,
      });
      return;
    }

    if (
      !confirm(
        `Request withdrawal of ${amount} EGP?\n\n${
          isExpress
            ? `Express fee: ${wallet.expressWithdrawalFee} EGP\nYou'll receive: ${netAmount} EGP`
            : `You'll receive: ${netAmount} EGP`
        }`
      )
    )
      return;

    setSubmitting(true);
    setNotice(null);

    try {
      const res = await fetch("/api/driver/wallet/withdraw", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ amountEgp: amount, isExpress }),
      });

      const json = await res.json();

      if (!res.ok) {
        setNotice({ type: "error", text: json.error || "Withdrawal request failed." });
      } else {
        setNotice({
          type: "success",
          text: `Withdrawal request for ${netAmount} EGP submitted successfully!`,
        });
        setShowWithdrawalModal(false);
        setWithdrawalAmount("");
        setIsExpress(false);
        await fetchWallet();
      }
    } catch {
      setNotice({ type: "error", text: "Network error submitting request." });
    } finally {
      setSubmitting(false);
    }
  }

  async function handlePaymentMethodSubmit() {
    if (paymentType === "instapay" || paymentType === "wallet") {
      if (!phone || phone.length < 10) {
        setNotice({ type: "error", text: "Please enter a valid phone number." });
        return;
      }
    } else if (paymentType === "bank") {
      if (!bankName || !accountNumber || !accountHolderName) {
        setNotice({ type: "error", text: "Please fill all bank details." });
        return;
      }
    }

    setSubmitting(true);
    setNotice(null);

    try {
      const res = await fetch("/api/driver/wallet/payment-method", {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          type: paymentType,
          details:
            paymentType === "instapay"
              ? { phone }
              : paymentType === "wallet"
                ? { phone, provider }
                : { bankName, accountNumber, accountHolderName, iban },
        }),
      });

      const json = await res.json();

      if (!res.ok) {
        setNotice({ type: "error", text: json.error || "Failed to save payment method." });
      } else {
        setNotice({ type: "success", text: "Payment method saved successfully!" });
        setShowPaymentMethodModal(false);
        await fetchWallet();
      }
    } catch {
      setNotice({ type: "error", text: "Network error saving payment method." });
    } finally {
      setSubmitting(false);
    }
  }

  if (loading || !wallet) {
    return (
      <div style={{ display: "flex", justifyContent: "center", padding: "48px" }}>
        <div style={{ fontSize: "14px", color: "var(--color-text-secondary)" }}>Loading wallet...</div>
      </div>
    );
  }

  const netWithdrawal = isExpress
    ? Math.max(0, Number(withdrawalAmount || 0) - wallet.expressWithdrawalFee)
    : Number(withdrawalAmount || 0);

  function getStatusColor(status: WithdrawalRequest["status"]): string {
    switch (status) {
      case "completed":
        return "var(--color-secondary)";
      case "pending":
        return "var(--color-accent)";
      case "processing":
        return "#3B82F6";
      case "rejected":
      case "cancelled":
        return "var(--color-danger)";
      default:
        return "var(--color-text-secondary)";
    }
  }

  return (
    <div style={{ display: "flex", flexDirection: "column", gap: "20px" }}>
      {/* Notice */}
      {notice && (
        <div
          style={{
            padding: "14px 16px",
            borderRadius: "12px",
            backgroundColor:
              notice.type === "success" ? "rgba(0, 194, 168, 0.1)" : "rgba(239, 68, 68, 0.1)",
            border: `1px solid ${
              notice.type === "success" ? "var(--color-secondary)" : "var(--color-danger)"
            }`,
            display: "flex",
            alignItems: "center",
            gap: "10px",
          }}
        >
          {notice.type === "success" ? (
            <CheckCircle2 size={18} style={{ color: "var(--color-secondary)" }} />
          ) : (
            <AlertCircle size={18} style={{ color: "var(--color-danger)" }} />
          )}
          <span style={{ flex: 1, fontSize: "14px", color: "var(--color-text)" }}>{notice.text}</span>
          <button
            onClick={() => setNotice(null)}
            style={{
              background: "none",
              border: "none",
              color: "var(--color-text-secondary)",
              cursor: "pointer",
              fontSize: "20px",
              padding: "0 4px",
            }}
          >
            ×
          </button>
        </div>
      )}

      {/* Balance Card */}
      <div
        style={{
          background: "linear-gradient(135deg, var(--color-primary) 0%, #0a2540 100%)",
          borderRadius: "16px",
          padding: "24px",
          color: "#fff",
          boxShadow: "0 8px 24px rgba(11, 30, 61, 0.3)",
        }}
      >
        <div style={{ display: "flex", alignItems: "center", gap: "10px", marginBottom: "16px" }}>
          <Wallet size={20} />
          <span style={{ fontSize: "14px", fontWeight: 600, opacity: 0.9 }}>Total Balance</span>
        </div>
        <div style={{ fontSize: "36px", fontWeight: 700, marginBottom: "20px" }}>
          {wallet.balance.toLocaleString()} <span style={{ fontSize: "20px", opacity: 0.8 }}>EGP</span>
        </div>
        <div
          style={{
            display: "grid",
            gridTemplateColumns: "repeat(auto-fit, minmax(120px, 1fr))",
            gap: "12px",
          }}
        >
          <StatItem label="Available" value={`${wallet.availableBalance.toLocaleString()} EGP`} />
          <StatItem label="Reserved" value={`${wallet.reserveAmount} EGP`} />
          <StatItem label="Pending" value={`${wallet.pendingWithdrawals} EGP`} />
        </div>
      </div>

      {/* Stats Grid */}
      <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(150px, 1fr))", gap: "12px" }}>
        <Card>
          <div style={{ display: "flex", alignItems: "center", gap: "8px", marginBottom: "8px" }}>
            <TrendingUp size={18} style={{ color: "var(--color-secondary)" }} />
            <span style={{ fontSize: "13px", color: "var(--color-text-secondary)" }}>Total Earned</span>
          </div>
          <div style={{ fontSize: "20px", fontWeight: 700 }}>{wallet.totalEarnings.toLocaleString()} EGP</div>
        </Card>
        <Card>
          <div style={{ display: "flex", alignItems: "center", gap: "8px", marginBottom: "8px" }}>
            <TrendingDown size={18} style={{ color: "var(--color-accent)" }} />
            <span style={{ fontSize: "13px", color: "var(--color-text-secondary)" }}>Total Withdrawn</span>
          </div>
          <div style={{ fontSize: "20px", fontWeight: 700 }}>{wallet.totalWithdrawn.toLocaleString()} EGP</div>
        </Card>
      </div>

      {/* Action Buttons */}
      <div style={{ display: "flex", flexDirection: "column", gap: "12px" }}>
        {!wallet.paymentMethod && (
          <button
            onClick={() => setShowPaymentMethodModal(true)}
            style={{
              padding: "14px 20px",
              backgroundColor: "var(--color-secondary)",
              color: "#fff",
              border: "none",
              borderRadius: "12px",
              fontSize: "15px",
              fontWeight: 600,
              cursor: "pointer",
              display: "flex",
              alignItems: "center",
              justifyContent: "center",
              gap: "10px",
              boxShadow: "0 4px 12px rgba(0, 194, 168, 0.25)",
            }}
          >
            <CreditCard size={18} />
            Set Payment Method
          </button>
        )}
        {wallet.paymentMethod && (
          <>
            <button
              onClick={() => setShowWithdrawalModal(true)}
              disabled={wallet.availableBalance <= 0}
              style={{
                padding: "14px 20px",
                backgroundColor: wallet.availableBalance > 0 ? "var(--color-secondary)" : "var(--color-border)",
                color: "#fff",
                border: "none",
                borderRadius: "12px",
                fontSize: "15px",
                fontWeight: 600,
                cursor: wallet.availableBalance > 0 ? "pointer" : "not-allowed",
                display: "flex",
                alignItems: "center",
                justifyContent: "center",
                gap: "10px",
                boxShadow:
                  wallet.availableBalance > 0 ? "0 4px 12px rgba(0, 194, 168, 0.25)" : "none",
              }}
            >
              <DollarSign size={18} />
              Request Withdrawal
            </button>
            <button
              onClick={() => setShowPaymentMethodModal(true)}
              style={{
                padding: "12px 20px",
                backgroundColor: "transparent",
                color: "var(--color-text)",
                border: "1px solid var(--color-border)",
                borderRadius: "12px",
                fontSize: "14px",
                fontWeight: 600,
                cursor: "pointer",
                display: "flex",
                alignItems: "center",
                justifyContent: "center",
                gap: "8px",
              }}
            >
              <CreditCard size={16} />
              Update Payment Method
            </button>
          </>
        )}
      </div>

      {/* Payment Method */}
      {wallet.paymentMethod && (
        <Card>
          <div style={{ display: "flex", alignItems: "center", gap: "8px", marginBottom: "12px" }}>
            <CreditCard size={18} style={{ color: "var(--color-primary)" }} />
            <span style={{ fontSize: "14px", fontWeight: 600 }}>Payment Method</span>
          </div>
          <div style={{ fontSize: "15px", fontWeight: 600, color: "var(--color-text)" }}>
            {wallet.paymentMethod.type === "instapay"
              ? "Instapay"
              : wallet.paymentMethod.type === "wallet"
                ? `${wallet.paymentMethod.details?.provider ?? "Mobile"} Wallet`
                : `Bank - ${wallet.paymentMethod.details?.bankName ?? ""}`}
          </div>
          <div style={{ fontSize: "13px", color: "var(--color-text-secondary)", marginTop: "4px" }}>
            {wallet.paymentMethod.type === "bank"
              ? wallet.paymentMethod.details?.accountNumber
              : wallet.paymentMethod.details?.phone}
          </div>
        </Card>
      )}

      {/* Withdrawal History */}
      <Card>
        <div style={{ display: "flex", alignItems: "center", gap: "8px", marginBottom: "16px" }}>
          <Clock size={18} style={{ color: "var(--color-primary)" }} />
          <span style={{ fontSize: "16px", fontWeight: 600 }}>Withdrawal History</span>
        </div>
        {requests.length === 0 ? (
          <div
            style={{
              textAlign: "center",
              padding: "32px 16px",
              color: "var(--color-text-secondary)",
              fontSize: "14px",
            }}
          >
            No withdrawal requests yet.
          </div>
        ) : (
          <div style={{ display: "flex", flexDirection: "column", gap: "12px" }}>
            {requests.map((req) => (
              <div
                key={req.id}
                style={{
                  padding: "12px",
                  border: "1px solid var(--color-border)",
                  borderRadius: "10px",
                  display: "flex",
                  justifyContent: "space-between",
                  alignItems: "center",
                  gap: "12px",
                }}
              >
                <div style={{ flex: 1 }}>
                  <div style={{ display: "flex", alignItems: "center", gap: "6px", marginBottom: "4px" }}>
                    <span style={{ fontSize: "16px", fontWeight: 700 }}>
                      {(req.netAmount ?? req.amountEgp - (req.fee ?? 0)).toLocaleString()} EGP
                    </span>
                    {req.isExpress && <Zap size={14} style={{ color: "var(--color-accent)" }} />}
                  </div>
                  <div style={{ fontSize: "12px", color: "var(--color-text-secondary)" }}>
                    {new Date(req.requestedAt).toLocaleDateString("en-US", {
                      month: "short",
                      day: "numeric",
                      hour: "2-digit",
                      minute: "2-digit",
                    })}
                  </div>
                  {req.rejectionReason && (
                    <div
                      style={{
                        fontSize: "12px",
                        color: "var(--color-danger)",
                        marginTop: "4px",
                        fontStyle: "italic",
                      }}
                    >
                      {req.rejectionReason}
                    </div>
                  )}
                </div>
                <div
                  style={{
                    padding: "4px 10px",
                    borderRadius: "6px",
                    fontSize: "12px",
                    fontWeight: 600,
                    backgroundColor: `${getStatusColor(req.status)}20`,
                    color: getStatusColor(req.status),
                    textTransform: "capitalize",
                    whiteSpace: "nowrap",
                  }}
                >
                  {req.status}
                </div>
              </div>
            ))}
          </div>
        )}
      </Card>

      {/* Withdrawal Modal */}
      {showWithdrawalModal && (
        <Modal onClose={() => setShowWithdrawalModal(false)}>
          <div style={{ marginBottom: "20px" }}>
            <h3 style={{ fontSize: "20px", fontWeight: 700, marginBottom: "6px" }}>Request Withdrawal</h3>
            <p style={{ fontSize: "14px", color: "var(--color-text-secondary)" }}>
              Available: {wallet.availableBalance.toLocaleString()} EGP
            </p>
          </div>

          <div style={{ marginBottom: "20px" }}>
            <label
              htmlFor="amount"
              style={{ display: "block", fontSize: "14px", fontWeight: 600, marginBottom: "8px" }}
            >
              Amount (EGP) <span style={{ color: "var(--color-danger)" }}>*</span>
            </label>
            <input
              id="amount"
              type="number"
              min="1"
              max={wallet.availableBalance}
              value={withdrawalAmount}
              onChange={(e) => setWithdrawalAmount(e.target.value)}
              placeholder="Enter amount"
              style={{
                width: "100%",
                padding: "12px 14px",
                border: "1px solid var(--color-border)",
                borderRadius: "10px",
                fontSize: "16px",
                backgroundColor: "var(--color-surface)",
                color: "var(--color-text)",
              }}
            />
          </div>

          <div
            style={{
              padding: "12px 14px",
              backgroundColor: "rgba(245, 166, 35, 0.1)",
              border: "1px solid var(--color-accent)",
              borderRadius: "10px",
              marginBottom: "20px",
            }}
          >
            <label style={{ display: "flex", alignItems: "center", gap: "10px", cursor: "pointer" }}>
              <input
                type="checkbox"
                checked={isExpress}
                onChange={(e) => setIsExpress(e.target.checked)}
                style={{ width: "18px", height: "18px" }}
              />
              <div style={{ flex: 1 }}>
                <div style={{ display: "flex", alignItems: "center", gap: "6px", marginBottom: "2px" }}>
                  <Zap size={16} style={{ color: "var(--color-accent)" }} />
                  <span style={{ fontSize: "14px", fontWeight: 600 }}>Express Withdrawal</span>
                </div>
                <div style={{ fontSize: "12px", color: "var(--color-text-secondary)" }}>
                  Fee: {wallet.expressWithdrawalFee} EGP
                </div>
              </div>
            </label>
          </div>

          {Number(withdrawalAmount || 0) > 0 && (
            <div
              style={{
                padding: "14px",
                backgroundColor: "var(--color-surface)",
                borderRadius: "10px",
                marginBottom: "20px",
              }}
            >
              <div style={{ display: "flex", justifyContent: "space-between", marginBottom: "6px" }}>
                <span style={{ fontSize: "14px", color: "var(--color-text-secondary)" }}>Amount</span>
                <span style={{ fontSize: "14px", fontWeight: 600 }}>{withdrawalAmount} EGP</span>
              </div>
              {isExpress && (
                <div
                  style={{
                    display: "flex",
                    justifyContent: "space-between",
                    marginBottom: "6px",
                    color: "var(--color-danger)",
                  }}
                >
                  <span style={{ fontSize: "14px" }}>Express Fee</span>
                  <span style={{ fontSize: "14px", fontWeight: 600 }}>-{wallet.expressWithdrawalFee} EGP</span>
                </div>
              )}
              <div
                style={{
                  display: "flex",
                  justifyContent: "space-between",
                  paddingTop: "8px",
                  borderTop: "1px solid var(--color-border)",
                }}
              >
                <span style={{ fontSize: "15px", fontWeight: 600 }}>You'll receive</span>
                <span style={{ fontSize: "16px", fontWeight: 700, color: "var(--color-secondary)" }}>
                  {netWithdrawal.toLocaleString()} EGP
                </span>
              </div>
            </div>
          )}

          <div style={{ display: "flex", gap: "10px" }}>
            <button
              onClick={() => setShowWithdrawalModal(false)}
              disabled={submitting}
              style={{
                flex: 1,
                padding: "12px",
                backgroundColor: "var(--color-surface)",
                color: "var(--color-text)",
                border: "1px solid var(--color-border)",
                borderRadius: "10px",
                fontSize: "14px",
                fontWeight: 600,
                cursor: submitting ? "not-allowed" : "pointer",
              }}
            >
              Cancel
            </button>
            <button
              onClick={handleWithdrawalSubmit}
              disabled={submitting || !withdrawalAmount || Number(withdrawalAmount) <= 0}
              style={{
                flex: 1,
                padding: "12px",
                backgroundColor: "var(--color-secondary)",
                color: "#fff",
                border: "none",
                borderRadius: "10px",
                fontSize: "14px",
                fontWeight: 600,
                cursor:
                  submitting || !withdrawalAmount || Number(withdrawalAmount) <= 0
                    ? "not-allowed"
                    : "pointer",
                opacity: submitting || !withdrawalAmount || Number(withdrawalAmount) <= 0 ? 0.5 : 1,
              }}
            >
              {submitting ? "Submitting..." : "Submit Request"}
            </button>
          </div>
        </Modal>
      )}

      {/* Payment Method Modal */}
      {showPaymentMethodModal && (
        <Modal onClose={() => setShowPaymentMethodModal(false)}>
          <div style={{ marginBottom: "20px" }}>
            <h3 style={{ fontSize: "20px", fontWeight: 700, marginBottom: "6px" }}>
              {wallet.paymentMethod ? "Update" : "Set"} Payment Method
            </h3>
            <p style={{ fontSize: "14px", color: "var(--color-text-secondary)" }}>
              Choose how you want to receive your funds.
            </p>
          </div>

          <div style={{ marginBottom: "20px" }}>
            <div style={{ display: "flex", gap: "8px", marginBottom: "16px" }}>
              {(["instapay", "wallet", "bank"] as const).map((type) => (
                <button
                  key={type}
                  onClick={() => setPaymentType(type)}
                  style={{
                    flex: 1,
                    padding: "10px 12px",
                    border: `1px solid ${
                      paymentType === type ? "var(--color-secondary)" : "var(--color-border)"
                    }`,
                    borderRadius: "10px",
                    fontSize: "13px",
                    fontWeight: 600,
                    backgroundColor:
                      paymentType === type ? "rgba(0, 194, 168, 0.1)" : "var(--color-surface)",
                    color: paymentType === type ? "var(--color-secondary)" : "var(--color-text)",
                    cursor: "pointer",
                    textTransform: "capitalize",
                  }}
                >
                  {type === "instapay" ? "Instapay" : type === "wallet" ? "Wallet" : "Bank"}
                </button>
              ))}
            </div>

            {(paymentType === "instapay" || paymentType === "wallet") && (
              <>
                <div style={{ marginBottom: "14px" }}>
                  <label
                    htmlFor="phone"
                    style={{ display: "block", fontSize: "14px", fontWeight: 600, marginBottom: "8px" }}
                  >
                    <Phone size={14} style={{ display: "inline", marginRight: "4px" }} />
                    Phone Number <span style={{ color: "var(--color-danger)" }}>*</span>
                  </label>
                  <input
                    id="phone"
                    type="text"
                    placeholder="01xxxxxxxxx"
                    value={phone}
                    onChange={(e) => setPhone(e.target.value)}
                    style={{
                      width: "100%",
                      padding: "12px 14px",
                      border: "1px solid var(--color-border)",
                      borderRadius: "10px",
                      fontSize: "15px",
                      backgroundColor: "var(--color-surface)",
                      color: "var(--color-text)",
                    }}
                  />
                </div>
                {paymentType === "wallet" && (
                  <div style={{ marginBottom: "14px" }}>
                    <label
                      htmlFor="provider"
                      style={{
                        display: "block",
                        fontSize: "14px",
                        fontWeight: 600,
                        marginBottom: "8px",
                      }}
                    >
                      Provider
                    </label>
                    <select
                      id="provider"
                      value={provider}
                      onChange={(e) => setProvider(e.target.value)}
                      style={{
                        width: "100%",
                        padding: "12px 14px",
                        border: "1px solid var(--color-border)",
                        borderRadius: "10px",
                        fontSize: "15px",
                        backgroundColor: "var(--color-surface)",
                        color: "var(--color-text)",
                      }}
                    >
                      <option value="vodafone">Vodafone Cash</option>
                      <option value="orange">Orange Money</option>
                      <option value="etisalat">Etisalat Cash</option>
                      <option value="we">WE Pay</option>
                    </select>
                  </div>
                )}
              </>
            )}

            {paymentType === "bank" && (
              <>
                <div style={{ marginBottom: "14px" }}>
                  <label
                    htmlFor="bankName"
                    style={{ display: "block", fontSize: "14px", fontWeight: 600, marginBottom: "8px" }}
                  >
                    <Building2 size={14} style={{ display: "inline", marginRight: "4px" }} />
                    Bank Name <span style={{ color: "var(--color-danger)" }}>*</span>
                  </label>
                  <input
                    id="bankName"
                    type="text"
                    placeholder="e.g. National Bank of Egypt"
                    value={bankName}
                    onChange={(e) => setBankName(e.target.value)}
                    style={{
                      width: "100%",
                      padding: "12px 14px",
                      border: "1px solid var(--color-border)",
                      borderRadius: "10px",
                      fontSize: "15px",
                      backgroundColor: "var(--color-surface)",
                      color: "var(--color-text)",
                    }}
                  />
                </div>
                <div style={{ marginBottom: "14px" }}>
                  <label
                    htmlFor="accountHolderName"
                    style={{ display: "block", fontSize: "14px", fontWeight: 600, marginBottom: "8px" }}
                  >
                    Account Holder Name <span style={{ color: "var(--color-danger)" }}>*</span>
                  </label>
                  <input
                    id="accountHolderName"
                    type="text"
                    placeholder="Full name as on bank account"
                    value={accountHolderName}
                    onChange={(e) => setAccountHolderName(e.target.value)}
                    style={{
                      width: "100%",
                      padding: "12px 14px",
                      border: "1px solid var(--color-border)",
                      borderRadius: "10px",
                      fontSize: "15px",
                      backgroundColor: "var(--color-surface)",
                      color: "var(--color-text)",
                    }}
                  />
                </div>
                <div style={{ marginBottom: "14px" }}>
                  <label
                    htmlFor="accountNumber"
                    style={{ display: "block", fontSize: "14px", fontWeight: 600, marginBottom: "8px" }}
                  >
                    Account Number <span style={{ color: "var(--color-danger)" }}>*</span>
                  </label>
                  <input
                    id="accountNumber"
                    type="text"
                    placeholder="Enter account number"
                    value={accountNumber}
                    onChange={(e) => setAccountNumber(e.target.value)}
                    style={{
                      width: "100%",
                      padding: "12px 14px",
                      border: "1px solid var(--color-border)",
                      borderRadius: "10px",
                      fontSize: "15px",
                      backgroundColor: "var(--color-surface)",
                      color: "var(--color-text)",
                    }}
                  />
                </div>
                <div style={{ marginBottom: "14px" }}>
                  <label
                    htmlFor="iban"
                    style={{ display: "block", fontSize: "14px", fontWeight: 600, marginBottom: "8px" }}
                  >
                    IBAN (optional)
                  </label>
                  <input
                    id="iban"
                    type="text"
                    placeholder="EG..."
                    value={iban}
                    onChange={(e) => setIban(e.target.value)}
                    style={{
                      width: "100%",
                      padding: "12px 14px",
                      border: "1px solid var(--color-border)",
                      borderRadius: "10px",
                      fontSize: "15px",
                      backgroundColor: "var(--color-surface)",
                      color: "var(--color-text)",
                    }}
                  />
                </div>
              </>
            )}
          </div>

          <div style={{ display: "flex", gap: "10px" }}>
            <button
              onClick={() => setShowPaymentMethodModal(false)}
              disabled={submitting}
              style={{
                flex: 1,
                padding: "12px",
                backgroundColor: "var(--color-surface)",
                color: "var(--color-text)",
                border: "1px solid var(--color-border)",
                borderRadius: "10px",
                fontSize: "14px",
                fontWeight: 600,
                cursor: submitting ? "not-allowed" : "pointer",
              }}
            >
              Cancel
            </button>
            <button
              onClick={handlePaymentMethodSubmit}
              disabled={submitting}
              style={{
                flex: 1,
                padding: "12px",
                backgroundColor: "var(--color-secondary)",
                color: "#fff",
                border: "none",
                borderRadius: "10px",
                fontSize: "14px",
                fontWeight: 600,
                cursor: submitting ? "not-allowed" : "pointer",
                opacity: submitting ? 0.5 : 1,
              }}
            >
              {submitting ? "Saving..." : "Save Payment Method"}
            </button>
          </div>
        </Modal>
      )}
    </div>
  );
}

function Card({ children }: { children: React.ReactNode }) {
  return (
    <div
      style={{
        padding: "16px",
        backgroundColor: "var(--color-surface)",
        border: "1px solid var(--color-border)",
        borderRadius: "12px",
      }}
    >
      {children}
    </div>
  );
}

function StatItem({ label, value }: { label: string; value: string }) {
  return (
    <div>
      <div style={{ fontSize: "12px", opacity: 0.8, marginBottom: "4px" }}>{label}</div>
      <div style={{ fontSize: "15px", fontWeight: 600 }}>{value}</div>
    </div>
  );
}

function Modal({ children, onClose }: { children: React.ReactNode; onClose: () => void }) {
  return (
    <div
      style={{
        position: "fixed",
        top: 0,
        left: 0,
        right: 0,
        bottom: 0,
        backgroundColor: "rgba(0,0,0,0.7)",
        display: "flex",
        alignItems: "flex-end",
        justifyContent: "center",
        zIndex: 9999,
        padding: "0",
      }}
      onClick={onClose}
    >
      <div
        onClick={(e) => e.stopPropagation()}
        style={{
          backgroundColor: "var(--color-surface)",
          borderRadius: "20px 20px 0 0",
          maxWidth: "600px",
          width: "100%",
          maxHeight: "90vh",
          overflow: "auto",
          padding: "24px",
          boxShadow: "0 -4px 24px rgba(0,0,0,0.3)",
        }}
      >
        {children}
      </div>
    </div>
  );
}
