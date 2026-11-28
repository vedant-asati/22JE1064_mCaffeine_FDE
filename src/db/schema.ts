import { sql } from "drizzle-orm";
import {
  bigint,
  boolean,
  check,
  date,
  integer,
  numeric,
  pgTable,
  text,
  timestamp,
  uniqueIndex,
  uuid,
} from "drizzle-orm/pg-core";

export const PO_STATUSES = ["DRAFT", "SUBMITTED", "APPROVED", "REJECTED"] as const;
export type PoStatus = (typeof PO_STATUSES)[number];

export const USER_ROLES = ["CREATOR", "APPROVER", "ADMIN"] as const;
export type UserRole = (typeof USER_ROLES)[number];

export const EXTRACTION_METHODS = [
  "text_layer",
  "manual",
  "ocr_tesseract",
  "ocr_gemini",
] as const;
export type ExtractionMethod = (typeof EXTRACTION_METHODS)[number];

export const PO_ACTIONS = [
  "CREATED",
  "EDITED",
  "SUBMITTED",
  "RESUBMITTED",
  "APPROVED",
  "REJECTED",
] as const;
export type PoAction = (typeof PO_ACTIONS)[number];

export const users = pgTable("users", {
  id: uuid("id").defaultRandom().primaryKey(),
  username: text("username").notNull().unique(),
  email: text("email").notNull().unique(),
  passwordHash: text("password_hash").notNull(),
  roles: text("roles").array().notNull(),
  displayName: text("display_name").notNull(),
  createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
});

export const purchaseOrders = pgTable(
  "purchase_orders",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    poNumber: text("po_number").notNull(),
    poDate: date("po_date", { mode: "string" }).notNull(),
    vendorName: text("vendor_name").notNull(),
    documentTotalPaise: bigint("document_total_paise", { mode: "number" }).notNull(),
    calculatedTotalPaise: bigint("calculated_total_paise", { mode: "number" }).notNull(),
    totalsMatch: boolean("totals_match"),
    extractionMethod: text("extraction_method").notNull().default("manual"),
    status: text("status").notNull().default("DRAFT"),
    creatorId: uuid("creator_id")
      .notNull()
      .references(() => users.id),
    pdfStoragePath: text("pdf_storage_path").notNull(),
    pdfOriginalName: text("pdf_original_name").notNull(),
    pdfSha256: text("pdf_sha256"),
    rejectionReason: text("rejection_reason"),
    createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [
    uniqueIndex("purchase_orders_po_number_norm_uidx").on(
      sql`UPPER(TRIM(${table.poNumber}))`
    ),
    uniqueIndex("purchase_orders_pdf_sha256_uidx").on(table.pdfSha256),
    check(
      "purchase_orders_status_chk",
      sql`${table.status} IN ('DRAFT', 'SUBMITTED', 'APPROVED', 'REJECTED')`
    ),
  ]
);

export const poLineItems = pgTable(
  "po_line_items",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    poId: uuid("po_id")
      .notNull()
      .references(() => purchaseOrders.id, { onDelete: "cascade" }),
    lineOrder: integer("line_order").notNull(),
    sku: text("sku").notNull(),
    description: text("description").notNull(),
    quantity: numeric("quantity", { precision: 12, scale: 3 }).notNull(),
    unitPricePaise: bigint("unit_price_paise", { mode: "number" }).notNull(),
    lineTotalPaise: bigint("line_total_paise", { mode: "number" }).notNull(),
  },
  (table) => [
    check("po_line_items_qty_pos_chk", sql`${table.quantity} > 0`),
    check("po_line_items_price_pos_chk", sql`${table.unitPricePaise} > 0`),
    check("po_line_items_total_nonneg_chk", sql`${table.lineTotalPaise} >= 0`),
  ]
);

export const poDocumentVersions = pgTable("po_document_versions", {
  id: uuid("id").defaultRandom().primaryKey(),
  poId: uuid("po_id")
    .notNull()
    .references(() => purchaseOrders.id, { onDelete: "cascade" }),
  versionNumber: integer("version_number").notNull(),
  pdfStoragePath: text("pdf_storage_path").notNull(),
  pdfOriginalName: text("pdf_original_name").notNull(),
  pdfSha256: text("pdf_sha256").notNull(),
  uploadedById: uuid("uploaded_by_id")
    .notNull()
    .references(() => users.id),
  uploadedByUsername: text("uploaded_by_username").notNull(),
  note: text("note"),
  createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
});

export const poActionHistory = pgTable("po_action_history", {
  id: uuid("id").defaultRandom().primaryKey(),
  poId: uuid("po_id")
    .notNull()
    .references(() => purchaseOrders.id, { onDelete: "cascade" }),
  actorId: uuid("actor_id")
    .notNull()
    .references(() => users.id),
  actorUsername: text("actor_username").notNull(),
  action: text("action").notNull(),
  fromStatus: text("from_status"),
  toStatus: text("to_status").notNull(),
  remark: text("remark"),
  createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
});

export const appSettings = pgTable("app_settings", {
  key: text("key").primaryKey(),
  value: text("value").notNull(),
  updatedBy: uuid("updated_by").references(() => users.id),
  updatedAt: timestamp("updated_at", { withTimezone: true }).defaultNow().notNull(),
});
