import { NextResponse } from "next/server";
import crypto from "crypto";
import { identificar, rotaSegura, permissoesDe, supabaseAdmin } from "../../../lib/authServidor";
import { PRAZOS } from "../../../lib/constantes";

export const dynamic = "force-dynamic"; // nunca guardar respostas em cache

// Configurações estruturais — SOMENTE Master. Tudo vai para a Auditoria.
const CHAVES = ["equipes", "funcoes", "categorias_ocorrencia", "tipos_recurso", "unidades", "classificacoes_doc", "prazos", "feriados_extras", "status_etapa", "status_pi", "jornada", "alertas", "modelo_email"];
const ROTULO = {
  equipes: "Equipes", funcoes: "Funções", categorias_ocorrencia: "Categorias de ocorrência", tipos_recurso: "Tipos de recurso",
  unidades: "Modos de apropriação", classificacoes_doc: "Classificações de documentos", prazos: "Prazos de alerta",
  feriados_extras: "Feriados adicionais", status_etapa: "Status das etapas", status_pi: "Status dos PIs",
  jornada: "Jornada (intervalo de almoço)",
  alertas: "Alertas por e-mail",
  modelo_email: "Modelo de e-mail (equipe)",
};
const erroTabelaModelo = (e) => NextResponse.json({ error: /configuracoes/.test(e.message) ? "Rode o script configuracoes.sql no Supabase." : e.message }, { status: 400 });
const ausente = (e) => /does not exist|could not find|schema cache/i.test(e?.message || "");

// modelo de cronograma: { id, nome, descricao, etapas: [{ nome, dias?, subs?: [{ nome, dias }] }] }
function limparModelo(m) {
  const txt = (s, n) => String(s || "").trim().slice(0, n);
  const dias = (d) => Math.max(1, Math.min(365, Math.round(Number(d) || 1)));
  const etapas = (Array.isArray(m?.etapas) ? m.etapas : []).slice(0, 40).map((e) => {
    const subs = (Array.isArray(e.subs) ? e.subs : []).slice(0, 40).map((s) => ({ nome: txt(s.nome, 70), dias: dias(s.dias) })).filter((s) => s.nome);
    return subs.length ? { nome: txt(e.nome, 70), subs } : { nome: txt(e.nome, 70), dias: dias(e.dias) };
  }).filter((e) => e.nome);
  return { id: txt(m?.id, 60) || `m${Date.now()}`, nome: txt(m?.nome, 80), descricao: txt(m?.descricao, 240), etapas };
}

// ======================= JARVIS PÚBLICO (link aberto, somente leitura) =======================
// configuracoes.jarvis_publico = { ativo, id, vista, por, em }. `vista` = configuração da tela do Master no momento em que
// gerou o link (PIs, indicadores, ordem, tamanhos, visual); só muda ao gerar outro link. O código do link NÃO fica no banco (a tabela é lida por qualquer
// pessoa logada, inclusive clientes): é calculado aqui a partir do id + a chave do servidor. Novo id = link novo.
const CHAVE_JARVIS = "jarvis_publico";
const codigoJarvis = (id) => crypto.createHmac("sha256", process.env.SUPABASE_SERVICE_ROLE_KEY).update(`jarvis-publico:${id}`).digest("base64url").slice(0, 32);
const codigoConfere = (a, b) => { const x = Buffer.from(String(a)), y = Buffer.from(String(b)); return x.length === y.length && crypto.timingSafeEqual(x, y); };

const IND_PUBLICOS = ["avanco", "ritmo", "ontem", "atrasadas"]; // material e horas nunca vão para o link
function limparVista(v) {
  const ids = (l) => [...new Set((Array.isArray(l) ? l : []).map(String).filter((x) => /^[\w-]{1,64}$/.test(x)))].slice(0, 2000);
  const pis = ids(v?.pis), tamanhos = {}, num = (n, a, b) => (Number.isFinite(n) ? { v: Math.max(a, Math.min(b, Math.round(n))) } : null);
  pis.forEach((id) => { const t = v?.tamanhos?.[id], w = num(t?.w, 2, 12), h = num(t?.h, 80, 900); if (w || h) tamanhos[id] = { ...(w && { w: w.v }), ...(h && { h: h.v }) }; });
  return { pis, ordem: ids(v?.ordem).filter((id) => pis.includes(id)), tamanhos, indicadores: IND_PUBLICOS.filter((k) => (v?.indicadores || []).includes(k)),
    porTela: num(v?.porTela, 1, 50)?.v || 40, tema: v?.tema === "escuro" ? "escuro" : "claro", graficos: v?.graficos === true };
}

async function lerTudo(montar) {
  const saida = [];
  for (let p = 0; p < 100; p++) {
    const { data, error } = await montar().range(p * 1000, p * 1000 + 999);
    if (error) throw new Error(error.message);
    saida.push(...(data || []));
    if (!data || data.length < 1000) break;
  }
  return saida;
}

// Só o que a tela pública usa: os PIs gravados no link (e as obras deles), etapas e CONTAGENS. Não vão: valores em R$, custos,
// material, horas, nomes de responsáveis, documentos nem textos de RDO/ocorrência.
async function dadosJarvisPublico(admin, vista) {
  const opcional = (p) => p.catch(() => []); // tabela que o banco ainda não tem não derruba a tela
  const [todosPis, todasEtapas, rdos, ocs, horas, solic, deps, cfg] = await Promise.all([
    lerTudo(() => admin.from("pis").select("*").order("id")),
    lerTudo(() => admin.from("etapas").select("*").order("id")),
    opcional(lerTudo(() => admin.from("rdos").select("id,pi_id").eq("status", "pendente").order("id"))),
    opcional(lerTudo(() => admin.from("ocorrencias").select("id,pi_id,rdo_id").eq("status", "pendente").order("id"))),
    opcional(lerTudo(() => admin.from("apontamentos_horas").select("id,pi_id,entrada,saida").eq("status", "pendente").order("id"))),
    opcional(lerTudo(() => admin.from("solicitacoes_alteracao_cronograma").select("id,etapa_id,status").like("status", "pendente%").order("id"))),
    opcional(lerTudo(() => admin.from("etapa_dependencias").select("etapa_id,depende_de_etapa_id").order("etapa_id").order("depende_de_etapa_id"))),
    admin.from("configuracoes").select("chave,valor").in("chave", ["avanco_diario", "prazos"]).then((r) => r.data || []),
  ]);
  const principais = new Set(vista.pis);
  const pis = todosPis.filter((p) => principais.has(p.id) || principais.has(p.pi_pai_id)).map((p) => ({
    id: p.id, codigo: p.codigo, cliente: p.cliente, projeto: p.projeto, status: p.status, status_operacional: p.status_operacional, prazo: p.prazo, pi_pai_id: p.pi_pai_id || null,
    periodos_cliente: (Array.isArray(p.periodos_cliente) ? p.periodos_cliente : []).map((x) => ({ inicio: x?.inicio, fim: x?.fim, tipo: x?.tipo })),
  }));
  const ids = new Set(pis.map((p) => p.id));
  const etapas = todasEtapas.filter((e) => !e.rota_inativa && ids.has(e.pi_id)).map((e) => ({
    id: e.id, pi_id: e.pi_id, nome: e.nome, parent_etapa_id: e.parent_etapa_id, ordem: e.ordem, created_at: e.created_at, status: e.status, percentual: e.percentual,
    data_prevista_inicio: e.data_prevista_inicio, data_prevista_fim: e.data_prevista_fim, hora_inicio: e.hora_inicio, hora_fim: e.hora_fim, medicao: !!e.medicao,
  }));
  const piDaEtapa = new Map(etapas.map((e) => [e.id, e.pi_id]));
  const contagens = {};
  const soma = (piId, campo) => { if (!ids.has(piId)) return; const c = (contagens[piId] ||= { pend: 0, rdoAprov: 0, ocAprov: 0 }); c.pend++; if (campo) c[campo]++; };
  rdos.forEach((r) => soma(r.pi_id, "rdoAprov"));
  ocs.filter((o) => !o.rdo_id).forEach((o) => soma(o.pi_id, "ocAprov"));
  horas.filter((h) => !(h.entrada && !h.saida)).forEach((h) => soma(h.pi_id));
  solic.forEach((s) => soma(piDaEtapa.get(s.etapa_id)));
  const valor = (k) => cfg.find((c) => c.chave === k)?.valor || {};
  const fotos = !vista.graficos && !vista.indicadores.includes("ontem") ? {} : Object.fromEntries(Object.entries(valor("avanco_diario")).map(([dia, f]) => [dia, Object.fromEntries(Object.entries(f || {}).filter(([id]) => ids.has(id)))]));
  return { vista: { ...vista, pis: undefined }, pis, etapas, contagens, fotos, deps: deps.filter((d) => piDaEtapa.has(d.etapa_id) && piDaEtapa.has(d.depende_de_etapa_id)),
    prazoMedicoes: Number(valor("prazos").medicoes) || PRAZOS.medicoes, atualizado: new Date().toISOString() };
}

// vários visitantes ao mesmo tempo dividem a mesma leitura do banco por 45 s; o "ativo" é conferido em toda chamada
let guardado = { em: 0, id: null, promessa: null };
export const GET = async (req) => {
  const resposta = (corpo, status = 200) => NextResponse.json(corpo, { status, headers: { "Cache-Control": "no-store" } });
  try {
    const codigo = req.headers.get("x-jarvis-codigo") || "";
    if (!process.env.SUPABASE_SERVICE_ROLE_KEY || !process.env.NEXT_PUBLIC_SUPABASE_URL) return resposta({ error: "Servidor sem configuração." }, 500);
    const admin = supabaseAdmin();
    const { data: linha, error } = await admin.from("configuracoes").select("valor").eq("chave", CHAVE_JARVIS).maybeSingle();
    if (error) throw new Error(error.message);
    const cfg = linha?.valor;
    // desativado e código errado dão a mesma resposta
    if (!cfg?.ativo || !cfg.id || !cfg.vista || !codigoConfere(codigo, codigoJarvis(cfg.id))) return resposta({ error: "Link não disponível." }, 404);
    if (!guardado.promessa || guardado.id !== cfg.id || Date.now() - guardado.em > 45000) {
      const promessa = dadosJarvisPublico(admin, cfg.vista);
      guardado = { em: Date.now(), id: cfg.id, promessa };
      promessa.catch(() => { if (guardado.promessa === promessa) guardado = { em: 0, id: null, promessa: null }; });
    }
    return resposta(await guardado.promessa);
  } catch (e) {
    console.error("jarvis público", e);
    return resposta({ error: "Não foi possível carregar agora." }, 500); // sem detalhes internos: a rota é aberta
  }
};

export const POST = rotaSegura(async (req) => {
  const { admin, interno, resposta } = await identificar(req);
  if (resposta) return resposta;
  const b = await req.json().catch(() => ({}));
  const log = (acao, detalhe) => admin.from("logs_auditoria").insert({ usuario_id: interno.id, usuario_nome: interno.nome, acao, detalhe });

  // ---- modelos de cronograma: quem edita cronogramas (etapa.editar) cria/altera modelos para todos ----
  if (b.acao === "modelo_salvar" || b.acao === "modelo_excluir") {
    if (!interno) return NextResponse.json({ error: "Acesso não autorizado." }, { status: 403 });
    const mapa = await permissoesDe(admin, interno);
    if (!["S", "P"].includes(mapa["etapa.editar"]) && interno.perfil !== "master") return NextResponse.json({ error: "Seu usuário não pode criar modelos de cronograma." }, { status: 403 });
    const { data: linha, error: e0 } = await admin.from("configuracoes").select("valor").eq("chave", "modelos_cronograma").maybeSingle();
    if (e0) return erroTabelaModelo(e0);
    let lista = Array.isArray(linha?.valor) ? linha.valor : [];
    let detalhe;
    if (b.acao === "modelo_salvar") {
      const m = limparModelo(b.modelo);
      if (!m.nome || !m.etapas.length) return NextResponse.json({ error: "Informe o nome do modelo e ao menos uma etapa." }, { status: 400 });
      const existe = lista.some((x) => x.id === m.id);
      lista = existe ? lista.map((x) => (x.id === m.id ? { ...m, criado_por: x.criado_por, atualizado_por: interno.nome } : x)) : [...lista, { ...m, criado_por: interno.nome }];
      detalhe = `${existe ? "Editou" : "Criou"} modelo "${m.nome}" (${m.etapas.length} macro-etapa(s))`;
    } else {
      const alvo = lista.find((x) => x.id === b.id);
      if (!alvo) return NextResponse.json({ error: "Modelo não encontrado." }, { status: 404 });
      lista = lista.filter((x) => x.id !== b.id);
      detalhe = `Excluiu modelo "${alvo.nome}"`;
    }
    const { error } = await admin.from("configuracoes").upsert({ chave: "modelos_cronograma", valor: lista, atualizado_por: interno.nome, atualizado_em: new Date().toISOString() }, { onConflict: "chave" });
    if (error) return erroTabelaModelo(error);
    await log("Modelos de cronograma", detalhe);
    return NextResponse.json({ ok: true });
  }

  if (interno?.perfil !== "master") return NextResponse.json({ error: "Somente o Master altera as configurações." }, { status: 403 });
  const erroTabela = (e) => NextResponse.json({ error: /configuracoes/.test(e.message) ? "Rode o script configuracoes.sql no Supabase." : e.message }, { status: 400 });

  // ---- link público do Jarvis: ver | ativar | desativar | novo (troca o link; o antigo para de funcionar) ----
  if (b.acao === "jarvis_publico") {
    if (!["ver", "ativar", "desativar", "novo"].includes(b.op)) return NextResponse.json({ error: "Ação inválida." }, { status: 400 });
    const { data: linha, error: e0 } = await admin.from("configuracoes").select("valor").eq("chave", CHAVE_JARVIS).maybeSingle();
    if (e0) return erroTabela(e0);
    let cfg = linha?.valor || {};
    if (b.op !== "ver") {
      // a configuração da tela só é gravada ao gerar um link; desabilitar e habilitar de novo mantém link e configuração
      if (b.op === "novo" || (b.op === "ativar" && !cfg.vista)) {
        const vista = limparVista(b.vista);
        if (!vista.pis.length) return NextResponse.json({ error: "Não há nenhum PI na sua tela. Ajuste o filtro antes de gerar o link." }, { status: 400 });
        cfg = { ...cfg, id: b.op === "novo" || !cfg.id ? crypto.randomUUID() : cfg.id, vista, por: interno.nome, em: new Date().toISOString() };
      }
      cfg = { ...cfg, ativo: b.op !== "desativar" };
      const { error } = await admin.from("configuracoes").upsert({ chave: CHAVE_JARVIS, valor: cfg, atualizado_por: interno.nome, atualizado_em: new Date().toISOString() }, { onConflict: "chave" });
      if (error) return erroTabela(error);
      await log("Link público do Jarvis", { ativar: "Habilitou a visualização pública", desativar: "Desabilitou a visualização pública", novo: "Gerou um novo link (o anterior deixou de funcionar)" }[b.op]);
    }
    const ativo = !!(cfg.ativo && cfg.id && cfg.vista);
    return NextResponse.json({ ok: true, ativo, codigo: ativo ? codigoJarvis(cfg.id) : null, gravado: cfg.vista ? { pis: cfg.vista.pis.length, por: cfg.por, em: cfg.em } : null });
  }

  // ---- salvar uma lista/valor ----
  if (b.acao === "salvar") {
    if (!CHAVES.includes(b.chave) || b.valor === undefined) return NextResponse.json({ error: "Configuração inválida." }, { status: 400 });
    const { error } = await admin.from("configuracoes").upsert({ chave: b.chave, valor: b.valor, atualizado_por: interno.nome, atualizado_em: new Date().toISOString() }, { onConflict: "chave" });
    if (error) return erroTabela(error);
    await log("Alterou configuração", `${ROTULO[b.chave]}${b.resumo ? ` · ${b.resumo}` : ""}`);
    return NextResponse.json({ ok: true });
  }

  // ---- voltar ao padrão do sistema ----
  if (b.acao === "restaurar") {
    if (!CHAVES.includes(b.chave)) return NextResponse.json({ error: "Configuração inválida." }, { status: 400 });
    const { error } = await admin.from("configuracoes").delete().eq("chave", b.chave);
    if (error) return erroTabela(error);
    await log("Restaurou configuração padrão", ROTULO[b.chave]);
    return NextResponse.json({ ok: true });
  }

  // ---- renomear um item e atualizar os registros que já usam o nome antigo ----
  if (b.acao === "renomear") {
    const de = String(b.de || "").trim(), para = String(b.para || "").trim();
    if (!de || !para || de === para) return NextResponse.json({ error: "Informe o nome antigo e o novo." }, { status: 400 });
    let total = 0;
    const trocarEmArray = async (tabela, coluna) => {
      const { data, error } = await admin.from(tabela).select(`id, ${coluna}`).contains(coluna, [de]);
      if (error) { if (ausente(error)) return; throw new Error(`${tabela}: ${error.message}`); }
      for (const l of data || []) {
        const novo = [...new Set((l[coluna] || []).map((x) => (x === de ? para : x)))];
        await admin.from(tabela).update({ [coluna]: novo }).eq("id", l.id);
        total++;
      }
    };
    const trocarTexto = async (tabela, coluna) => {
      const { data, error } = await admin.from(tabela).update({ [coluna]: para }).eq(coluna, de).select("id");
      if (error) { if (ausente(error)) return; throw new Error(`${tabela}: ${error.message}`); }
      total += (data || []).length;
    };
    if (b.lista === "equipes") {
      await trocarEmArray("usuarios", "equipes");
      await trocarEmArray("recursos", "equipes");
      await trocarEmArray("etapas", "areas");
    } else if (b.lista === "funcoes") {
      await trocarTexto("usuarios", "funcao");
      const { data: recs } = await admin.from("recursos").select("id, atributos");
      for (const r of (recs || []).filter((x) => x.atributos?.funcao === de)) {
        await admin.from("recursos").update({ atributos: { ...r.atributos, funcao: para } }).eq("id", r.id);
        total++;
      }
    } else if (b.lista === "categorias_ocorrencia") {
      await trocarTexto("ocorrencias", "categoria");
    } else {
      return NextResponse.json({ error: "Lista inválida." }, { status: 400 });
    }
    await log("Renomeou item de configuração", `${ROTULO[b.lista]}: "${de}" → "${para}" · ${total} registro(s) atualizado(s)`);
    return NextResponse.json({ ok: true, total });
  }

  // ---- categorias de orçamento (tabela própria) ----
  if (b.acao === "categoria_salvar") {
    const c = b.categoria || {};
    const linha = { codigo: String(c.codigo || "").trim().toUpperCase(), nome: String(c.nome || "").trim(), grupo: c.grupo, ordem: c.ordem === "" || c.ordem == null ? null : Number(c.ordem), ativo: c.ativo !== false };
    if (!linha.codigo || !linha.nome || !["compra_reais", "moi_horas"].includes(linha.grupo)) return NextResponse.json({ error: "Informe código, nome e grupo." }, { status: 400 });
    const { error } = c.id
      ? await admin.from("categorias_orcamento").update(linha).eq("id", c.id)
      : await admin.from("categorias_orcamento").insert(linha);
    if (error) return NextResponse.json({ error: /duplicate|unique/i.test(error.message) ? `Já existe a categoria ${linha.codigo}.` : error.message }, { status: 400 });
    await log(c.id ? "Editou categoria de orçamento" : "Criou categoria de orçamento", `${linha.codigo} — ${linha.nome}${linha.ativo ? "" : " (desativada)"}`);
    return NextResponse.json({ ok: true });
  }
  if (b.acao === "categoria_excluir") {
    const { count } = await admin.from("orcamento_pi_item").select("id", { count: "exact", head: true }).eq("categoria_id", b.id);
    if (count) return NextResponse.json({ error: `Esta categoria já tem valores em ${count} PI(s). Desative em vez de excluir.` }, { status: 400 });
    const { data: cat } = await admin.from("categorias_orcamento").select("codigo, nome").eq("id", b.id).maybeSingle();
    const { error } = await admin.from("categorias_orcamento").delete().eq("id", b.id);
    if (error) return NextResponse.json({ error: error.message }, { status: 400 });
    await log("Excluiu categoria de orçamento", `${cat?.codigo} — ${cat?.nome}`);
    return NextResponse.json({ ok: true });
  }

  return NextResponse.json({ error: "Ação inválida." }, { status: 400 });
});
