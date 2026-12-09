import { NextResponse } from "next/server";
import { exigirPermissao, PERFIS_VALIDOS, gerarPinUnico, enviarEmail, emailCliente, urlApp } from "../../../lib/authServidor";
import { createClient } from "@supabase/supabase-js";
const esc = (t) => String(t ?? "").replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]));
import { normalizarLogin, erroLogin, emailAuthDe } from "../../../lib/constantes";

const BANIDO = "876000h"; // ~100 anos = efetivamente desabilitado
const equipesValidas = (v) => Array.isArray(v) ? [...new Set(v.map((x) => String(x).trim()).filter(Boolean))] : undefined;

export async function POST(req) {
  const { admin, solicitante, resposta } = await exigirPermissao(req, "usuario.editar");
  if (resposta) return resposta;

  const body = await req.json().catch(() => ({}));

  // ---------- enviar o acesso (endereço, usuário e senha) por e-mail pelo SGO — igual aos clientes ----------
  // a senha não fica guardada: vem da tela que acabou de mostrá-la e é CONFERIDA no login antes de enviar
  if (body.acao === "enviar_credenciais") {
    const { data: u } = await admin.from("usuarios").select("id,nome,email,login,perfil").eq("id", body.id).maybeSingle();
    if (!u) return NextResponse.json({ error: "Usuário não encontrado." }, { status: 404 });
    if (u.perfil === "master" && solicitante.perfil !== "master") return NextResponse.json({ error: "Somente o Master pode enviar o acesso de outro Master." }, { status: 403 });
    if (!u.email || !/@/.test(u.email) || /@usuarios\.contric\.local$/i.test(u.email)) return NextResponse.json({ error: "Este usuário não tem e-mail cadastrado." }, { status: 400 });
    const login = u.login || u.email, senha = String(body.senha || "");
    const teste = createClient(process.env.NEXT_PUBLIC_SUPABASE_URL, process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY, { auth: { persistSession: false, autoRefreshToken: false } });
    const { error: errSenha } = senha ? await teste.auth.signInWithPassword({ email: emailAuthDe(login), password: senha }) : { error: true };
    if (errSenha) return NextResponse.json({ error: "A senha não confere com a atual do usuário. Defina uma nova senha e tente de novo." }, { status: 400 });
    await teste.auth.signOut();
    const link = `${urlApp() || new URL(req.url).origin}/login`;
    const texto = `Olá, ${u.nome}!\n\nSeu acesso ao SGO Contric está pronto.\n\nEndereço: ${link}\nUsuário: ${login}\nSenha: ${senha}\n\nRecomendamos trocar a senha no primeiro acesso.`;
    const html = emailCliente("Seu acesso ao SGO Contric", [`Olá, <strong>${esc(u.nome)}</strong>!`, "Seu acesso ao sistema de gestão de obras da Contric está pronto.",
      `<strong>Usuário:</strong> ${esc(login)}<br><strong>Senha:</strong> <span style="font-family:monospace;font-size:16px">${esc(senha)}</span>`, "Recomendamos trocar a senha no primeiro acesso."],
      { url: link, texto: "Acessar o sistema" }, "SGO Contric");
    const envio = await enviarEmail({ para: u.email, assunto: "Seu acesso ao SGO Contric", html, texto });
    await admin.from("logs_auditoria").insert({ usuario_id: solicitante.id, usuario_nome: solicitante.nome, acao: "Enviou acesso ao usuário por e-mail (SGO)", detalhe: `${u.nome} (${u.email}) · ${envio.enviado ? "enviado" : `NÃO enviado: ${envio.motivo}`}` });
    if (!envio.enviado) return NextResponse.json({ error: `O e-mail não foi enviado: ${envio.motivo}` }, { status: 400 });
    return NextResponse.json({ ok: true });
  }

  const { id, nome, perfil, funcao, novaSenha, tipoTerceiro, empresaTerceira, ativo } = body;
  const email = body.email === undefined || body.email === null ? body.email : String(body.email).trim().toLowerCase();

  if (!id) return NextResponse.json({ error: "id é obrigatório." }, { status: 400 });
  if (perfil !== undefined && !PERFIS_VALIDOS.includes(perfil)) {
    return NextResponse.json({ error: "Perfil inválido." }, { status: 400 });
  }
  if (novaSenha && String(novaSenha).length < 6) {
    return NextResponse.json({ error: "A senha precisa ter pelo menos 6 caracteres." }, { status: 400 });
  }

  // evita que o Master se tranque para fora do sistema sem querer
  if (id === solicitante.id) {
    if (ativo === false) return NextResponse.json({ error: "Você não pode desabilitar o seu próprio acesso." }, { status: 400 });
    if (perfil !== undefined && perfil !== "master") return NextResponse.json({ error: "Você não pode remover o seu próprio perfil de Master." }, { status: 400 });
  }

  const { data: atual, error: erroAtual } = await admin.from("usuarios").select("*").eq("id", id).single();
  if (erroAtual) return NextResponse.json({ error: "Usuário não encontrado." }, { status: 404 });

  // SEGURANÇA: só o Master mexe em contas de Master, promove alguém a Master ou muda perfis
  // (antes, qualquer usuário com "editar usuários" podia virar Master ou trocar a senha de um Master)
  if (solicitante.perfil !== "master") {
    if (atual.perfil === "master") return NextResponse.json({ error: "Somente o Master pode alterar a conta de outro Master." }, { status: 403 });
    if (perfil !== undefined && perfil !== atual.perfil) return NextResponse.json({ error: "Somente o Master pode mudar o perfil de um usuário." }, { status: 403 });
  }

  const ativoFinal = ativo !== undefined ? ativo : atual.ativo;

  // usuário de acesso (login): só o Master altera; usuários antigos têm o e-mail como login
  const loginAtual = normalizarLogin(atual.login || atual.email);
  const loginNovo = solicitante.perfil === "master" && body.login !== undefined && body.login !== null ? normalizarLogin(body.login) : loginAtual;
  const loginMudou = loginNovo !== loginAtual;
  if (loginMudou) {
    const erroL = erroLogin(loginNovo);
    if (erroL) return NextResponse.json({ error: erroL }, { status: 400 });
    const { data: outro } = await admin.from("usuarios").select("id").eq("login", loginNovo).neq("id", id).maybeSingle();
    if (outro) return NextResponse.json({ error: `O usuário "${loginNovo}" já existe.` }, { status: 400 });
  }

  const patch = {};
  if (nome !== undefined) {
    if (!String(nome).trim()) return NextResponse.json({ error: "Nome é obrigatório." }, { status: 400 });
    patch.nome = String(nome).trim();
  }
  if (funcao !== undefined) patch.funcao = funcao;
  if (ativo !== undefined) patch.ativo = ativo;

  // ---- se perfil/tipo de terceiro foram informados (edição completa, só Master faz isso) ----
  if (perfil !== undefined) {
    patch.perfil = perfil;
    patch.tipo_terceiro = perfil === "terceiro" ? (tipoTerceiro || "fixo") : null;
    patch.empresa_terceira = perfil === "terceiro" ? (empresaTerceira || null) : null;

    const vaiSerAvulso = perfil === "terceiro" && (tipoTerceiro || "fixo") === "avulso";
    let authUserId = atual.auth_user_id;

    if (vaiSerAvulso) {
      // não deve ter login — se tinha um (estava fixo/outro perfil), desabilita o login antigo
      if (authUserId) {
        await admin.auth.admin.updateUserById(authUserId, { ban_duration: BANIDO });
      }
      if (!atual.pin) patch.pin = await gerarPinUnico(admin);
      patch.email = null;
    } else {
      // precisa de login
      if (!authUserId) {
        // nunca teve login (era terceiro avulso) — cria agora
        if (erroLogin(loginNovo)) return NextResponse.json({ error: "Informe o usuário (login) ou o e-mail para esse perfil." }, { status: 400 });
        if (!novaSenha) return NextResponse.json({ error: "Defina uma senha para o novo login." }, { status: 400 });
        const { data, error } = await admin.auth.admin.createUser({ email: emailAuthDe(loginNovo), password: novaSenha, email_confirm: true });
        if (error) return NextResponse.json({ error: error.message }, { status: 400 });
        authUserId = data.user.id;
        patch.auth_user_id = authUserId;
      } else {
        // se voltou de "avulso" para um perfil com login, o login antigo estava bloqueado:
        // libera de novo (respeitando o status ativo/desabilitado)
        const updates = { ban_duration: ativoFinal ? "none" : BANIDO };
        // o e-mail do Supabase Auth acompanha o LOGIN (o e-mail de contato pode ser outro)
        if (loginMudou) updates.email = emailAuthDe(loginNovo);
        if (novaSenha) updates.password = novaSenha;
        const { error } = await admin.auth.admin.updateUserById(authUserId, updates);
        if (error) return NextResponse.json({ error: error.message }, { status: 400 });
      }
      if (email !== undefined) patch.email = email || null;
      patch.pin = null;
    }
  } else if (novaSenha && atual.auth_user_id) {
    // troca de senha isolada (sem mudar mais nada)
    const { error } = await admin.auth.admin.updateUserById(atual.auth_user_id, { password: novaSenha });
    if (error) return NextResponse.json({ error: error.message }, { status: 400 });
  }

  const { data: usuario, error } = await admin.from("usuarios").update(patch).eq("id", id).select().single();
  if (error) return NextResponse.json({ error: error.message }, { status: 400 });

  // se tem login, também bloqueia/libera o acesso de verdade, não só a flag no banco
  const ehAvulso = usuario.perfil === "terceiro" && usuario.tipo_terceiro === "avulso";
  if (usuario.auth_user_id && ativo !== undefined && !ehAvulso) {
    await admin.auth.admin.updateUserById(usuario.auth_user_id, {
      ban_duration: ativo ? "none" : BANIDO,
    });
  }

  // login em gravação separada (tolera a coluna ainda não existir)
  const ehAvulsoFinal = usuario.perfil === "terceiro" && usuario.tipo_terceiro === "avulso";
  if (!ehAvulsoFinal && usuario.auth_user_id && loginNovo && (loginMudou || !atual.login)) {
    const { error: erroLoginCol } = await admin.from("usuarios").update({ login: loginNovo }).eq("id", id);
    if (!erroLoginCol) usuario.login = loginNovo;
  }

  // equipes em gravação separada: se a coluna ainda não existir (script não rodado), não trava o resto
  const equipes = equipesValidas(body.equipes);
  if (equipes) {
    const { error: erroEquipes } = await admin.from("usuarios").update({ equipes }).eq("id", id);
    if (!erroEquipes) usuario.equipes = equipes;
  }

  if (novaSenha && usuario.auth_user_id) {
  }
  return NextResponse.json({ usuario });
}
