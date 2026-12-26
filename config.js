// config.js — preencha com os dados do SEU projeto Supabase (Project Settings > API / Data API).
// A chave abaixo é a PÚBLICA ("anon" ou "publishable", começa com eyJ... ou sb_publishable_...). Pode ficar no
// GitHub: quem protege os dados é a RLS do banco. NUNCA cole aqui a chave "service_role" / "secret".
export const SUPABASE_URL = 'https://rzumyzwseocomgmzatwr.supabase.co';        // ex.: 'https://abcdefghijklmnop.supabase.co'
export const SUPABASE_ANON_KEY = 'sb_publishable_KHyy80BpY0ZWWptKFLL_tA_BO665vcW';   // ex.: 'sb_publishable_...' ou 'eyJhbGciOi...'
export const SITE_URL = 'https://ribeirovilela91.github.io/crm-avm/';            // opcional: endereço do site (ex.: 'https://usuario.github.io/crm-avm/'); vazio = página atual
export const CONSULTAR_CNPJ_AO_SALVAR = true; // empresa nova: consulta BrasilAPI/Minha Receita e preenche sozinha
