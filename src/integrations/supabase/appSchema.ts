import type { Database, Json } from "./types";

export type AccountingAccountType = "asset" | "liability" | "equity" | "revenue" | "expense";
export type AccountingNormalBalance = "debit" | "credit";

export type AccountingChartAccount = {
  id: string;
  company_id: string;
  account_code: string;
  account_name: string;
  account_type: AccountingAccountType;
  account_subtype: string | null;
  normal_balance: AccountingNormalBalance;
  parent_account_id: string | null;
  is_control_account: boolean;
  allow_manual_posting: boolean;
  is_active: boolean;
  description: string | null;
  created_at: string;
  updated_at: string;
};

// Frontend-only additions from deployed contracts and checked-in migrations;
// generated types and the existing authenticated client remain unchanged.
export type AppDatabase = Omit<Database, "public"> & {
  public: Omit<Database["public"], "Functions" | "Tables"> & {
    Tables: Omit<Database["public"]["Tables"], "customers" | "products" | "invoices" | "invoice_lines" | "accounting_chart_of_accounts"> & {
      customers: Database["public"]["Tables"]["customers"] & {
        Row: Database["public"]["Tables"]["customers"]["Row"] & {
          notes: string | null;
        };
        Insert: Database["public"]["Tables"]["customers"]["Insert"] & {
          notes?: string | null;
        };
        Update: Database["public"]["Tables"]["customers"]["Update"] & {
          notes?: string | null;
        };
      };
      products: Database["public"]["Tables"]["products"] & {
        Row: Database["public"]["Tables"]["products"]["Row"] & {
          description: string | null;
        };
        Insert: Database["public"]["Tables"]["products"]["Insert"] & {
          description?: string | null;
        };
        Update: Database["public"]["Tables"]["products"]["Update"] & {
          description?: string | null;
        };
      };
      invoices: Database["public"]["Tables"]["invoices"] & {
        Row: Database["public"]["Tables"]["invoices"]["Row"] & {
          discount_total: number;
          document_uuid: string | null;
          original_invoice_id: string | null;
        };
        Insert: Database["public"]["Tables"]["invoices"]["Insert"] & {
          discount_total?: number;
          document_uuid?: string | null;
          original_invoice_id?: string | null;
        };
        Update: Database["public"]["Tables"]["invoices"]["Update"] & {
          discount_total?: number;
          document_uuid?: string | null;
          original_invoice_id?: string | null;
        };
      };
      invoice_lines: Database["public"]["Tables"]["invoice_lines"] & {
        Row: Database["public"]["Tables"]["invoice_lines"]["Row"] & {
          line_uuid: string | null;
        };
        Insert: Database["public"]["Tables"]["invoice_lines"]["Insert"] & {
          line_uuid?: string | null;
        };
        Update: Database["public"]["Tables"]["invoice_lines"]["Update"] & {
          line_uuid?: string | null;
        };
      };
      accounting_chart_of_accounts: {
        Row: AccountingChartAccount;
        Insert: never;
        Update: never;
        Relationships: [];
      };
    };
    Functions: Database["public"]["Functions"] & {
      update_invoice_atomic: {
        Args: { p_invoice_id: string; p_company_id: string; p_header: Json; p_lines: Json };
        Returns: Json;
      };
      accounting_create_account: {
        Args: {
          p_company_id: string;
          p_account_code: string;
          p_account_name: string;
          p_account_type: string;
          p_normal_balance: string;
          p_account_subtype?: string | null;
          p_parent_account_id?: string | null;
          p_is_control_account?: boolean;
          p_allow_manual_posting?: boolean;
          p_description?: string | null;
        };
        Returns: string;
      };
      accounting_update_account: {
        Args: {
          p_company_id: string;
          p_account_id: string;
          p_account_name: string;
          p_account_subtype?: string | null;
          p_parent_account_id?: string | null;
          p_is_control_account?: boolean;
          p_allow_manual_posting?: boolean;
          p_description?: string | null;
          p_is_active?: boolean;
        };
        Returns: undefined;
      };
    };
  };
};