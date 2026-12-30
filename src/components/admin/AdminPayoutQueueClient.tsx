"use client";

import { useEffect, useState, useCallback } from "react";
import {
  CheckCircle,
  CheckCircle2,
  XCircle,
  Search,
  Wallet,
  User,
  Phone,
  CreditCard,
  DollarSign,
  Clock,
  AlertCircle,
  Banknote,
  Zap,
  Eye,
  Loader2,
} from "lucide-react";
import { formatDistanceToNow } from "date-fns";
import {
  AdminCard,
  AdminEmptyState,
  AdminLoadingState,
  AdminStatusBadge,
  AdminTable,
  AdminButton,
} from "@/components/admin/layout";

interface WalletContext {
  balanceEgp: number;
  reserveAmount: number;
  pendingWithdrawalAmount: number;
  availableBalance: number;
}

interface PaymentMethodDetails {
  phone?: string;
  provider?: string;
  accountNumber?: string;
  bankName?: string;
  accountHolderName?: string;
  iban?: string;
}

interface PaymentMethod {
  type: "instapay" | "wallet" | "bank";
  details: PaymentMethodDetails;
}

interface PayoutItem {
  id: string;
  driverId: string;
  driverName: string;
  driverEmail: string;
  driverPhone: string;
  driverUserNumber: number | null;
  amountEgp: number;
  fee: number;
  netAmount: number;
  isExpress: boolean;
  status: "pending" | "processing" | "completed" | "rejected" | "cancelled";
  paymentMethod: PaymentMethod;
  payoutMethod: "mobile_wallet" | "bank";
  payoutDestination: string;
  rejectionReason?: string | null;
  requestedAt: string;
  processedAt?: string | null;
  resolvedAt?: string | null;
  wallet: WalletContext;
}

export default function AdminPayoutQueueClient() {
  const [requests, setRequests] = useState<PayoutItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [statusFilter, setStatusFilter] = useState<string>("pending");
  const [searchQuery, setSearchQuery] = useState("");
  const [actionBusyId, setActionBusyId] = useState<string | null>(null);

  // Process modal
  const [processModalItem, setProcessModalItem] = useState<PayoutItem | null>(
    null
  );
  const [adminNotes, setAdminNotes] = useState("");

  // Reject modal
  const [rejectModalItem, setRejectModalItem] = useState<PayoutItem | null>(
    null
  );
  const [rejectReason, setRejectReason] = useState("");

  const [notice, setNotice] = useState<{
    type: "success" | "error";
    text: string;
  } | null>(null);

  const fetchRequests = useCallback(async () => {
    try {
      setLoading(true);
      const url = statusFilter
        ? `/api/admin/payouts?status=${statusFilter}`
        : "/api/admin/payouts";
      const res = await fetch(url);
      if (res.ok) {
        const json = await res.json();
        setRequests(json.requests ?? []);
      }
    } catch {
      setNotice({ type: "error", text: "Failed to load payout requests." });
    } finally {
      setLoading(false);
    }
  }, [statusFilter]);

  useEffect(() => {
    void fetchRequests();
  }, [fetchRequests]);

  async function handleProcess(item: PayoutItem) {
    if (
      !confirm(
        `Process payout of ${item.amountEgp} EGP (net: ${item.netAmount} EGP) for ${item.driverName}?\n\nThis will deduct from driver wallet and mark as completed.`
      )
    )
      return;

    setActionBusyId(item.id);
    setNotice(null);

    try {
      const res = await fetch(`/api/admin/payouts/${item.id}/process`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ adminNotes }),
      });

      const json = await res.json();

      if (!res.ok) {
        setNotice({ type: "error", text: json.error || "Processing failed." });
      } else {
        setNotice({
          type: "success",
          text: `Processed payout of ${item.netAmount} EGP for ${item.driverName}. New wallet balance: ${json.newBalance} EGP.`,
        });
        setProcessModalItem(null);
        setAdminNotes("");
        await fetchRequests();
      }
    } catch {
      setNotice({ type: "error", text: "Network error processing request." });
    } finally {
      setActionBusyId(null);
    }
  }

  async function handleReject(item: PayoutItem) {
    if (!rejectReason.trim() || rejectReason.length < 5) {
      setNotice({
        type: "error",
        text: "Rejection reason must be at least 5 characters.",
      });
      return;
    }

    setActionBusyId(item.id);
    setNotice(null);

    try {
      const res = await fetch(`/api/admin/payouts/${item.id}/reject`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ reason: rejectReason }),
      });

      const json = await res.json();

      if (!res.ok) {
        setNotice({ type: "error", text: json.error || "Rejection failed." });
      } else {
        setNotice({
          type: "success",
          text: `Rejected withdrawal for ${item.driverName}.`,
        });
        setRejectModalItem(null);
        setRejectReason("");
        await fetchRequests();
      }
    } catch {
      setNotice({ type: "error", text: "Network error rejecting request." });
    } finally {
      setActionBusyId(null);
    }
  }

  const filteredRequests = requests.filter((req) => {
    const search = searchQuery.toLowerCase();
    return (
      req.driverName.toLowerCase().includes(search) ||
      req.driverPhone.includes(search) ||
      String(req.driverUserNumber ?? "").includes(search)
    );
  });

  function getStatusColor(
    status: PayoutItem["status"]
  ): "success" | "warning" | "danger" | "info" {
    switch (status) {
      case "completed":
        return "success";
      case "pending":
        return "warning";
      case "processing":
        return "info";
      case "rejected":
      case "cancelled":
        return "danger";
      default:
        return "info";
    }
  }

  function maskPaymentDetails(pm: PaymentMethod): string {
    if (pm.type === "instapay" || pm.type === "wallet") {
      const phone = pm.details.phone ?? "";
      if (phone.length >= 4) {
        return `****${phone.slice(-4)}`;
      }
      return phone;
    } else {
      const acc = pm.details.accountNumber ?? "";
      if (acc.length >= 4) {
        return `****${acc.slice(-4)}`;
      }
      return acc;
    }
  }

  function formatPaymentMethod(pm: PaymentMethod): string {
    if (pm.type === "instapay") return "Instapay";
    if (pm.type === "wallet")
      return `${pm.details.provider ?? "Wallet"} Wallet`;
    return `Bank - ${pm.details.bankName ?? ""}`;
  }

  if (loading) {
    return <AdminLoadingState title="Loading payout requests..." />;
  }

  return (
    <div style={{ display: "flex", flexDirection: "column", gap: "24px" }}>
      {/* Notice */}
      {notice && (
        <AdminCard
          style={{
            padding: "16px 20px",
            backgroundColor:
              notice.type === "success"
                ? "rgba(0, 194, 168, 0.1)"
                : "rgba(239, 68, 68, 0.1)",
            borderColor:
              notice.type === "success"
                ? "var(--color-secondary)"
                : "var(--color-danger)",
            display: "flex",
            alignItems: "center",
            gap: "12px",
          }}
        >
          {notice.type === "success" ? (
            <CheckCircle2
              size={20}
              style={{ color: "var(--color-secondary)" }}
            />
          ) : (
            <AlertCircle size={20} style={{ color: "var(--color-danger)" }} />
          )}
          <span style={{ flex: 1, fontSize: "14px", lineHeight: "1.5" }}>
            {notice.text}
          </span>
          <button
            onClick={() => setNotice(null)}
            style={{
              background: "none",
              border: "none",
              color: "var(--color-text-secondary)",
              cursor: "pointer",
              fontSize: "18px",
              padding: "0 4px",
            }}
          >
            ×
          </button>
        </AdminCard>
      )}

      {/* Filters */}
      <AdminCard>
        <div
          style={{
            display: "flex",
            gap: "16px",
            flexWrap: "wrap",
            alignItems: "center",
          }}
        >
          <div style={{ position: "relative", flex: "1 1 300px" }}>
            <Search
              size={18}
              style={{
                position: "absolute",
                left: "12px",
                top: "50%",
                transform: "translateY(-50%)",
                color: "var(--color-text-secondary)",
              }}
            />
            <input
              type="text"
              placeholder="Search by driver name, phone, or ID..."
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              style={{
                width: "100%",
                padding: "10px 12px 10px 40px",
                border: "1px solid var(--color-border)",
                borderRadius: "8px",
                fontSize: "14px",
                backgroundColor: "var(--color-surface)",
                color: "var(--color-text)",
              }}
            />
          </div>

          <div style={{ display: "flex", gap: "8px", flexWrap: "wrap" }}>
            {["pending", "processing", "completed", "rejected", "all"].map(
              (status) => (
                <button
                  key={status}
                  onClick={() => setStatusFilter(status)}
                  style={{
                    padding: "8px 16px",
                    border: "1px solid var(--color-border)",
                    borderRadius: "8px",
                    fontSize: "14px",
                    fontWeight: statusFilter === status ? 600 : 400,
                    backgroundColor:
                      statusFilter === status
                        ? "var(--color-primary)"
                        : "var(--color-surface)",
                    color:
                      statusFilter === status
                        ? "var(--color-on-primary)"
                        : "var(--color-text)",
                    cursor: "pointer",
                    transition: "all 0.2s",
                    textTransform: "capitalize",
                  }}
                >
                  {status}
                </button>
              )
            )}
          </div>
        </div>
      </AdminCard>

      {/* Table */}
      {filteredRequests.length === 0 ? (
        <AdminEmptyState
          title="No payout requests"
          description={
            searchQuery
              ? "No requests match your search."
              : `No ${statusFilter === "all" ? "" : statusFilter + " "}requests found.`
          }
        />
      ) : (
        <AdminTable ariaLabel="Driver payout requests">
          <thead className="bg-[var(--color-background)] text-xs text-[var(--color-muted)] uppercase tracking-wider">
            <tr>
              <th className="px-4 py-3">Driver</th>
              <th className="px-4 py-3">ID</th>
              <th className="px-4 py-3">Amount</th>
              <th className="px-4 py-3">Fee</th>
              <th className="px-4 py-3">Net</th>
              <th className="px-4 py-3">Type</th>
              <th className="px-4 py-3">Wallet</th>
              <th className="px-4 py-3">Payment Method</th>
              <th className="px-4 py-3">Status</th>
              <th className="px-4 py-3">Requested</th>
              <th className="px-4 py-3 text-center">Actions</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-[var(--color-border)]">
            {filteredRequests.map((req) => (
              <tr key={req.id} className="hover:bg-[var(--color-primary-tint)]">
                <td className="px-4 py-3">
                  <div style={{ display: "flex", alignItems: "center", gap: "10px" }}>
                    <div
                      style={{
                        width: "36px",
                        height: "36px",
                        borderRadius: "50%",
                        backgroundColor: "var(--color-primary-light)",
                        display: "flex",
                        alignItems: "center",
                        justifyContent: "center",
                      }}
                    >
                      <User size={18} style={{ color: "var(--color-primary)" }} />
                    </div>
                    <div>
                      <div style={{ fontWeight: 600, fontSize: "14px" }}>{req.driverName}</div>
                      <div style={{ fontSize: "13px", color: "var(--color-text-secondary)", display: "flex", alignItems: "center", gap: "4px" }}>
                        <Phone size={12} /> {req.driverPhone}
                      </div>
                    </div>
                  </div>
                </td>
                <td className="px-4 py-3 font-mono text-[var(--color-text-secondary)]">
                  #{req.driverUserNumber ?? "N/A"}
                </td>
                <td className="px-4 py-3 font-semibold">{req.amountEgp.toLocaleString()} EGP</td>
                <td className="px-4 py-3" style={{ color: req.fee > 0 ? "var(--color-danger)" : "var(--color-text-secondary)" }}>
                  {req.fee > 0 ? `-${req.fee}` : "0"} EGP
                </td>
                <td className="px-4 py-3 font-semibold" style={{ color: "var(--color-secondary)" }}>
                  {(req.netAmount ?? req.amountEgp - (req.fee ?? 0)).toLocaleString()} EGP
                </td>
                <td className="px-4 py-3">
                  {req.isExpress ? (
                    <div style={{ display: "flex", alignItems: "center", gap: "6px", color: "var(--color-accent)" }}>
                      <Zap size={14} />
                      <span style={{ fontWeight: 600 }}>Express</span>
                    </div>
                  ) : (
                    <span style={{ color: "var(--color-text-secondary)" }}>Normal</span>
                  )}
                </td>
                <td className="px-4 py-3 font-semibold">{req.wallet.balanceEgp.toLocaleString()} EGP</td>
                <td className="px-4 py-3">
                  <div style={{ fontSize: "13px" }}>
                    <div style={{ fontWeight: 600, textTransform: "capitalize" }}>{req.paymentMethod.type}</div>
                    <div style={{ color: "var(--color-text-secondary)", marginTop: "2px" }}>
                      {req.paymentMethod.type === "instapay" && `📱 ${req.paymentMethod.details.phone || "N/A"}`}
                      {req.paymentMethod.type === "wallet" && `💳 ${req.paymentMethod.details.provider || "N/A"}`}
                      {req.paymentMethod.type === "bank" && `🏦 ${req.paymentMethod.details.bankName || "N/A"}`}
                    </div>
                  </div>
                </td>
                <td className="px-4 py-3">
                  <AdminStatusBadge status={req.status} />
                </td>
                <td className="px-4 py-3 text-[var(--color-text-secondary)]">
                  {formatDistanceToNow(new Date(req.requestedAt), { addSuffix: true })}
                </td>
                <td className="px-4 py-3">
                  {req.status === "pending" ? (
                    <AdminButton
                      variant="primary"
                      size="sm"
                      onClick={() => setProcessModalItem(req)}
                      style={{ width: "100%" }}
                    >
                      <CheckCircle size={14} />
                      Process
                    </AdminButton>
                  ) : req.status === "processing" ? (
                    <AdminButton variant="ghost" size="sm" disabled style={{ width: "100%" }}>
                      <Loader2 size={14} className="animate-spin" />
                      Processing
                    </AdminButton>
                  ) : (
                    <AdminButton
                      variant="ghost"
                      size="sm"
                      onClick={() => setProcessModalItem(req)}
                      style={{ width: "100%" }}
                    >
                      <Eye size={14} />
                      View
                    </AdminButton>
                  )}
                </td>
              </tr>
            ))}
          </tbody>
        </AdminTable>
      )}

      {/* Process Modal */}
      {processModalItem && (
        <div
          style={{
            position: "fixed",
            top: 0,
            left: 0,
            right: 0,
            bottom: 0,
            backgroundColor: "rgba(0,0,0,0.7)",
            display: "flex",
            alignItems: "center",
            justifyContent: "center",
            zIndex: 9999,
            padding: "20px",
          }}
          onClick={() => setProcessModalItem(null)}
        >
          <AdminCard
            onClick={(e) => e.stopPropagation()}
            style={{
              maxWidth: "600px",
              width: "100%",
              maxHeight: "90vh",
              overflow: "auto",
            }}
          >
            <div style={{ marginBottom: "24px" }}>
              <h3
                style={{
                  fontSize: "20px",
                  fontWeight: 700,
                  marginBottom: "8px",
                  display: "flex",
                  alignItems: "center",
                  gap: "10px",
                }}
              >
                <Banknote size={24} style={{ color: "var(--color-secondary)" }} />
                Process Payout
              </h3>
              <p style={{ fontSize: "14px", color: "var(--color-text-secondary)" }}>
                Confirm fund transfer for {processModalItem.driverName}
              </p>
            </div>

            <div style={{ display: "flex", flexDirection: "column", gap: "20px", marginBottom: "24px" }}>
              <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: "16px" }}>
                <InfoRow label="Driver" value={processModalItem.driverName} />
                <InfoRow label="ID" value={`#${processModalItem.driverUserNumber ?? "N/A"}`} />
                <InfoRow label="Phone" value={processModalItem.driverPhone} />
                <InfoRow label="Wallet Balance" value={`${processModalItem.wallet.balanceEgp.toLocaleString()} EGP`} />
                <InfoRow label="Amount" value={`${processModalItem.amountEgp.toLocaleString()} EGP`} />
                <InfoRow label="Fee" value={`${processModalItem.fee} EGP`} style={{ color: processModalItem.fee > 0 ? "var(--color-danger)" : undefined }} />
                <InfoRow label="Net Amount" value={`${processModalItem.netAmount.toLocaleString()} EGP`} style={{ fontWeight: 700, color: "var(--color-secondary)" }} />
                <InfoRow label="Type" value={processModalItem.isExpress ? "Express" : "Standard"} />
              </div>

              <div style={{ padding: "16px", backgroundColor: "var(--color-surface)", borderRadius: "8px", border: "1px solid var(--color-border)" }}>
                <div style={{ fontSize: "13px", fontWeight: 600, marginBottom: "8px" }}>
                  Payment Method
                </div>
                <div style={{ fontSize: "14px" }}>{formatPaymentMethod(processModalItem.paymentMethod)}</div>
                <div style={{ fontSize: "13px", color: "var(--color-text-secondary)", marginTop: "4px" }}>
                  {processModalItem.payoutDestination}
                </div>
              </div>

              <div>
                <label
                  htmlFor="adminNotes"
                  style={{ display: "block", fontSize: "14px", fontWeight: 600, marginBottom: "8px" }}
                >
                  Admin Notes (optional)
                </label>
                <textarea
                  id="adminNotes"
                  value={adminNotes}
                  onChange={(e) => setAdminNotes(e.target.value)}
                  placeholder="Add any notes about this transaction..."
                  rows={3}
                  style={{
                    width: "100%",
                    padding: "10px 12px",
                    border: "1px solid var(--color-border)",
                    borderRadius: "8px",
                    fontSize: "14px",
                    backgroundColor: "var(--color-surface)",
                    color: "var(--color-text)",
                    resize: "vertical",
                  }}
                />
              </div>
            </div>

            <div style={{ display: "flex", gap: "12px", justifyContent: "flex-end" }}>
              <button
                onClick={() => setProcessModalItem(null)}
                disabled={actionBusyId === processModalItem.id}
                style={{
                  padding: "10px 20px",
                  backgroundColor: "var(--color-surface)",
                  color: "var(--color-text)",
                  border: "1px solid var(--color-border)",
                  borderRadius: "8px",
                  fontSize: "14px",
                  fontWeight: 600,
                  cursor: actionBusyId === processModalItem.id ? "not-allowed" : "pointer",
                }}
              >
                Cancel
              </button>
              {processModalItem.status === "pending" && (
                <button
                  onClick={() => {
                    setRejectModalItem(processModalItem);
                    setProcessModalItem(null);
                  }}
                  disabled={actionBusyId === processModalItem.id}
                  style={{
                    padding: "10px 20px",
                    backgroundColor: "var(--color-danger)",
                    color: "#fff",
                    border: "none",
                    borderRadius: "8px",
                    fontSize: "14px",
                    fontWeight: 600,
                    cursor: actionBusyId === processModalItem.id ? "not-allowed" : "pointer",
                    opacity: actionBusyId === processModalItem.id ? 0.5 : 1,
                    display: "flex",
                    alignItems: "center",
                    gap: "8px",
                  }}
                >
                  <XCircle size={16} />
                  Reject
                </button>
              )}
              <button
                onClick={() => handleProcess(processModalItem)}
                disabled={actionBusyId === processModalItem.id || processModalItem.status !== "pending"}
                style={{
                  padding: "10px 20px",
                  backgroundColor: processModalItem.status !== "pending" ? "var(--color-surface)" : "var(--color-secondary)",
                  color: processModalItem.status !== "pending" ? "var(--color-text-secondary)" : "#fff",
                  border: processModalItem.status !== "pending" ? "1px solid var(--color-border)" : "none",
                  borderRadius: "8px",
                  fontSize: "14px",
                  fontWeight: 600,
                  cursor: actionBusyId === processModalItem.id || processModalItem.status !== "pending" ? "not-allowed" : "pointer",
                  opacity: actionBusyId === processModalItem.id ? 0.5 : 1,
                  display: "flex",
                  alignItems: "center",
                  gap: "8px",
                }}
              >
                {actionBusyId === processModalItem.id ? (
                  "Processing..."
                ) : (
                  <>
                    <CheckCircle2 size={16} />
                    {processModalItem.status !== "pending" ? "View Only" : "Confirm Transfer"}
                  </>
                )}
              </button>
            </div>
          </AdminCard>
        </div>
      )}

      {/* Reject Modal */}
      {rejectModalItem && (
        <div
          style={{
            position: "fixed",
            top: 0,
            left: 0,
            right: 0,
            bottom: 0,
            backgroundColor: "rgba(0,0,0,0.7)",
            display: "flex",
            alignItems: "center",
            justifyContent: "center",
            zIndex: 9999,
            padding: "20px",
          }}
          onClick={() => setRejectModalItem(null)}
        >
          <AdminCard
            onClick={(e) => e.stopPropagation()}
            style={{
              maxWidth: "500px",
              width: "100%",
            }}
          >
            <div style={{ marginBottom: "24px" }}>
              <h3
                style={{
                  fontSize: "20px",
                  fontWeight: 700,
                  marginBottom: "8px",
                  display: "flex",
                  alignItems: "center",
                  gap: "10px",
                  color: "var(--color-danger)",
                }}
              >
                <XCircle size={24} />
                Reject Withdrawal
              </h3>
              <p style={{ fontSize: "14px", color: "var(--color-text-secondary)" }}>
                Reject request from {rejectModalItem.driverName} for {rejectModalItem.amountEgp} EGP
              </p>
            </div>

            <div style={{ marginBottom: "24px" }}>
              <label
                htmlFor="rejectReason"
                style={{ display: "block", fontSize: "14px", fontWeight: 600, marginBottom: "8px" }}
              >
                Reason for rejection <span style={{ color: "var(--color-danger)" }}>*</span>
              </label>
              <textarea
                id="rejectReason"
                value={rejectReason}
                onChange={(e) => setRejectReason(e.target.value)}
                placeholder="Please provide a clear reason..."
                rows={4}
                style={{
                  width: "100%",
                  padding: "10px 12px",
                  border: "1px solid var(--color-border)",
                  borderRadius: "8px",
                  fontSize: "14px",
                  backgroundColor: "var(--color-surface)",
                  color: "var(--color-text)",
                  resize: "vertical",
                }}
              />
              <div style={{ fontSize: "12px", color: "var(--color-text-secondary)", marginTop: "4px" }}>
                Minimum 5 characters
              </div>
            </div>

            <div style={{ display: "flex", gap: "12px", justifyContent: "flex-end" }}>
              <button
                onClick={() => setRejectModalItem(null)}
                disabled={actionBusyId === rejectModalItem.id}
                style={{
                  padding: "10px 20px",
                  backgroundColor: "var(--color-surface)",
                  color: "var(--color-text)",
                  border: "1px solid var(--color-border)",
                  borderRadius: "8px",
                  fontSize: "14px",
                  fontWeight: 600,
                  cursor: actionBusyId === rejectModalItem.id ? "not-allowed" : "pointer",
                }}
              >
                Cancel
              </button>
              <button
                onClick={() => handleReject(rejectModalItem)}
                disabled={actionBusyId === rejectModalItem.id || rejectReason.length < 5}
                style={{
                  padding: "10px 20px",
                  backgroundColor: "var(--color-danger)",
                  color: "#fff",
                  border: "none",
                  borderRadius: "8px",
                  fontSize: "14px",
                  fontWeight: 600,
                  cursor:
                    actionBusyId === rejectModalItem.id || rejectReason.length < 5
                      ? "not-allowed"
                      : "pointer",
                  opacity:
                    actionBusyId === rejectModalItem.id || rejectReason.length < 5 ? 0.5 : 1,
                  display: "flex",
                  alignItems: "center",
                  gap: "8px",
                }}
              >
                {actionBusyId === rejectModalItem.id ? (
                  "Rejecting..."
                ) : (
                  <>
                    <XCircle size={16} />
                    Confirm Rejection
                  </>
                )}
              </button>
            </div>
          </AdminCard>
        </div>
      )}
    </div>
  );
}

function InfoRow({
  label,
  value,
  style,
}: {
  label: string;
  value: string;
  style?: React.CSSProperties;
}) {
  return (
    <div>
      <div style={{ fontSize: "12px", color: "var(--color-text-secondary)", marginBottom: "4px" }}>
        {label}
      </div>
      <div style={{ fontSize: "14px", fontWeight: 600, ...style }}>{value}</div>
    </div>
  );
}
