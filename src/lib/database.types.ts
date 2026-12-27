export type Json =
  | string
  | number
  | boolean
  | null
  | { [key: string]: Json | undefined }
  | Json[]

export type AccountType = "checking" | "savings" | "credit_card" | "brokerage" | "hsa" | "401k" | "roth_ira" | "ira"
export type AccountSyncMode = "auto" | "manual"
/** ISO 4217 code, e.g. "EUR". See lib/currencies.ts. */
export type AccountCurrency = string
export type GoalKind = "savings_rate" | "monthly_investing" | "custom" | "emergency_buffer" | "net_worth_target"
export type SplitwiseMatchType = "expense" | "payment"
export type CategoryKind = "income" | "expense" | "transfer" | "investment"
export type TripKind = "personal" | "business"

export type Database = {
  // Allows to automatically instantiate createClient with right options
  // instead of createClient<Database, { PostgrestVersion: 'XX' }>(URL, KEY)
  __InternalSupabase: {
    PostgrestVersion: "14.15"
  }
  graphql_public: {
    Tables: {
      [_ in never]: never
    }
    Views: {
      [_ in never]: never
    }
    Functions: {
      graphql: {
        Args: {
          extensions?: Json
          operationName?: string
          query?: string
          variables?: Json
        }
        Returns: Json
      }
    }
    Enums: {
      [_ in never]: never
    }
    CompositeTypes: {
      [_ in never]: never
    }
  }
  public: {
    Tables: {
      account_balance_snapshots: {
        Row: {
          account_id: string
          balance: number
          created_at: string
          id: string
          owner_id: string
          snapshot_date: string
        }
        ComputedFields: never
        Insert: {
          account_id: string
          balance: number
          created_at?: string
          id?: string
          owner_id?: string
          snapshot_date: string
        }
        Update: {
          account_id?: string
          balance?: number
          created_at?: string
          id?: string
          owner_id?: string
          snapshot_date?: string
        }
        Relationships: [
          {
            foreignKeyName: "account_balance_snapshots_account_id_fkey"
            columns: ["account_id"]
            isOneToOne: false
            referencedRelation: "accounts"
            referencedColumns: ["id"]
          },
        ]
      }
      accounts: {
        Row: {
          balance: number | null
          balance_updated_at: string | null
          created_at: string
          currency: AccountCurrency
          id: string
          institution: string | null
          is_active: boolean
          last4: string | null
          name: string
          native_balance: number | null
          owner_id: string
          simplefin_id: string | null
          sync_error: string | null
          sync_mode: AccountSyncMode
          type: AccountType
        }
        ComputedFields: never
        Insert: {
          balance?: number | null
          balance_updated_at?: string | null
          created_at?: string
          currency?: AccountCurrency
          id?: string
          institution?: string | null
          is_active?: boolean
          last4?: string | null
          name: string
          native_balance?: number | null
          owner_id?: string
          simplefin_id?: string | null
          sync_error?: string | null
          sync_mode?: AccountSyncMode
          type: AccountType
        }
        Update: {
          balance?: number | null
          balance_updated_at?: string | null
          created_at?: string
          currency?: AccountCurrency
          id?: string
          institution?: string | null
          is_active?: boolean
          last4?: string | null
          name?: string
          native_balance?: number | null
          owner_id?: string
          simplefin_id?: string | null
          sync_error?: string | null
          sync_mode?: AccountSyncMode
          type?: AccountType
        }
        Relationships: []
      }
      ai_insights: {
        Row: {
          content: Json
          generated_at: string
          id: string
          owner_id: string
        }
        ComputedFields: never
        Insert: {
          content: Json
          generated_at?: string
          id?: string
          owner_id?: string
        }
        Update: {
          content?: Json
          generated_at?: string
          id?: string
          owner_id?: string
        }
        Relationships: []
      }
      ai_investment_insights: {
        Row: {
          content: Json
          generated_at: string
          id: string
          owner_id: string
        }
        ComputedFields: never
        Insert: {
          content: Json
          generated_at?: string
          id?: string
          owner_id?: string
        }
        Update: {
          content?: Json
          generated_at?: string
          id?: string
          owner_id?: string
        }
        Relationships: []
      }
      budget_changes: {
        Row: {
          category_id: string
          changed_at: string
          id: string
          monthly_amount: number | null
          owner_id: string
        }
        ComputedFields: never
        Insert: {
          category_id: string
          changed_at?: string
          id?: string
          monthly_amount?: number | null
          owner_id?: string
        }
        Update: {
          category_id?: string
          changed_at?: string
          id?: string
          monthly_amount?: number | null
          owner_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "budget_changes_category_id_fkey"
            columns: ["category_id"]
            isOneToOne: false
            referencedRelation: "categories"
            referencedColumns: ["id"]
          },
        ]
      }
      budgets: {
        Row: {
          category_id: string
          id: string
          monthly_amount: number
          owner_id: string
          updated_at: string
        }
        ComputedFields: never
        Insert: {
          category_id: string
          id?: string
          monthly_amount: number
          owner_id?: string
          updated_at?: string
        }
        Update: {
          category_id?: string
          id?: string
          monthly_amount?: number
          owner_id?: string
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "budgets_category_id_fkey"
            columns: ["category_id"]
            isOneToOne: false
            referencedRelation: "categories"
            referencedColumns: ["id"]
          },
        ]
      }
      categories: {
        Row: {
          color_slot: number
          created_at: string
          excludes_from_cashflow: boolean
          id: string
          is_commitment: boolean
          is_irregular: boolean
          is_system: boolean
          kind: CategoryKind
          name: string
          owner_id: string
          trip_eligible: boolean
        }
        ComputedFields: never
        Insert: {
          color_slot?: number
          created_at?: string
          excludes_from_cashflow?: boolean
          id?: string
          is_commitment?: boolean
          is_irregular?: boolean
          is_system?: boolean
          kind?: CategoryKind
          name: string
          owner_id?: string
          trip_eligible?: boolean
        }
        Update: {
          color_slot?: number
          created_at?: string
          excludes_from_cashflow?: boolean
          id?: string
          is_commitment?: boolean
          is_irregular?: boolean
          is_system?: boolean
          kind?: CategoryKind
          name?: string
          owner_id?: string
          trip_eligible?: boolean
        }
        Relationships: []
      }
      category_match_words: {
        Row: {
          category_id: string
          created_at: string
          id: string
          owner_id: string
          word: string
        }
        ComputedFields: never
        Insert: {
          category_id: string
          created_at?: string
          id?: string
          owner_id?: string
          word: string
        }
        Update: {
          category_id?: string
          created_at?: string
          id?: string
          owner_id?: string
          word?: string
        }
        Relationships: [
          {
            foreignKeyName: "category_match_words_category_id_fkey"
            columns: ["category_id"]
            isOneToOne: false
            referencedRelation: "categories"
            referencedColumns: ["id"]
          },
        ]
      }
      category_rules: {
        Row: {
          account_id: string | null
          amount: number | null
          category_id: string
          created_at: string
          display_name: string | null
          id: string
          merchant: string
          owner_id: string
        }
        ComputedFields: never
        Insert: {
          account_id?: string | null
          amount?: number | null
          category_id: string
          created_at?: string
          display_name?: string | null
          id?: string
          merchant: string
          owner_id?: string
        }
        Update: {
          account_id?: string | null
          amount?: number | null
          category_id?: string
          created_at?: string
          display_name?: string | null
          id?: string
          merchant?: string
          owner_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "category_rules_account_id_fkey"
            columns: ["account_id"]
            isOneToOne: false
            referencedRelation: "accounts"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "category_rules_category_id_fkey"
            columns: ["category_id"]
            isOneToOne: false
            referencedRelation: "categories"
            referencedColumns: ["id"]
          },
        ]
      }
      scheduled_sessions: {
        Row: {
          created_at: string
          session_id: string
        }
        Insert: {
          created_at?: string
          session_id: string
        }
        Update: {
          created_at?: string
          session_id?: string
        }
        Relationships: []
      }
      app_owner: {
        Row: {
          created_at: string
          only_row: boolean
          owner_id: string
        }
        Insert: {
          created_at?: string
          only_row?: boolean
          owner_id: string
        }
        Update: {
          created_at?: string
          only_row?: boolean
          owner_id?: string
        }
        Relationships: []
      }
      cron_runs: {
        Row: {
          job: string
          owner_id: string
          ran_at: string
        }
        ComputedFields: never
        Insert: {
          job: string
          owner_id?: string
          ran_at?: string
        }
        Update: {
          job?: string
          owner_id?: string
          ran_at?: string
        }
        Relationships: []
      }
      family_commitments: {
        Row: {
          funded_amount: number
          id: string
          month: string
          owner_id: string
          target_amount: number
        }
        ComputedFields: never
        Insert: {
          funded_amount?: number
          id?: string
          month: string
          owner_id?: string
          target_amount: number
        }
        Update: {
          funded_amount?: number
          id?: string
          month?: string
          owner_id?: string
          target_amount?: number
        }
        Relationships: []
      }
      fx_rates: {
        Row: {
          created_at: string
          id: string
          pair: string
          rate: number
          rate_date: string
        }
        ComputedFields: never
        Insert: {
          created_at?: string
          id?: string
          pair: string
          rate: number
          rate_date: string
        }
        Update: {
          created_at?: string
          id?: string
          pair?: string
          rate?: number
          rate_date?: string
        }
        Relationships: []
      }
      goals: {
        Row: {
          id: string
          kind: GoalKind
          label: string
          owner_id: string
          suggested_value: number | null
          target_date: string | null
          target_value: number
          updated_at: string
        }
        ComputedFields: never
        Insert: {
          id?: string
          kind: GoalKind
          label: string
          owner_id?: string
          suggested_value?: number | null
          target_date?: string | null
          target_value: number
          updated_at?: string
        }
        Update: {
          id?: string
          kind?: GoalKind
          label?: string
          owner_id?: string
          suggested_value?: number | null
          target_date?: string | null
          target_value?: number
          updated_at?: string
        }
        Relationships: []
      }
      holdings: {
        Row: {
          account_id: string
          currency: string | null
          description: string | null
          id: string
          market_value: number | null
          owner_id: string
          purchase_price: number | null
          shares: number | null
          simplefin_holding_id: string
          symbol: string
          updated_at: string
        }
        ComputedFields: never
        Insert: {
          account_id: string
          currency?: string | null
          description?: string | null
          id?: string
          market_value?: number | null
          owner_id?: string
          purchase_price?: number | null
          shares?: number | null
          simplefin_holding_id: string
          symbol: string
          updated_at?: string
        }
        Update: {
          account_id?: string
          currency?: string | null
          description?: string | null
          id?: string
          market_value?: number | null
          owner_id?: string
          purchase_price?: number | null
          shares?: number | null
          simplefin_holding_id?: string
          symbol?: string
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "holdings_account_id_fkey"
            columns: ["account_id"]
            isOneToOne: false
            referencedRelation: "accounts"
            referencedColumns: ["id"]
          },
        ]
      }
      manual_splitwise_balances: {
        Row: {
          owed_to_you: number
          owner_id: string
          updated_at: string
          you_owe: number
        }
        ComputedFields: never
        Insert: {
          owed_to_you?: number
          owner_id?: string
          updated_at?: string
          you_owe?: number
        }
        Update: {
          owed_to_you?: number
          owner_id?: string
          updated_at?: string
          you_owe?: number
        }
        Relationships: []
      }
      net_worth_projection_snapshots: {
        Row: {
          created_at: string
          horizon_label: string
          id: string
          owner_id: string
          projected_value: number
          rate_pct: number
          snapshot_month: string
        }
        ComputedFields: never
        Insert: {
          created_at?: string
          horizon_label: string
          id?: string
          owner_id?: string
          projected_value: number
          rate_pct: number
          snapshot_month: string
        }
        Update: {
          created_at?: string
          horizon_label?: string
          id?: string
          owner_id?: string
          projected_value?: number
          rate_pct?: number
          snapshot_month?: string
        }
        Relationships: []
      }
      spend_suggestions: {
        Row: {
          category_id: string | null
          created_at: string
          detail: string
          id: string
          owner_id: string
          suggested_target: number | null
          title: string
        }
        ComputedFields: never
        Insert: {
          category_id?: string | null
          created_at?: string
          detail: string
          id?: string
          owner_id?: string
          suggested_target?: number | null
          title: string
        }
        Update: {
          category_id?: string | null
          created_at?: string
          detail?: string
          id?: string
          owner_id?: string
          suggested_target?: number | null
          title?: string
        }
        Relationships: [
          {
            foreignKeyName: "spend_suggestions_category_id_fkey"
            columns: ["category_id"]
            isOneToOne: false
            referencedRelation: "categories"
            referencedColumns: ["id"]
          },
        ]
      }
      splitwise_balance_snapshots: {
        Row: {
          created_at: string
          id: string
          net_balance: number
          owner_id: string
          snapshot_date: string
        }
        ComputedFields: never
        Insert: {
          created_at?: string
          id?: string
          net_balance: number
          owner_id?: string
          snapshot_date: string
        }
        Update: {
          created_at?: string
          id?: string
          net_balance?: number
          owner_id?: string
          snapshot_date?: string
        }
        Relationships: []
      }
      splitwise_category_map: {
        Row: {
          category_id: string
          created_at: string
          id: string
          owner_id: string
          splitwise_category_name: string
        }
        ComputedFields: never
        Insert: {
          category_id: string
          created_at?: string
          id?: string
          owner_id?: string
          splitwise_category_name: string
        }
        Update: {
          category_id?: string
          created_at?: string
          id?: string
          owner_id?: string
          splitwise_category_name?: string
        }
        Relationships: [
          {
            foreignKeyName: "splitwise_category_map_category_id_fkey"
            columns: ["category_id"]
            isOneToOne: false
            referencedRelation: "categories"
            referencedColumns: ["id"]
          },
        ]
      }
      splitwise_entries: {
        Row: {
          category_name: string | null
          cost: number
          counterparty_names: string[]
          currency_code: string
          date: string
          deleted: boolean
          description: string
          group_id: number | null
          id: string
          is_refund: boolean | null
          my_owed_share: number
          my_paid_share: number
          owner_id: string
          payment: boolean
          splitwise_id: number
          synced_at: string
          updated_at: string | null
        }
        ComputedFields: never
        Insert: {
          category_name?: string | null
          cost: number
          counterparty_names?: string[]
          currency_code: string
          date: string
          deleted?: boolean
          description: string
          group_id?: number | null
          id?: string
          is_refund?: never
          my_owed_share?: number
          my_paid_share?: number
          owner_id?: string
          payment?: boolean
          splitwise_id: number
          synced_at?: string
          updated_at?: string | null
        }
        Update: {
          category_name?: string | null
          cost?: number
          counterparty_names?: string[]
          currency_code?: string
          date?: string
          deleted?: boolean
          description?: string
          group_id?: number | null
          id?: string
          is_refund?: never
          my_owed_share?: number
          my_paid_share?: number
          owner_id?: string
          payment?: boolean
          splitwise_id?: number
          synced_at?: string
          updated_at?: string | null
        }
        Relationships: []
      }
      splitwise_match_suggestions: {
        Row: {
          counterparty: string | null
          created_at: string
          id: string
          match_type: SplitwiseMatchType
          owner_id: string
          score: number | null
          splitwise_amount: number
          splitwise_date: string
          splitwise_description: string
          splitwise_id: number
          status: string
          transaction_id: string
        }
        ComputedFields: never
        Insert: {
          counterparty?: string | null
          created_at?: string
          id?: string
          match_type: SplitwiseMatchType
          owner_id?: string
          score?: number | null
          splitwise_amount: number
          splitwise_date: string
          splitwise_description: string
          splitwise_id: number
          status?: string
          transaction_id: string
        }
        Update: {
          counterparty?: string | null
          created_at?: string
          id?: string
          match_type?: SplitwiseMatchType
          owner_id?: string
          score?: number | null
          splitwise_amount?: number
          splitwise_date?: string
          splitwise_description?: string
          splitwise_id?: number
          status?: string
          transaction_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "splitwise_match_suggestions_transaction_id_fkey"
            columns: ["transaction_id"]
            isOneToOne: false
            referencedRelation: "transactions"
            referencedColumns: ["id"]
          },
        ]
      }
      statement_profiles: {
        Row: {
          account_id: string
          amount_sign: string
          id: string
          kind: string
          last_used_at: string
          mapping: Json | null
          owner_id: string
          sheet_name: string | null
          signature: string
        }
        ComputedFields: never
        Insert: {
          account_id: string
          amount_sign?: string
          id?: string
          kind: string
          last_used_at?: string
          mapping?: Json | null
          owner_id?: string
          sheet_name?: string | null
          signature: string
        }
        Update: {
          account_id?: string
          amount_sign?: string
          id?: string
          kind?: string
          last_used_at?: string
          mapping?: Json | null
          owner_id?: string
          sheet_name?: string | null
          signature?: string
        }
        Relationships: [
          {
            foreignKeyName: "statement_profiles_account_id_fkey"
            columns: ["account_id"]
            isOneToOne: false
            referencedRelation: "accounts"
            referencedColumns: ["id"]
          },
        ]
      }
      ticker_price_history: {
        Row: {
          close: number
          created_at: string
          id: string
          price_date: string
          symbol: string
        }
        ComputedFields: never
        Insert: {
          close: number
          created_at?: string
          id?: string
          price_date: string
          symbol: string
        }
        Update: {
          close?: number
          created_at?: string
          id?: string
          price_date?: string
          symbol?: string
        }
        Relationships: []
      }
      transaction_amortizations: {
        Row: {
          created_at: string
          months: number
          owner_id: string
          transaction_id: string
        }
        ComputedFields: never
        Insert: {
          created_at?: string
          months: number
          owner_id?: string
          transaction_id: string
        }
        Update: {
          created_at?: string
          months?: number
          owner_id?: string
          transaction_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "transaction_amortizations_transaction_id_fkey"
            columns: ["transaction_id"]
            isOneToOne: true
            referencedRelation: "transactions"
            referencedColumns: ["id"]
          },
        ]
      }
      transactions: {
        Row: {
          account_id: string | null
          amount: number
          category_id: string | null
          category_source: string
          created_at: string
          display_name: string | null
          effective_date: string | null
          flow: string | null
          flow_reason: string | null
          flow_review: boolean
          flow_source: string
          id: string
          is_pending: boolean
          is_reimbursable: boolean
          is_transfer: boolean | null
          linked_transaction_id: string | null
          merchant: string
          note: string | null
          owner_id: string
          posted_date: string
          source: string
          source_ref: string | null
          split_total_amount: number | null
          splitwise_total: number | null
          transfer_partner_id: string | null
        }
        ComputedFields: never
        Insert: {
          account_id?: string | null
          amount: number
          category_id?: string | null
          category_source?: string
          created_at?: string
          display_name?: string | null
          effective_date?: string | null
          flow?: string | null
          flow_reason?: string | null
          flow_review?: boolean
          flow_source?: string
          id?: string
          is_pending?: boolean
          is_reimbursable?: boolean
          is_transfer?: never
          linked_transaction_id?: string | null
          merchant: string
          note?: string | null
          owner_id?: string
          posted_date: string
          source: string
          source_ref?: string | null
          split_total_amount?: number | null
          splitwise_total?: number | null
          transfer_partner_id?: string | null
        }
        Update: {
          account_id?: string | null
          amount?: number
          category_id?: string | null
          category_source?: string
          created_at?: string
          display_name?: string | null
          effective_date?: string | null
          flow?: string | null
          flow_reason?: string | null
          flow_review?: boolean
          flow_source?: string
          id?: string
          is_pending?: boolean
          is_reimbursable?: boolean
          is_transfer?: never
          linked_transaction_id?: string | null
          merchant?: string
          note?: string | null
          owner_id?: string
          posted_date?: string
          source?: string
          source_ref?: string | null
          split_total_amount?: number | null
          splitwise_total?: number | null
          transfer_partner_id?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "transactions_account_id_fkey"
            columns: ["account_id"]
            isOneToOne: false
            referencedRelation: "accounts"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "transactions_category_id_fkey"
            columns: ["category_id"]
            isOneToOne: false
            referencedRelation: "categories"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "transactions_linked_transaction_id_fkey"
            columns: ["linked_transaction_id"]
            isOneToOne: false
            referencedRelation: "transactions"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "transactions_transfer_partner_id_fkey"
            columns: ["transfer_partner_id"]
            isOneToOne: false
            referencedRelation: "transactions"
            referencedColumns: ["id"]
          },
        ]
      }
      trip_transactions: {
        Row: {
          created_at: string
          owner_id: string
          reimbursable: boolean
          source: string
          status: string
          transaction_id: string
          trip_id: string
        }
        ComputedFields: never
        Insert: {
          created_at?: string
          owner_id?: string
          reimbursable?: boolean
          source: string
          status?: string
          transaction_id: string
          trip_id: string
        }
        Update: {
          created_at?: string
          owner_id?: string
          reimbursable?: boolean
          source?: string
          status?: string
          transaction_id?: string
          trip_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "trip_transactions_transaction_id_fkey"
            columns: ["transaction_id"]
            isOneToOne: false
            referencedRelation: "transactions"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "trip_transactions_trip_id_fkey"
            columns: ["trip_id"]
            isOneToOne: false
            referencedRelation: "trips"
            referencedColumns: ["id"]
          },
        ]
      }
      trips: {
        Row: {
          created_at: string
          end_date: string
          id: string
          kind: TripKind
          name: string
          owner_id: string
          people: string[]
          start_date: string
        }
        ComputedFields: never
        Insert: {
          created_at?: string
          end_date: string
          id?: string
          kind?: TripKind
          name: string
          owner_id?: string
          people?: string[]
          start_date: string
        }
        Update: {
          created_at?: string
          end_date?: string
          id?: string
          kind?: TripKind
          name?: string
          owner_id?: string
          people?: string[]
          start_date?: string
        }
        Relationships: []
      }
      user_credentials: {
        Row: {
          ciphertext: string
          created_at: string
          id: string
          last_verified_at: string | null
          owner_id: string
          provider: Database["public"]["Enums"]["credential_provider"]
          updated_at: string
        }
        ComputedFields: never
        Insert: {
          ciphertext: string
          created_at?: string
          id?: string
          last_verified_at?: string | null
          owner_id?: string
          provider: Database["public"]["Enums"]["credential_provider"]
          updated_at?: string
        }
        Update: {
          ciphertext?: string
          created_at?: string
          id?: string
          last_verified_at?: string | null
          owner_id?: string
          provider?: Database["public"]["Enums"]["credential_provider"]
          updated_at?: string
        }
        Relationships: []
      }
    }
    Views: {
      [_ in never]: never
    }
    Functions: {
      account_flow_class: { Args: { p_type: string }; Returns: string }
      latest_migration: { Args: Record<PropertyKey, never>; Returns: string | null }
      needs_second_step: { Args: Record<PropertyKey, never>; Returns: boolean }
      apply_category_rules: {
        Args: Record<PropertyKey, never>
        Returns: number
      }
      apply_known_vendor_patterns: {
        Args: Record<PropertyKey, never>
        Returns: number
      }
      apply_trip_auto_assignment: {
        Args: Record<PropertyKey, never>
        Returns: number
      }
      classify_flows: { Args: Record<PropertyKey, never>; Returns: number }
      confirm_splitwise_match: {
        Args: { p_suggestion_id: string }
        Returns: undefined
      }
      filter_transactions: {
        Args: {
          p_account_id?: string | null
          p_account_type?: string | null
          p_category_id?: string | null
          p_date_from?: string | null
          p_date_to?: string | null
          p_limit?: number
          p_offset?: number
          p_search?: string | null
          p_source?: string | null
          p_splitwise_only?: boolean
          p_transfer?: string | null
          p_uncategorized?: boolean
        }
        Returns: {
          id: string
          total_count: number
        }[]
      }
      filter_transactions_v2: {
        Args: {
          p_account_id?: string | null
          p_account_type?: string | null
          p_category_id?: string | null
          p_date_from?: string | null
          p_date_to?: string | null
          p_limit?: number
          p_offset?: number
          p_search?: string | null
          p_show_investment?: boolean
          p_splitwise_only?: boolean
          p_uncategorized?: boolean
          p_view?: string
        }
        Returns: {
          hidden_investment_count: number
          id: string | null
          total_count: number
        }[]
      }
      filter_transactions_totals: {
        Args: {
          p_account_id?: string | null
          p_account_type?: string | null
          p_category_id?: string | null
          p_date_from?: string | null
          p_date_to?: string | null
          p_search?: string | null
          p_show_investment?: boolean
          p_splitwise_only?: boolean
          p_uncategorized?: boolean
          p_view?: string
        }
        Returns: {
          income: number
          matched: number
          spent: number
        }[]
      }
      is_card_payment_text: { Args: { p_text: string }; Returns: boolean }
      known_vendor_patterns: {
        Args: Record<PropertyKey, never>
        Returns: {
          category_name: string
          ord: number
          pattern: string
        }[]
      }
      map_splitwise_category: {
        Args: { p_category_name: string }
        Returns: string
      }
      mark_transaction_split: {
        Args: {
          p_category_id?: string | null
          p_share_amount: number
          p_transaction_id: string
        }
        Returns: string
      }
      pair_transfers: { Args: Record<PropertyKey, never>; Returns: number }
      refresh_transaction_flows: {
        Args: Record<PropertyKey, never>
        Returns: number
      }
      refresh_trip_reimbursable: {
        Args: { p_ids: string[] }
        Returns: undefined
      }
      reject_splitwise_match: {
        Args: { p_suggestion_id: string }
        Returns: undefined
      }
      remove_transaction_split: {
        Args: { p_transaction_id: string }
        Returns: undefined
      }
      seed_default_categories: {
        Args: { p_owner_id: string }
        Returns: undefined
      }
      set_splitwise_category_mapping: {
        Args: {
          p_category_id: string
          p_retroactive?: boolean
          p_splitwise_category_name: string
        }
        Returns: number
      }
      show_limit: { Args: Record<PropertyKey, never>; Returns: number }
      show_trgm: { Args: { "": string }; Returns: string[] }
      suggest_splitwise_expense_matches: {
        Args: Record<PropertyKey, never>
        Returns: number
      }
      suggest_splitwise_payment_matches: {
        Args: Record<PropertyKey, never>
        Returns: number
      }
      sync_splitwise_expenses: {
        Args: Record<PropertyKey, never>
        Returns: number
      }
      transfer_pair_candidates: {
        Args: Record<PropertyKey, never>
        Returns: {
          gap: number
          in_id: string
          out_id: string
        }[]
      }
      transfer_text_hint: { Args: { p_text: string }; Returns: string }
      update_transaction_split: {
        Args: {
          p_category_id?: string | null
          p_share_amount: number
          p_transaction_id: string
        }
        Returns: undefined
      }
    }
    Enums: {
      credential_provider: "simplefin" | "splitwise" | "anthropic" | "alphavantage"
    }
    CompositeTypes: {
      [_ in never]: never
    }
  }
}

type DatabaseWithoutInternals = Omit<Database, "__InternalSupabase">

type DefaultSchema = DatabaseWithoutInternals[Extract<keyof Database, "public">]

export type Tables<
  DefaultSchemaTableNameOrOptions extends
    | keyof (DefaultSchema["Tables"] & DefaultSchema["Views"])
    | { schema: keyof DatabaseWithoutInternals },
  TableName extends (DefaultSchemaTableNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals
  }
    ? keyof (DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"] &
        DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Views"])
    : never) = never,
> = DefaultSchemaTableNameOrOptions extends {
  schema: keyof DatabaseWithoutInternals
}
  ? (DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"] &
      DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Views"])[TableName] extends {
      Row: infer R
    }
    ? R
    : never
  : DefaultSchemaTableNameOrOptions extends keyof (DefaultSchema["Tables"] &
        DefaultSchema["Views"])
    ? (DefaultSchema["Tables"] &
        DefaultSchema["Views"])[DefaultSchemaTableNameOrOptions] extends {
        Row: infer R
      }
      ? R
      : never
    : never

export type TablesInsert<
  DefaultSchemaTableNameOrOptions extends
    | keyof DefaultSchema["Tables"]
    | { schema: keyof DatabaseWithoutInternals },
  TableName extends (DefaultSchemaTableNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals
  }
    ? keyof DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"]
    : never) = never,
> = DefaultSchemaTableNameOrOptions extends {
  schema: keyof DatabaseWithoutInternals
}
  ? DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"][TableName] extends {
      Insert: infer I
    }
    ? I
    : never
  : DefaultSchemaTableNameOrOptions extends keyof DefaultSchema["Tables"]
    ? DefaultSchema["Tables"][DefaultSchemaTableNameOrOptions] extends {
        Insert: infer I
      }
      ? I
      : never
    : never

export type TablesUpdate<
  DefaultSchemaTableNameOrOptions extends
    | keyof DefaultSchema["Tables"]
    | { schema: keyof DatabaseWithoutInternals },
  TableName extends (DefaultSchemaTableNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals
  }
    ? keyof DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"]
    : never) = never,
> = DefaultSchemaTableNameOrOptions extends {
  schema: keyof DatabaseWithoutInternals
}
  ? DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"][TableName] extends {
      Update: infer U
    }
    ? U
    : never
  : DefaultSchemaTableNameOrOptions extends keyof DefaultSchema["Tables"]
    ? DefaultSchema["Tables"][DefaultSchemaTableNameOrOptions] extends {
        Update: infer U
      }
      ? U
      : never
    : never

export type Enums<
  DefaultSchemaEnumNameOrOptions extends
    | keyof DefaultSchema["Enums"]
    | { schema: keyof DatabaseWithoutInternals },
  EnumName extends (DefaultSchemaEnumNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals
  }
    ? keyof DatabaseWithoutInternals[DefaultSchemaEnumNameOrOptions["schema"]]["Enums"]
    : never) = never,
> = DefaultSchemaEnumNameOrOptions extends {
  schema: keyof DatabaseWithoutInternals
}
  ? DatabaseWithoutInternals[DefaultSchemaEnumNameOrOptions["schema"]]["Enums"][EnumName]
  : DefaultSchemaEnumNameOrOptions extends keyof DefaultSchema["Enums"]
    ? DefaultSchema["Enums"][DefaultSchemaEnumNameOrOptions]
    : never

export type CompositeTypes<
  PublicCompositeTypeNameOrOptions extends
    | keyof DefaultSchema["CompositeTypes"]
    | { schema: keyof DatabaseWithoutInternals },
  CompositeTypeName extends (PublicCompositeTypeNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals
  }
    ? keyof DatabaseWithoutInternals[PublicCompositeTypeNameOrOptions["schema"]]["CompositeTypes"]
    : never) = never,
> = PublicCompositeTypeNameOrOptions extends {
  schema: keyof DatabaseWithoutInternals
}
  ? DatabaseWithoutInternals[PublicCompositeTypeNameOrOptions["schema"]]["CompositeTypes"][CompositeTypeName]
  : PublicCompositeTypeNameOrOptions extends keyof DefaultSchema["CompositeTypes"]
    ? DefaultSchema["CompositeTypes"][PublicCompositeTypeNameOrOptions]
    : never

export const Constants = {
  graphql_public: {
    Enums: {},
  },
  public: {
    Enums: {
      credential_provider: ["simplefin", "splitwise", "anthropic", "alphavantage"],
    },
  },
} as const
