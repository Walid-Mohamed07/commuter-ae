import { Schema, model, models, Types, type InferSchemaType } from "mongoose";

const WithdrawalRequestSchema = new Schema(
  {
    driverId: {
      type: Types.ObjectId,
      ref: "User",
      required: true,
      index: true,
    },
    amountEgp: {
      type: Number,
      required: true,
      min: 1,
    },
    fee: {
      type: Number,
      default: 0,
      min: 0,
    },
    netAmount: {
      type: Number,
      required: true,
      min: 1,
    },
    isExpress: {
      type: Boolean,
      default: false,
    },
    status: {
      type: String,
      required: true,
      enum: ["pending", "processing", "completed", "rejected", "cancelled"],
      default: "pending",
      index: true,
    },
    paymentMethod: {
      type: {
        type: String,
        enum: ["instapay", "wallet", "bank"],
        required: true,
      },
      details: {
        type: Schema.Types.Mixed,
        required: true,
      },
    },
    payoutMethod: {
      type: String,
      enum: ["mobile_wallet", "bank"],
      required: true,
    },
    payoutDestination: {
      type: String,
      required: true,
    },
    rejectionReason: {
      type: String,
      default: null,
    },
    processedBy: {
      type: Types.ObjectId,
      ref: "User",
      default: null,
    },
    receiptUrl: {
      type: String,
      default: null,
    },
    adminNotes: {
      type: String,
      default: null,
    },
    resolvedBy: {
      type: Types.ObjectId,
      ref: "User",
      default: null,
    },
    requestedAt: {
      type: Date,
      default: Date.now,
      required: true,
    },
    processedAt: {
      type: Date,
      default: null,
    },
    resolvedAt: {
      type: Date,
      default: null,
    },
  },
  { timestamps: true },
);

WithdrawalRequestSchema.index({ driverId: 1, status: 1, createdAt: -1 });
WithdrawalRequestSchema.index({ status: 1, createdAt: -1 });

export type WithdrawalRequestDoc = InferSchemaType<typeof WithdrawalRequestSchema>;
export const WithdrawalRequest =
  models.WithdrawalRequest || model("WithdrawalRequest", WithdrawalRequestSchema);
