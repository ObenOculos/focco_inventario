import { createClient } from 'https://esm.sh/@supabase/supabase-js@2.86.0';
import { z } from 'https://esm.sh/zod@3.23.8';
import { corsHeaders } from '../_shared/cors.ts';

// Formulário manda campo em branco como `''`, e `.optional()` só aceita `undefined`:
// sem isto, `''` cai no `min()` do campo e o cadastro sem telefone vira 400.
const opcional = <T extends z.ZodTypeAny>(schema: T) =>
  z.preprocess((v) => (typeof v === 'string' && v.trim() === '' ? undefined : v), schema.optional());

// Final dos logins de quem não tem email. `.local` não existe na internet: ninguém pode
// registrar o domínio e receber um link de senha. Repetido em src/pages/Vendedores.tsx.
const DOMINIO_SEM_EMAIL = '@optistock.local';

// Schema rigoroso de validação
const CriarVendedorSchema = z.object({
  email: z
    .string()
    .trim()
    .toLowerCase()
    .min(5)
    .max(254)
    .email('Email inválido')
    .regex(/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/, 'Formato de email inválido'),
  nome: z.string().trim().min(2).max(150),
  codigo_vendedor: opcional(z.string().trim().min(1).max(50)),
  telefone: opcional(z.string().trim().min(6).max(30)),
  // Vem preenchida só no cadastro sem email. 72 é o limite do bcrypt.
  senha: z.string().min(6, 'A senha precisa de pelo menos 6 caracteres').max(72).optional(),
}).refine((d) => !!d.senha || !d.email.endsWith(DOMINIO_SEM_EMAIL), {
  path: ['senha'],
  message: 'Vendedor sem email precisa de uma senha',
});

type CriarVendedorRequest = z.infer<typeof CriarVendedorSchema>;

interface CriarVendedorResponse {
  success: boolean;
  message: string;
  user_id: string;
}

/**
 * Edge Function para criar novo vendedor
 *
 * Esta função:
 * 1. Valida permissões do usuário (apenas gerentes)
 * 2. Valida dados de entrada obrigatórios
 * 3. Cria usuário no Supabase Auth
 * 4. Cria perfil na tabela profiles
 * 5. Envia email de redefinição de senha (menos quando a senha já veio no cadastro)
 * 6. Rollback automático em caso de falha
 *
 * @param email - Email do vendedor (obrigatório)
 * @param nome - Nome do vendedor (obrigatório)
 * @param codigo_vendedor - Código identificador (opcional)
 * @param telefone - Telefone de contato (opcional)
 * @param senha - Senha inicial (obrigatória para login @optistock.local)
 * @returns Status da criação e ID do usuário criado
 */

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') {
    return new Response(null, { headers: corsHeaders });
  }

  try {
    // Validação com zod
    let parsedBody: CriarVendedorRequest;
    try {
      const raw = await req.json();
      const result = CriarVendedorSchema.safeParse(raw);
      if (!result.success) {
        return new Response(
          JSON.stringify({
            error: 'Dados inválidos',
            details: result.error.flatten().fieldErrors,
          }),
          { status: 400, headers: { ...corsHeaders, 'Content-Type': 'application/json' } }
        );
      }
      parsedBody = result.data;
    } catch {
      return new Response(JSON.stringify({ error: 'JSON inválido' }), {
        status: 400,
        headers: { ...corsHeaders, 'Content-Type': 'application/json' },
      });
    }
    const { email, nome, codigo_vendedor, telefone, senha } = parsedBody;

    // Cliente admin do Supabase
    const supabaseAdmin = createClient(
      Deno.env.get('SUPABASE_URL') ?? '',
      Deno.env.get('SUPABASE_SERVICE_ROLE_KEY') ?? '',
      {
        auth: {
          autoRefreshToken: false,
          persistSession: false,
        },
      }
    );

    // Verificar se o usuário que está fazendo a requisição é gerente
    const authHeader = req.headers.get('Authorization');
    if (!authHeader || !authHeader.startsWith('Bearer ')) {
      return new Response(JSON.stringify({ error: 'Token de autorização ausente ou inválido' }), {
        status: 401,
        headers: { ...corsHeaders, 'Content-Type': 'application/json' },
      });
    }

    const token = authHeader.replace('Bearer ', '');
    const {
      data: { user },
      error: authError,
    } = await supabaseAdmin.auth.getUser(token);

    if (authError || !user) {
      return new Response(JSON.stringify({ error: 'Token de autorização inválido' }), {
        status: 401,
        headers: { ...corsHeaders, 'Content-Type': 'application/json' },
      });
    }

    // Verificar perfil do usuário
    const { data: profile, error: profileError } = await supabaseAdmin
      .from('profiles')
      .select('role')
      .eq('id', user.id)
      .single();

    if (profileError) {
      console.error('Erro ao buscar perfil:', profileError);
      return new Response(JSON.stringify({ error: 'Erro ao verificar permissões do usuário' }), {
        status: 500,
        headers: { ...corsHeaders, 'Content-Type': 'application/json' },
      });
    }

    if (!profile || profile.role !== 'gerente') {
      return new Response(JSON.stringify({ error: 'Apenas gerentes podem criar vendedores' }), {
        status: 403,
        headers: { ...corsHeaders, 'Content-Type': 'application/json' },
      });
    }

    // Verificar se já existe um usuário com este email
    const { data: existingUser } = await supabaseAdmin.auth.admin.listUsers();
    const emailExists = existingUser.users.some((user) => user.email === email.toLowerCase());

    if (emailExists) {
      return new Response(
        JSON.stringify({ error: 'Já existe um usuário cadastrado com este email' }),
        { status: 409, headers: { ...corsHeaders, 'Content-Type': 'application/json' } }
      );
    }

    // Verificar se o código do vendedor já está em uso (se fornecido)
    if (codigo_vendedor) {
      const { data: existingProfile } = await supabaseAdmin
        .from('profiles')
        .select('id')
        .eq('codigo_vendedor', codigo_vendedor)
        .single();

      if (existingProfile) {
        return new Response(JSON.stringify({ error: 'Este código de vendedor já está em uso' }), {
          status: 409,
          headers: { ...corsHeaders, 'Content-Type': 'application/json' },
        });
      }
    }

    // Criar usuário no Auth
    const { data: newUser, error: createError } = await supabaseAdmin.auth.admin.createUser({
      email: email.toLowerCase(),
      ...(senha ? { password: senha } : {}),
      email_confirm: true, // Email já confirmado
      user_metadata: {
        nome: nome.trim(),
        codigo_vendedor,
        telefone,
      },
    });

    if (createError) {
      console.error('Erro ao criar usuário:', createError);
      return new Response(
        JSON.stringify({ error: `Erro ao criar usuário: ${createError.message}` }),
        { status: 400, headers: { ...corsHeaders, 'Content-Type': 'application/json' } }
      );
    }

    if (!newUser.user) {
      return new Response(JSON.stringify({ error: 'Falha ao criar usuário - resposta vazia' }), {
        status: 500,
        headers: { ...corsHeaders, 'Content-Type': 'application/json' },
      });
    }

    // Upsert, não insert: o trigger `on_auth_user_created` (handle_new_user) já cria a
    // linha em profiles no createUser acima, e um insert com o mesmo id batia na chave
    // primária — todo cadastro caía no rollback com "Erro ao criar perfil".
    const { error: insertProfileError } = await supabaseAdmin.from('profiles').upsert(
      {
        id: newUser.user.id,
        email,
        nome,
        codigo_vendedor: codigo_vendedor ?? null,
        telefone: telefone ?? null,
        role: 'vendedor',
        ativo: true,
      },
      { onConflict: 'id' }
    );

    if (insertProfileError) {
      console.error('Erro ao criar perfil:', insertProfileError);
      // Deletar usuário do auth se falhar ao criar perfil
      await supabaseAdmin.auth.admin.deleteUser(newUser.user.id);

      // A causa vai junto: o endpoint é só de gerente, e sem ela o 500 era cego.
      return new Response(
        JSON.stringify({ error: `Erro ao criar perfil do vendedor: ${insertProfileError.message}` }),
        {
          status: 500,
          headers: { ...corsHeaders, 'Content-Type': 'application/json' },
        }
      );
    }

    // Com a senha já definida não há o que enviar — e no login sem email a mensagem voltaria.
    if (senha) {
      const response: CriarVendedorResponse = {
        success: true,
        message: 'Vendedor criado com sucesso.',
        user_id: newUser.user.id,
      };
      return new Response(JSON.stringify(response), {
        headers: { ...corsHeaders, 'Content-Type': 'application/json' },
      });
    }

    // Enviar email de redefinição de senha
    const origin =
      req.headers.get('origin') || req.headers.get('referer')?.split('/').slice(0, 3).join('/');
    const redirectTo = origin ? `${origin}/auth` : undefined;

    const { error: resetError } = await supabaseAdmin.auth.resetPasswordForEmail(
      email.toLowerCase(),
      {
        redirectTo,
      }
    );

    if (resetError) {
      console.error('Erro ao enviar email de redefinição:', resetError);
      // Não falhar a operação por causa do email, apenas logar
    }

    const response: CriarVendedorResponse = {
      success: true,
      message: resetError
        ? 'Vendedor criado com sucesso. Não foi possível enviar o email de definição de senha.'
        : 'Vendedor criado com sucesso. Um email foi enviado para definir a senha.',
      user_id: newUser.user.id,
    };

    return new Response(JSON.stringify(response), {
      headers: { ...corsHeaders, 'Content-Type': 'application/json' },
    });
  } catch (error) {
    console.error('Erro inesperado:', error);

    const errorMessage = error instanceof Error ? error.message : 'Erro desconhecido no servidor';

    return new Response(
      JSON.stringify({
        error: errorMessage,
        timestamp: new Date().toISOString(),
      }),
      { status: 500, headers: { ...corsHeaders, 'Content-Type': 'application/json' } }
    );
  }
});
