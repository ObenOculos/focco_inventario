export type Json =
  | string
  | number
  | boolean
  | null
  | { [key: string]: Json | undefined }
  | Json[]

export type Database = {
  // Allows to automatically instantiate createClient with right options
  // instead of createClient<Database, { PostgrestVersion: 'XX' }>(URL, KEY)
  __InternalSupabase: {
    PostgrestVersion: "13.0.5"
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
      atividades_ti: {
        Row: {
          concluida_em: string | null
          contexto: Json | null
          created_at: string
          criado_por: string
          descricao: string
          id: string
          origem: string
          resposta: string | null
          situacao: string
          tela: string | null
          titulo: string
          updated_at: string
        }
        ComputedFields: never
        Insert: {
          concluida_em?: string | null
          contexto?: Json | null
          created_at?: string
          criado_por?: string
          descricao?: string
          id?: string
          origem?: string
          resposta?: string | null
          situacao?: string
          tela?: string | null
          titulo: string
          updated_at?: string
        }
        Update: {
          concluida_em?: string | null
          contexto?: Json | null
          created_at?: string
          criado_por?: string
          descricao?: string
          id?: string
          origem?: string
          resposta?: string | null
          situacao?: string
          tela?: string | null
          titulo?: string
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "atividades_ti_criado_por_fkey"
            columns: ["criado_por"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
        ]
      }
      codigos_correcao: {
        Row: {
          cod_auxiliar_correto: string
          cod_errado: string
          created_at: string | null
          id: string
        }
        ComputedFields: never
        Insert: {
          cod_auxiliar_correto: string
          cod_errado: string
          created_at?: string | null
          id?: string
        }
        Update: {
          cod_auxiliar_correto?: string
          cod_errado?: string
          created_at?: string | null
          id?: string
        }
        Relationships: []
      }
      extratos_mala: {
        Row: {
          ate: string
          codigo_vendedor: string
          conteudo: NonNullable<Json>
          created_at: string
          criado_por: string
          de: string
          id: string
          titulo: string
        }
        ComputedFields: never
        Insert: {
          ate: string
          codigo_vendedor: string
          conteudo: NonNullable<Json>
          created_at?: string
          criado_por?: string
          de: string
          id?: string
          titulo: string
        }
        Update: {
          ate?: string
          codigo_vendedor?: string
          conteudo?: NonNullable<Json>
          created_at?: string
          criado_por?: string
          de?: string
          id?: string
          titulo?: string
        }
        Relationships: [
          {
            foreignKeyName: "extratos_mala_criado_por_fkey"
            columns: ["criado_por"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
        ]
      }
      inventarios: {
        Row: {
          codigo_vendedor: string
          created_at: string
          data_inventario: string
          id: string
          observacoes: string | null
          observacoes_gerente: string | null
          status: Database["public"]["Enums"]["inventory_status"]
          updated_at: string
          user_id: string
        }
        ComputedFields: never
        Insert: {
          codigo_vendedor: string
          created_at?: string
          data_inventario?: string
          id?: string
          observacoes?: string | null
          observacoes_gerente?: string | null
          status?: Database["public"]["Enums"]["inventory_status"]
          updated_at?: string
          user_id: string
        }
        Update: {
          codigo_vendedor?: string
          created_at?: string
          data_inventario?: string
          id?: string
          observacoes?: string | null
          observacoes_gerente?: string | null
          status?: Database["public"]["Enums"]["inventory_status"]
          updated_at?: string
          user_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "inventarios_user_id_fkey"
            columns: ["user_id"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
        ]
      }
      itens_inventario: {
        Row: {
          codigo_auxiliar: string
          created_at: string
          id: string
          inventario_id: string
          nome_produto: string | null
          quantidade_anterior: number | null
          quantidade_fisica: number
        }
        ComputedFields: never
        Insert: {
          codigo_auxiliar: string
          created_at?: string
          id?: string
          inventario_id: string
          nome_produto?: string | null
          quantidade_anterior?: number | null
          quantidade_fisica?: number
        }
        Update: {
          codigo_auxiliar?: string
          created_at?: string
          id?: string
          inventario_id?: string
          nome_produto?: string | null
          quantidade_anterior?: number | null
          quantidade_fisica?: number
        }
        Relationships: [
          {
            foreignKeyName: "itens_inventario_inventario_id_fkey"
            columns: ["inventario_id"]
            isOneToOne: false
            referencedRelation: "inventarios"
            referencedColumns: ["id"]
          },
        ]
      }
      pedidos_considerados: {
        Row: {
          considerado_por: string
          created_at: string
          empresa: number
          pedido: number
        }
        ComputedFields: never
        Insert: {
          considerado_por?: string
          created_at?: string
          empresa: number
          pedido: number
        }
        Update: {
          considerado_por?: string
          created_at?: string
          empresa?: number
          pedido?: number
        }
        Relationships: [
          {
            foreignKeyName: "pedidos_considerados_considerado_por_fkey"
            columns: ["considerado_por"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
        ]
      }
      produtos: {
        Row: {
          ativo: boolean
          codigo_auxiliar: string
          codigo_produto: string
          cor: string
          cor_nome: string | null
          created_at: string
          grupo: string | null
          id: string
          marca: string | null
          modelo: string
          nome_produto: string
          sincronizado_em: string | null
          subtipo: string | null
          tipo: string | null
          updated_at: string
          valor_produto: number | null
          valor_remessa: number | null
        }
        ComputedFields: never
        Insert: {
          ativo?: boolean
          codigo_auxiliar: string
          codigo_produto: string
          cor: string
          cor_nome?: string | null
          created_at?: string
          grupo?: string | null
          id?: string
          marca?: string | null
          modelo: string
          nome_produto: string
          sincronizado_em?: string | null
          subtipo?: string | null
          tipo?: string | null
          updated_at?: string
          valor_produto?: number | null
          valor_remessa?: number | null
        }
        Update: {
          ativo?: boolean
          codigo_auxiliar?: string
          codigo_produto?: string
          cor?: string
          cor_nome?: string | null
          created_at?: string
          grupo?: string | null
          id?: string
          marca?: string | null
          modelo?: string
          nome_produto?: string
          sincronizado_em?: string | null
          subtipo?: string | null
          tipo?: string | null
          updated_at?: string
          valor_produto?: number | null
          valor_remessa?: number | null
        }
        Relationships: []
      }
      produtos_sincronizacao: {
        Row: {
          ativo: boolean
          codigo_auxiliar: string
          codigo_produto: string
          cor: string
          cor_nome: string | null
          grupo: string | null
          marca: string | null
          modelo: string
          nome_produto: string
          sincronizacao_id: string
          subtipo: string | null
          tipo: string | null
          valor_produto: number | null
          valor_remessa: number | null
        }
        ComputedFields: never
        Insert: {
          ativo?: boolean
          codigo_auxiliar: string
          codigo_produto: string
          cor: string
          cor_nome?: string | null
          grupo?: string | null
          marca?: string | null
          modelo: string
          nome_produto: string
          sincronizacao_id: string
          subtipo?: string | null
          tipo?: string | null
          valor_produto?: number | null
          valor_remessa?: number | null
        }
        Update: {
          ativo?: boolean
          codigo_auxiliar?: string
          codigo_produto?: string
          cor?: string
          cor_nome?: string | null
          grupo?: string | null
          marca?: string | null
          modelo?: string
          nome_produto?: string
          sincronizacao_id?: string
          subtipo?: string | null
          tipo?: string | null
          valor_produto?: number | null
          valor_remessa?: number | null
        }
        Relationships: []
      }
      profiles: {
        Row: {
          ativo: boolean
          codigo_vendedor: string | null
          created_at: string
          email: string
          id: string
          nome: string
          role: Database["public"]["Enums"]["user_role"]
          telefone: string | null
          updated_at: string
        }
        ComputedFields: never
        Insert: {
          ativo?: boolean
          codigo_vendedor?: string | null
          created_at?: string
          email: string
          id: string
          nome: string
          role?: Database["public"]["Enums"]["user_role"]
          telefone?: string | null
          updated_at?: string
        }
        Update: {
          ativo?: boolean
          codigo_vendedor?: string | null
          created_at?: string
          email?: string
          id?: string
          nome?: string
          role?: Database["public"]["Enums"]["user_role"]
          telefone?: string | null
          updated_at?: string
        }
        Relationships: []
      }
      promocao_itens: {
        Row: {
          atualizado_por: string
          cor: string
          created_at: string
          custo_unitario: number
          id: string
          local: string
          local_id: string
          marca: string
          preco: number | null
          preco_tabela: number | null
          quantidade: number | null
          referencia: string
          saldo: number
          updated_at: string
        }
        ComputedFields: never
        Insert: {
          atualizado_por?: string
          cor?: string
          created_at?: string
          custo_unitario: number
          id: string
          local: string
          local_id: string
          marca?: string
          preco?: number | null
          preco_tabela?: number | null
          quantidade?: number | null
          referencia: string
          saldo: number
          updated_at?: string
        }
        Update: {
          atualizado_por?: string
          cor?: string
          created_at?: string
          custo_unitario?: number
          id?: string
          local?: string
          local_id?: string
          marca?: string
          preco?: number | null
          preco_tabela?: number | null
          quantidade?: number | null
          referencia?: string
          saldo?: number
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "promocao_itens_atualizado_por_fkey"
            columns: ["atualizado_por"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
        ]
      }
    }
    Views: {
      [_ in never]: never
    }
    Functions: {
      atualizar_valores_produtos: { Args: { p_updates: Json }; Returns: number }
      categorias_produtos: {
        Args: Record<PropertyKey, never>
        Returns: {
          grupo: string
          marca: string
          subtipo: string
          tipo: string
          total: number
        }[]
      }
      comparar_dois_inventarios: {
        Args: {
          p_inventario_a: string
          p_inventario_b: string
          p_limit?: number
          p_offset?: number
        }
        Returns: {
          codigo_auxiliar: string
          diferenca: number
          grupo: string
          marca: string
          nome_produto: string
          presente_em_a: boolean
          presente_em_b: boolean
          quantidade_a: number
          quantidade_b: number
          subtipo: string
          tipo: string
          valor_unitario: number
        }[]
      }
      concluir_sincronizacao_produtos: {
        Args: { p_sincronizacao_id: string }
        Returns: Json
      }
      enviar_lote_produtos: {
        Args: { p_produtos: Json; p_sincronizacao_id: string }
        Returns: number
      }
      estoque_inventariado: {
        Args: Record<PropertyKey, never>
        Returns: {
          codigo_auxiliar: string
          codigo_produto: string
          codigo_vendedor: string
          cor: string
          data_inventario: string
          grupo: string
          inventario_id: string
          marca: string
          nome_produto: string
          nome_vendedor: string
          quantidade: number
          subtipo: string
          tipo: string
          valor: number
        }[]
      }
      get_user_codigo_vendedor: { Args: { user_id: string }; Returns: string }
      get_user_role: {
        Args: { user_id: string }
        Returns: Database["public"]["Enums"]["user_role"]
      }
      iniciar_sincronizacao_produtos: {
        Args: Record<PropertyKey, never>
        Returns: string
      }
      juntar_inventarios: {
        Args: { p_inventario_destino: string; p_inventarios_origem: string[] }
        Returns: {
          absorvidos: number
          destino_id: string
          total_produtos: number
          total_unidades: number
        }[]
      }
      previa_sincronizacao_produtos: {
        Args: { p_sincronizacao_id: string }
        Returns: Json
      }
      salvar_inventario: {
        Args: {
          p_inventario_id: string
          p_items: Json
          p_observacoes: string
          p_status?: Database["public"]["Enums"]["inventory_status"]
        }
        Returns: string
      }
    }
    Enums: {
      inventory_status: "pendente" | "aprovado" | "revisao" | "baixado"
      user_role: "vendedor" | "gerente"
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
      inventory_status: ["pendente", "aprovado", "revisao", "baixado"],
      user_role: ["vendedor", "gerente"],
    },
  },
} as const
