"use client";

import { useState, useMemo, useRef, useEffect } from "react";
import { useTabela, registrarLog, gravarTolerante } from "../../lib/dados";
import { avisarAlocacao } from "../../lib/notificacoes";
import EmpresasTerceiras, { RecursosDaEquipe } from "../../components/EmpresasTerceiras";
import { useRouter } from "next/navigation";
import { useAuth, pode } from "../../lib/AuthContext";
import { supabase } from "../../lib/supabase";
import { hojeISO, formatarData } from "../../lib/datas";
import { TIPOS_RECURSO, AREAS, FUNCOES, UNIDADES } from "../../lib/constantes";
import { useToast } from "../../lib/Toast";
import PainelShell from "../../components/PainelShell";
import { Select, Modal, EstadoVazio, Esqueleto, Aviso, Campo, SeletorEquipes, SeletorPi, FiltroMulti, passa, disponiveis, BotaoLimpar } from "../../components/ui";
import Icone from "../../components/Icone";
import GraficoUtilizacao from "../../components/GraficoUtilizacao";
import { ConfirmacaoDupla } from "../../components/AcoesMaster";
import { horasDaPrevisao, JORNADAS_PREVISAO, DIAS_SEMANA_CURTO, FAIXAS_HORA, fmtH, podeVerCustos, fmtR$, valorHora, custoDasFaixas } from "../../lib/horas";

function sobrepoe(iniA, fimA, iniB, fimB) { return iniA <= fimB && iniB <= fimA; }
// etapas do PI na ordem do Cronograma (macro seguida das suas sub-etapas), com rótulo "Macro › Sub"
const porOrdem = (a, b) => (a.ordem ?? 999999) - (b.ordem ?? 999999) || String(a.created_at || "").localeCompare(String(b.created_at || ""));
function etapasEmOrdem(etapas, piId) {
  if (!piId) return [];
  const doPi = etapas.filter((e) => e.pi_id === piId);
  return doPi.filter((e) => !e.parent_etapa_id).sort(porOrdem).flatMap((m) => [
    { ...m, rotulo: m.nome, nivel: 0 },
    ...doPi.filter((s) => s.parent_etapa_id === m.id).sort(porOrdem).map((s) => ({ ...s, rotulo: `${m.nome} › ${s.nome}`, nivel: 1 })),
  ]);
}
// sempre texto: recurso sem unidade (ou unidade removida em Configurações) derrubava a página inteira
function rotuloUnidade(u) { return String(UNIDADES.find((x) => x[0] === u)?.[1] || u || "—"); }
function rotuloTipo(t) { return String(TIPOS_RECURSO.find((x) => x[0] === t)?.[1] || t || "—"); }
function tipoParaPerfil(perfil) {
  if (perfil === "terceiro") return "mao_obra_terceira";
  return "mao_obra_propria";
}

export default function RecursosPage({ searchParams }) {
  const router = useRouter();
  const { usuario } = useAuth();
  const editavel = pode(usuario, "recurso.editar");
  const podeAlocar = pode(usuario, "recurso.alocar");
  const { avisar } = useToast();
  const detalheRef = useRef(null);
  const { dados: pis } = useTabela("pis", { order: { coluna: "codigo" } });
  const { dados: usuarios } = useTabela("usuarios");
  const { dados: recursos, carregando: carregandoRecursos, recarregar: recarregarRecursos } = useTabela("recursos", { order: { coluna: "nome" } });
  const { dados: alocacoes, recarregar: recarregarAlocacoes } = useTabela("alocacoes_recurso");
  const { dados: etapas } = useTabela("etapas", { select: "id,pi_id,nome,parent_etapa_id,ordem,created_at,data_prevista_inicio,data_prevista_fim", order: { coluna: "created_at" } });
  const opcoesEtapa = (piId) => etapasEmOrdem(etapas, piId);
  const nomeEtapa = (id) => opcoesEtapa(etapas.find((e) => e.id === id)?.pi_id).find((e) => e.id === id)?.rotulo;
  const { dados: empresas, carregando: carregandoEmpresas, erro: erroEmpresas, recarregar: recarregarEmpresas } = useTabela("empresas_terceiras", { order: { coluna: "nome" } });
  const empresasAtivas = empresas.filter((e) => e.ativa);
  const nomeEmpresa = (id) => empresas.find((e) => e.id === id)?.nome;

  const [selecionadosIds, setSelecionadosIds] = useState([]);
  const [ancoraId, setAncoraId] = useState(null);
  const selecionadoId = selecionadosIds.length === 1 ? selecionadosIds[0] : null;
  const selecionado = recursos.find((r) => r.id === selecionadoId);
  const alocsDoSelecionado = alocacoes.filter((a) => a.recurso_id === selecionadoId);

  const [novoOpen, setNovoOpen] = useState(false);
  const [editarOpen, setEditarOpen] = useState(false);
  const [alocarOpen, setAlocarOpen] = useState(false);
  const [massaOpen, setMassaOpen] = useState(false);
  const [excluindoRecurso, setExcluindoRecurso] = useState(null);
  const master = pode(usuario, "recurso.excluir");
  const excluirRecurso = async (r) => {
    const qtd = alocacoes.filter((a) => a.recurso_id === r.id).length;
    const { error: e1 } = await supabase.from("alocacoes_recurso").delete().eq("recurso_id", r.id);
    if (e1) return { erro: e1.message };
    const { error } = await supabase.from("recursos").delete().eq("id", r.id);
    if (error) return { erro: error.message };
    await registrarLog(usuario, "Excluiu recurso (Master)", `${r.nome} (${rotuloTipo(r.tipo)}) · ${qtd} alocação(ões) apagada(s)`);
    avisar(`Recurso "${r.nome}" excluído — registrado na Auditoria.`, "info");
    setSelecionadosIds([]); recarregarRecursos(); recarregarAlocacoes();
    return { ok: true };
  };
  const [busca, setBusca] = useState("");
  const [buscaAplicada, setBuscaAplicada] = useState("");
  const [filtroEquipe, setFiltroEquipe] = useState([]);
  const [mostrarDesabilitados, setMostrarDesabilitados] = useState(true);
  const [alternandoAtivo, setAlternandoAtivo] = useState(false);
  const alternarAtivo = async (r) => {
    const ativo = r.ativo === false;
    setAlternandoAtivo(true);
    const { data: gravado, error } = await supabase.from("recursos").update({ ativo }).eq("id", r.id).select("id, ativo");
    // sem erro mas sem linha alterada = o banco bloqueou (permissão)
    if (!error && !gravado?.length) { setAlternandoAtivo(false); avisar("O banco não permitiu alterar este recurso (permissão).", "erro", 7000); return; }
    setAlternandoAtivo(false);
    // mostra o erro real do banco (antes só dizia "rode o script", o que escondia a causa)
    if (error) { avisar(`Não foi possível alterar: ${error.message}${/ativo/.test(error.message) ? " — rode o recursos-ativo.sql (versão atual, com a recarga do cache) no Supabase." : ""}`, "erro", 9000); return; }
    await registrarLog(usuario, ativo ? "Habilitou recurso" : "Desabilitou recurso", r.nome);
    avisar(ativo ? `${r.nome} habilitado.` : `${r.nome} desabilitado — não aparece mais para novas alocações.`);
    recarregarRecursos();
  };
  const [gruposFechados, setGruposFechados] = useState([]);

  // qualquer usuário (todos os perfis) pode virar recurso e ser alocado nos PIs;
  // desabilitados ficam de fora, exceto o que já está vinculado ao recurso em edição
  const usuariosElegiveis = usuarios
    .filter((u) => u.ativo !== false || u.id === selecionado?.usuario_id)
    .sort((a, b) => (a.nome || "").localeCompare(b.nome || "", "pt-BR"));
  // usuário que já é recurso (para avisar e evitar duplicar)
  const recursoDoUsuario = (uid) => recursos.find((r) => r.usuario_id === uid);

  const fecharTudoMenos = (aberto) => {
    setNovoOpen(aberto === "novo");
    setEditarOpen(aberto === "editar");
    setAlocarOpen(aberto === "alocar");
  };

  const recursosFiltrados = useMemo(() => {
    const termo = buscaAplicada.trim().toLowerCase();
    return recursos.filter((r) => (mostrarDesabilitados || r.ativo !== false) && (!filtroEquipe.length || (r.equipes || []).some((e) => filtroEquipe.includes(e))) && (!termo ||
      (r.nome || "").toLowerCase().includes(termo) ||
      rotuloTipo(r.tipo).toLowerCase().includes(termo) ||
      (r.atributos?.funcao || "").toLowerCase().includes(termo) ||
      (usuarios.find((u) => u.id === r.usuario_id)?.nome || "").toLowerCase().includes(termo) ||
      (r.equipes || []).some((a) => a.toLowerCase().includes(termo))
    ));
  }, [recursos, buscaAplicada, filtroEquipe, mostrarDesabilitados, usuarios]);

  const grupos = useMemo(() => {
    const porTipo = {};
    recursosFiltrados.forEach((r) => { (porTipo[r.tipo] = porTipo[r.tipo] || []).push(r); });
    return TIPOS_RECURSO.filter(([v]) => porTipo[v]?.length).map(([v, l]) => ({ tipo: v, label: l, itens: porTipo[v] }));
  }, [recursosFiltrados]);
  const toggleGrupo = (tipo) => setGruposFechados((p) => p.includes(tipo) ? p.filter((x) => x !== tipo) : [...p, tipo]);

  const ordemVisivel = useMemo(
    () => grupos.flatMap((g) => gruposFechados.includes(g.tipo) ? [] : g.itens.map((r) => r.id)),
    [grupos, gruposFechados]
  );

  const clicarRecurso = (id, evento) => {
    if (evento.shiftKey && ancoraId) {
      const iA = ordemVisivel.indexOf(ancoraId);
      const iB = ordemVisivel.indexOf(id);
      if (iA !== -1 && iB !== -1) {
        const [ini, fim] = iA < iB ? [iA, iB] : [iB, iA];
        setSelecionadosIds(ordemVisivel.slice(ini, fim + 1));
        fecharTudoMenos(null);
        return;
      }
    }
    setSelecionadosIds([id]);
    setAncoraId(id);
    setEditandoAlocId(null);
    fecharTudoMenos(null);
    // no celular o detalhe fica abaixo da lista: rola até ele
    if (window.innerWidth < 768) setTimeout(() => detalheRef.current?.scrollIntoView({ behavior: "smooth", block: "start" }), 50);
  };

  const criarRecurso = async (dados) => {
    const { data, error } = await gravarTolerante({
      nome: dados.nome, tipo: dados.tipo, custo_unidade: dados.unidade,
      usuario_id: dados.usuarioId || null, atributos: { funcao: dados.funcao || null }, equipes: dados.equipes || [],
      empresa_terceira_id: dados.tipo === "mao_obra_terceira" ? dados.empresaId || null : null,
    }, (d) => supabase.from("recursos").insert(d).select().single());
    if (error) { avisar(`Não foi possível criar: ${error.message}`, "erro", 6000); return; }
    await registrarLog(usuario, "Criou recurso", `${dados.nome}${dados.empresaId ? ` — ${nomeEmpresa(dados.empresaId)}` : ""}`);
    avisar(`Recurso "${dados.nome}" criado.`);
    setNovoOpen(false);
    setSelecionadosIds([data.id]);
    setAncoraId(data.id);
    recarregarRecursos();
  };

  const salvarEdicao = async (dados) => {
    if (!selecionado) return;
    const { error, colunasIgnoradas } = await gravarTolerante({
      nome: dados.nome, tipo: dados.tipo, custo_unidade: dados.unidade,
      usuario_id: dados.usuarioId || null, atributos: { ...(selecionado.atributos || {}), funcao: dados.funcao || null }, equipes: dados.equipes || [],
      empresa_terceira_id: dados.tipo === "mao_obra_terceira" ? dados.empresaId || null : null,
      ativo: dados.ativo !== false,
    }, (d) => supabase.from("recursos").update(d).eq("id", selecionado.id));
    if (error) { avisar(`Não foi possível salvar: ${error.message}`, "erro", 6000); return; }
    if (colunasIgnoradas?.includes("ativo")) avisar("Salvo, mas a situação Ativo/Desabilitado não foi gravada: o banco ainda não tem a coluna. Rode o recursos-ativo.sql.", "erro", 9000);
    await registrarLog(usuario, "Editou recurso", `${dados.nome}${dados.empresaId ? ` — ${nomeEmpresa(dados.empresaId)}` : ""}`);
    avisar("Recurso atualizado.");
    setEditarOpen(false);
    recarregarRecursos();
  };

  const [editandoAlocId, setEditandoAlocId] = useState(null);
  const [modo, setModo] = useState("periodo_percentual");
  const [periodoInicio, setPeriodoInicio] = useState(hojeISO());
  const [periodoFim, setPeriodoFim] = useState(hojeISO());
  const [percentual, setPercentual] = useState(100);
  const [piEscolhido, setPiEscolhido] = useState("");
  const [etapaEscolhida, setEtapaEscolhida] = useState("");
  // escolher a etapa faz o mesmo que a alocação pelo Cronograma: usa as datas planejadas dela
  const escolherEtapa = (id) => {
    setEtapaEscolhida(id);
    const e = etapas.find((x) => x.id === id);
    if (e?.data_prevista_inicio) setPeriodoInicio(e.data_prevista_inicio);
    if (e?.data_prevista_fim) setPeriodoFim(e.data_prevista_fim);
    // igual à alocação pelo Cronograma: % / Período com 100% (pode ajustar depois)
    if (e) { setModo("periodo_percentual"); setPercentual(100); }
  };
  // o mesmo recurso pode ter vários períodos na mesma etapa (ex: 11–15/10 e 20–22/10)
  const etapaDuplicada = false;

  // "Especificar etapa(s)": várias etapas de uma vez, cada uma com um ou mais períodos e % diário
  const [especificar, setEspecificar] = useState(false);
  const [selecaoEtapas, setSelecaoEtapas] = useState({}); // etapaId → [{ inicio, fim, perc }]
  const periodosNovos = Object.entries(selecaoEtapas).flatMap(([etapaId, ps]) => ps.map((p, i) => ({ etapaId, i, ...p })));
  const periodoRuim = (p) => !p.inicio || !p.fim || p.fim < p.inicio || !(Number(p.perc) > 0) || Number(p.perc) > 100;
  const multiInvalido = !periodosNovos.length || periodosNovos.some(periodoRuim);
  // uso do recurso em cada período novo: soma com as alocações existentes e com os outros períodos novos que se cruzam
  const usoNoPeriodo = (p) => Number(p.perc || 0)
    + alocsDoSelecionado.filter((a) => a.modo === "periodo_percentual" && sobrepoe(a.periodo_inicio, a.periodo_fim, p.inicio, p.fim)).reduce((s, a) => s + Number(a.percentual || 0), 0)
    + periodosNovos.filter((o) => (o.etapaId !== p.etapaId || o.i !== p.i) && o.inicio && o.fim && sobrepoe(o.inicio, o.fim, p.inicio, p.fim)).reduce((s, o) => s + Number(o.perc || 0), 0);
  // trava contra clique duplo (antes, dois cliques rápidos criavam a alocação em dobro)
  const gravandoRef = useRef(false);
  const umaVez = (fn) => async (...a) => { if (gravandoRef.current) return; gravandoRef.current = true; try { await fn(...a); } finally { gravandoRef.current = false; } };
  const salvarMultiplas = umaVez(async () => {
    if (!selecionadoId || !piEscolhido || multiInvalido) return;
    const linhas = periodosNovos.map((p) => ({
      recurso_id: selecionadoId, pi_id: piEscolhido, etapa_id: p.etapaId, modo: "periodo_percentual",
      periodo_inicio: p.inicio, periodo_fim: p.fim, percentual: Number(p.perc),
    }));
    const { error } = await supabase.from("alocacoes_recurso").insert(linhas);
    if (error) { avisar(`Não foi possível salvar: ${error.message}`, "erro", 6000); return; }
    avisarAlocacao("criada", linhas);
    const qtdEtapas = Object.keys(selecaoEtapas).length;
    avisar(`${linhas.length} período(s) alocado(s) em ${qtdEtapas} etapa(s).`);
    await registrarLog(usuario, "Criou alocação por etapas", `${selecionado?.nome} — ${pis.find((p) => p.id === piEscolhido)?.codigo} · ${Object.keys(selecaoEtapas).map((id) => nomeEtapa(id)).join("; ")}`);
    setSelecaoEtapas({});
    recarregarAlocacoes();
  });

  // calculado enquanto preenche (antes o aviso só aparecia DEPOIS de já ter salvo)
  const somaSobreposta = useMemo(() => {
    if (modo !== "periodo_percentual") return 0;
    return alocsDoSelecionado
      .filter((a) => a.id !== editandoAlocId && a.modo === "periodo_percentual" && sobrepoe(a.periodo_inicio, a.periodo_fim, periodoInicio, periodoFim))
      .reduce((s, a) => s + Number(a.percentual || 0), Number(percentual) || 0);
  }, [alocsDoSelecionado, editandoAlocId, modo, periodoInicio, periodoFim, percentual]);
  const avisoOverlap = somaSobreposta > 100;
  const periodoInvalido = periodoInicio && periodoFim && periodoFim < periodoInicio;
  const percentualInvalido = modo === "periodo_percentual" && (!(Number(percentual) > 0) || Number(percentual) > 100);

  const salvarAlocacao = umaVez(async () => {
    if (!selecionadoId || !piEscolhido || periodoInvalido || percentualInvalido || etapaDuplicada) return;
    if (!periodoInicio || !periodoFim) { avisar("Informe o início e o fim do período.", "erro"); return; }

    const payload = {
      recurso_id: selecionadoId, pi_id: piEscolhido, etapa_id: etapaEscolhida || null, modo,
      periodo_inicio: periodoInicio, periodo_fim: periodoFim,
      percentual: modo === "periodo_percentual" ? Number(percentual) : null,
    };
    const { error } = editandoAlocId
      ? await supabase.from("alocacoes_recurso").update(payload).eq("id", editandoAlocId)
      : await supabase.from("alocacoes_recurso").insert(payload);
    if (error) { avisar(`Não foi possível salvar: ${error.message}`, "erro", 6000); return; }
    avisarAlocacao(editandoAlocId ? "alterada" : "criada", payload);
    avisar(editandoAlocId ? "Alocação atualizada." : "Alocação criada.");
    await registrarLog(usuario, editandoAlocId ? "Editou alocação" : "Criou alocação", `${selecionado?.nome} — ${pis.find((p) => p.id === piEscolhido)?.codigo}${etapaEscolhida ? ` · ${nomeEtapa(etapaEscolhida)}` : ""}`);
    setEditandoAlocId(null);
    recarregarAlocacoes();
  });

  const removerAlocacao = async (a) => {
    if (!window.confirm(`Remover a alocação em ${pis.find((p) => p.id === a.pi_id)?.codigo || "PI"}?`)) return;
    const { error } = await supabase.from("alocacoes_recurso").delete().eq("id", a.id);
    if (error) { avisar(`Não foi possível remover: ${error.message}`, "erro", 6000); return; }
    avisarAlocacao("removida", a);
    await registrarLog(usuario, "Removeu alocação", `${selecionado?.nome} — ${pis.find((p) => p.id === a.pi_id)?.codigo}`);
    recarregarAlocacoes();
  };

  const aplicarAlocacaoMassa = async ({ piId, etapaId, modoM, inicio, fim, perc, recursoIds }) => {
    // na mesma etapa, não duplica quem já está alocado nela
    const ids = etapaId ? recursoIds.filter((rid) => !alocacoes.some((a) => a.recurso_id === rid && a.etapa_id === etapaId)) : recursoIds;
    if (!ids.length) { avisar("Todos os recursos escolhidos já estão nesta etapa.", "info"); return; }
    const linhas = ids.map((rid) => ({
      recurso_id: rid, pi_id: piId, etapa_id: etapaId || null, modo: modoM, periodo_inicio: inicio, periodo_fim: fim,
      percentual: modoM === "periodo_percentual" ? Number(perc) : null,
    }));
    const { error } = await supabase.from("alocacoes_recurso").insert(linhas);
    if (error) { avisar(`Não foi possível alocar: ${error.message}`, "erro", 6000); return; }
    avisarAlocacao("criada", linhas);
    avisar(`${ids.length} recurso(s) alocado(s)${ids.length < recursoIds.length ? ` · ${recursoIds.length - ids.length} já estavam na etapa` : ""}.`);
    await registrarLog(usuario, "Alocação em massa", `${ids.length} recurso(s) em ${pis.find((p) => p.id === piId)?.codigo}${etapaId ? ` · ${nomeEtapa(etapaId)}` : ""}`);
    setMassaOpen(false);
    recarregarAlocacoes();
  };

  // abas: cadastro/alocação e o gráfico de utilização (que antes era uma página separada)
  // a aba acompanha a URL: os itens do menu "Utilização de recursos" e "Empresas terceiras"
  // abrem esta mesma página com ?aba=utilizacao / ?aba=empresas
  const [aba, setAbaEstado] = useState("cadastro");
  const abaDaUrl = searchParams?.aba;
  useEffect(() => {
    setAbaEstado(["utilizacao", "empresas", "previsao", "custos"].includes(abaDaUrl) ? abaDaUrl : "cadastro");
  }, [abaDaUrl]);
  const setAba = (v) => {
    setAbaEstado(v);
    // pelo roteador (e não history.replaceState): assim a URL "oficial" muda junto e o menu continua sincronizado.
    // A aba "Recursos e alocações" mantém ?aba=alocacao se veio pelo item "Alocação de recursos" (Planejamento)
    const cadastro = abaDaUrl === "alocacao" ? "/recursos?aba=alocacao" : "/recursos";
    router.replace(v !== "cadastro" ? `/recursos?aba=${v}` : cadastro, { scroll: false });
    setTimeout(() => window.dispatchEvent(new Event("aba-mudou")), 50); // o menu lateral acende o item certo
  };
  const sobrealocados = useMemo(() => recursos.filter((r) => {
    const eventos = [];
    alocacoes.filter((a) => a.recurso_id === r.id && a.modo === "periodo_percentual").forEach((a) => {
      eventos.push([a.periodo_inicio, 1, Number(a.percentual)]);
      eventos.push([a.periodo_fim, 2, -Number(a.percentual)]);
    });
    eventos.sort((x, y) => String(x[0]).localeCompare(String(y[0])) || x[1] - y[1]);
    let atual = 0, pico = 0;
    eventos.forEach(([, , d]) => { atual += d; pico = Math.max(pico, atual); });
    return pico > 100;
  }).length, [recursos, alocacoes]);

  return (
    <PainelShell>
    <div className="flex flex-col md:h-[100dvh]">
      <div className="bg-white border-b border-line px-4 md:px-6 pt-4 shrink-0">
        <div className="flex items-center justify-between gap-3 mb-3">
          <h1 className="titulo-pagina">Recursos</h1>
          <span className="text-xs text-muted">{recursos.length} cadastrados · {alocacoes.length} alocações</span>
        </div>
        <div className="flex gap-1 overflow-x-auto" role="tablist">
          {[["cadastro", "Recursos e alocações", null], ["previsao", "Previsão de horas", null], ["utilizacao", "Utilização", sobrealocados], ["empresas", "Empresas terceiras", null],
            ...(podeVerCustos(usuario) ? [["custos", "Custos por hora 🔒", null]] : [])].map(([v, l, n]) => (
            <button key={v} role="tab" aria-selected={aba === v} onClick={() => setAba(v)}
              className={`relative px-4 py-2.5 text-sm font-semibold whitespace-nowrap transition-colors ${aba === v ? "text-cyan" : "text-muted hover:text-textmain"}`}>
              {l}
              {n > 0 && <span className="ml-2 selo bg-red/10 text-red" title="Recursos acima de 100%">⚠ {n}</span>}
              {aba === v && <span className="absolute left-0 right-0 -bottom-px h-0.5 bg-cyan rounded-full" />}
            </button>
          ))}
        </div>
      </div>

      {aba === "previsao" ? (
        <div className="flex-1 min-h-0 p-4 md:p-6 md:overflow-y-auto rolagem-fina">
          <PrevisaoHoras onMudouRecursos={recarregarRecursos} podeRecursos={editavel} recursos={recursos} empresas={empresas} pis={pis} usuarios={usuarios} usuario={usuario} podeEditar={podeAlocar || editavel} />
        </div>
      ) : aba === "custos" && podeVerCustos(usuario) ? (
        <div className="flex-1 min-h-0 p-4 md:p-6 md:overflow-y-auto rolagem-fina">
          <CustosHora empresas={empresas} usuario={usuario} />
        </div>
      ) : aba === "empresas" ? (
        <div className="flex-1 min-h-0 p-4 md:p-6 md:overflow-y-auto rolagem-fina">
          <EmpresasTerceiras empresas={empresas} carregando={carregandoEmpresas} recursos={recursos} editavel={pode(usuario, "empresa.gerenciar")} usuario={usuario} usuarios={usuarios} podeRecursos={editavel}
            onMudou={() => { recarregarEmpresas(); recarregarRecursos(); }} erroTabela={!!erroEmpresas} />
        </div>
      ) : aba === "utilizacao" ? (
        <div className="flex-1 min-h-0 p-4 md:p-6 md:overflow-y-auto rolagem-fina">
          <GraficoUtilizacao recursos={recursos} alocacoes={alocacoes} pis={pis} carregando={carregandoRecursos}
            onSelecionarRecurso={(id) => { setAba("cadastro"); setSelecionadosIds([id]); setAncoraId(id); setEditandoAlocId(null); fecharTudoMenos(null); }} />
        </div>
      ) : (
    <div className="flex flex-col md:flex-row flex-1 min-h-0">
      <aside className="w-full md:w-96 shrink-0 bg-white border-b md:border-b-0 md:border-r border-line p-4 md:p-5 md:overflow-y-auto rolagem-fina">

        {(editavel || podeAlocar) && (
          <div className="flex flex-col gap-2 mb-4">
            <div className="grid grid-cols-2 gap-2">
              {editavel && <button onClick={() => fecharTudoMenos(novoOpen ? null : "novo")} className={`btn ${novoOpen ? "btn-contorno" : "btn-primario"}`}>
                <Icone nome={novoOpen ? "fechar" : "mais2"} className="w-4 h-4" /> {novoOpen ? "Fechar" : "Novo recurso"}
              </button>}
              {podeAlocar && <button onClick={() => setMassaOpen(true)} className="btn btn-contorno !border-amber/50 !text-amber hover:!bg-amber/5">
                ⚡ Alocar vários
              </button>}
            </div>
            {novoOpen && <div className="animar-fade"><RecursoForm usuarios={usuariosElegiveis} recursoDoUsuario={recursoDoUsuario} empresas={empresasAtivas} onIrParaEmpresas={() => setAba("empresas")} onSalvar={criarRecurso} rotuloBotao="Criar recurso" onCancelar={() => setNovoOpen(false)} /></div>}
          </div>
        )}

        <div className="relative mb-2">
          <Icone nome="buscar" className="w-4 h-4 absolute left-3 top-1/2 -translate-y-1/2 text-muteddim" />
          <input value={busca} onChange={(e) => { setBusca(e.target.value); setBuscaAplicada(e.target.value); }}
            placeholder="Buscar por nome, tipo, função, equipe..." className="input pl-9" />
        </div>
        <div className="mb-2"><FiltroMulti todos="Todas as equipes" opcoes={AREAS.map((a) => [a, a])} valor={filtroEquipe} onChange={setFiltroEquipe}
          className={`input !py-2 !text-sm ${filtroEquipe.length ? "!border-cyan/40 !text-cyan" : ""}`} ariaLabel="Filtrar por equipe" /></div>
        {(filtroEquipe.length > 0 || busca) && <div className="mb-2"><BotaoLimpar qtd={(filtroEquipe.length ? 1 : 0) + (busca ? 1 : 0)} onClick={() => { setFiltroEquipe([]); setBusca(""); setBuscaAplicada(""); }} className="w-full justify-center" /></div>}
        <label className="flex items-center gap-2 text-sm text-muted mb-2 px-1 cursor-pointer">
          <input type="checkbox" className="accent-cyan w-4 h-4" checked={mostrarDesabilitados} onChange={(e) => setMostrarDesabilitados(e.target.checked)} />
          Mostrar desabilitados ({recursos.filter((r) => r.ativo === false).length})
        </label>
        <div className="text-xs text-muteddim mb-3 hidden md:block">Clique para ver detalhes · Shift + clique para selecionar vários</div>

        {carregandoRecursos && <Esqueleto linhas={5} altura={52} />}
        <div className="flex flex-col gap-3">
          {grupos.map((g) => (
            <div key={g.tipo}>
              <button onClick={() => toggleGrupo(g.tipo)} className="w-full flex items-center justify-between titulo-secao py-2.5 md:py-1.5 hover:text-muted">
                <span>{g.label} ({g.itens.length})</span>
                <Icone nome="seta" className={`w-3.5 h-3.5 transition-transform ${gruposFechados.includes(g.tipo) ? "" : "rotate-90"}`} strokeWidth={2.4} />
              </button>
              {!gruposFechados.includes(g.tipo) && (
                <div className="flex flex-col gap-1">
                  {g.itens.map((r) => {
                    const sel = selecionadosIds.includes(r.id);
                    const qtdAlocs = alocacoes.filter((a) => a.recurso_id === r.id).length;
                    return (
                      <button key={r.id} onClick={(e) => clicarRecurso(r.id, e)}
                        className={`text-left px-3 py-2.5 rounded-xl border text-sm transition-all ${sel ? "border-cyan bg-cyan/5 shadow-sm" : "border-transparent hover:bg-panel"} ${r.ativo === false ? "opacity-60" : ""}`}>
                        <div className="flex items-center justify-between gap-2">
                          <span className="font-semibold truncate">{r.nome}</span>
                          {r.ativo === false && <span className="selo bg-panel text-muted shrink-0">Desabilitado</span>}
                          {qtdAlocs > 0 && <span className="selo bg-panel text-muted shrink-0">{qtdAlocs}</span>}
                        </div>
                        <div className="text-muted text-xs truncate">
                          {r.empresa_terceira_id ? `${nomeEmpresa(r.empresa_terceira_id) || "empresa"} · ` : ""}{r.atributos?.funcao ? `${r.atributos.funcao} · ` : ""}{(r.equipes || []).length ? `${r.equipes.join(", ")} · ` : ""}por {rotuloUnidade(r.custo_unidade).toLowerCase()}
                        </div>
                      </button>
                    );
                  })}
                </div>
              )}
            </div>
          ))}
          {!carregandoRecursos && recursosFiltrados.length === 0 && <div className="text-sm text-muteddim py-4 text-center">Nenhum recurso encontrado.</div>}
        </div>
      </aside>

      <section ref={detalheRef} className="flex-1 p-4 md:p-8 md:overflow-y-auto rolagem-fina scroll-mt-16">
        {selecionadosIds.length === 0 && (
          <EstadoVazio icone="recursos" titulo="Selecione um recurso" texto="Escolha um recurso na lista para ver e editar as alocações." />
        )}

        {selecionadosIds.length > 1 && (
          <div className="max-w-xl animar-fade">
            <div className="titulo-destaque mb-3">{selecionadosIds.length} recursos selecionados</div>
            <div className="cartao divide-y divide-line mb-4 max-h-72 overflow-auto">
              {recursos.filter((r) => selecionadosIds.includes(r.id)).map((r) => (
                <div key={r.id} className="text-sm px-4 py-2.5">{r.nome}</div>
              ))}
            </div>
            {podeAlocar && (
              <button onClick={() => setMassaOpen(true)} className="btn btn-alerta">⚡ Alocar estes {selecionadosIds.length} recursos</button>
            )}
          </div>
        )}

        {selecionado && (
          <div className="animar-fade">
            <div className="cartao p-5 mb-4 flex flex-col sm:flex-row sm:items-start justify-between gap-3">
              <div className="min-w-0">
                <div className="titulo-destaque flex flex-wrap items-center gap-2">
                  {selecionado.nome}
                  {editavel ? (
                    <button onClick={() => alternarAtivo(selecionado)} disabled={alternandoAtivo} title={selecionado.ativo === false ? "Clique para habilitar" : "Clique para desabilitar"}
                      className={`btn btn-sm border !text-xs ${selecionado.ativo === false ? "border-line text-muted bg-white hover:bg-panel" : "border-green/40 text-green bg-green/5 hover:bg-green/10"}`}>
                      <span className={`w-2 h-2 rounded-full ${selecionado.ativo === false ? "bg-muteddim" : "bg-green"}`} />
                      {selecionado.ativo === false ? "Desabilitado" : "Ativo"}
                    </button>
                  ) : (
                    <span className={`selo ${selecionado.ativo === false ? "bg-panel text-muted" : "bg-green/10 text-green"}`}>{selecionado.ativo === false ? "Desabilitado" : "Ativo"}</span>
                  )}
                </div>
                <div className="text-sm text-muted mt-0.5">
                  {rotuloTipo(selecionado.tipo)} · apropriação por {rotuloUnidade(selecionado.custo_unidade).toLowerCase()}
                  {selecionado.atributos?.funcao && <> · {selecionado.atributos.funcao}</>}
                  {selecionado.empresa_terceira_id && <> · <strong className="text-textmain">{nomeEmpresa(selecionado.empresa_terceira_id)}</strong></>}
                </div>
                {(selecionado.equipes || []).length > 0 && (
                  <div className="flex flex-wrap gap-1 mt-1.5">{selecionado.equipes.map((a) => <span key={a} className="selo bg-cyan/10 text-cyan">{a}</span>)}</div>
                )}
                {selecionado.usuario_id && (
                  <div className="text-sm text-cyan mt-1 flex items-center gap-1.5"><Icone nome="usuarios" className="w-4 h-4" /> Vinculado a {usuarios.find((u) => u.id === selecionado.usuario_id)?.nome}</div>
                )}
              </div>
              {(editavel || podeAlocar || master) && (
                <div className="flex gap-2 shrink-0">
                  {editavel && <button onClick={() => fecharTudoMenos(editarOpen ? null : "editar")} className="btn btn-contorno btn-sm">
                    <Icone nome="editar" className="w-4 h-4" /> Editar
                  </button>}
                  {podeAlocar && <button onClick={() => {
                    setEditandoAlocId(null); setPiEscolhido(""); setEtapaEscolhida(""); setModo("periodo_percentual"); setEspecificar(false); setSelecaoEtapas({});
                    setPeriodoInicio(hojeISO()); setPeriodoFim(hojeISO()); setPercentual(100);
                    fecharTudoMenos(alocarOpen && !editandoAlocId ? null : "alocar");
                  }} disabled={selecionado.ativo === false} title={selecionado.ativo === false ? "Recurso desabilitado — habilite para alocar" : undefined} className="btn btn-primario btn-sm">
                    <Icone nome="mais2" className="w-4 h-4" /> Alocar
                  </button>}
                  {master && (
                    <button onClick={() => setExcluindoRecurso(selecionado)} className="btn btn-contorno-perigo btn-sm" title="Excluir recurso" aria-label="Excluir recurso">
                      <Icone nome="lixo" className="w-4 h-4" />
                    </button>
                  )}
                </div>
              )}
            </div>

            {editarOpen && editavel && (
              <div className="mb-4 max-w-md animar-fade">
                <RecursoForm usuarios={usuariosElegiveis} recursoDoUsuario={recursoDoUsuario} recursoAtualId={selecionado.id} empresas={empresasAtivas.concat(empresas.filter((e) => !e.ativa && e.id === selecionado.empresa_terceira_id))} onIrParaEmpresas={() => setAba("empresas")} onSalvar={salvarEdicao} rotuloBotao="Salvar alterações" onCancelar={() => setEditarOpen(false)}
                  valoresIniciais={{ nome: selecionado.nome, tipo: selecionado.tipo, unidade: selecionado.custo_unidade, usuarioId: selecionado.usuario_id || "", funcao: selecionado.atributos?.funcao || "", empresaId: selecionado.empresa_terceira_id || "", equipes: selecionado.equipes || [], ativo: selecionado.ativo !== false }} />
              </div>
            )}

            {alocarOpen && podeAlocar && (
              <div className="cartao p-4 mb-4 flex flex-col gap-3 animar-fade ring-2 ring-cyan/15">
                <div className="titulo-quadro">{editandoAlocId ? "Editar alocação" : "Nova alocação"}</div>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <Campo rotulo="PI">
                    <SeletorPi pis={pis} value={piEscolhido} onChange={(v) => { setPiEscolhido(v); setEtapaEscolhida(""); setSelecaoEtapas({}); }} className="input" />
                  </Campo>
                  {editandoAlocId ? (
                    <Campo rotulo="Etapa (igual à alocação em Configurar Cronograma)" className="sm:col-span-2">
                      <select value={etapaEscolhida} onChange={(e) => escolherEtapa(e.target.value)} disabled={!piEscolhido} className="input">
                        <option value="">Sem etapa — só período no PI</option>
                        {opcoesEtapa(piEscolhido).map((e) => <option key={e.id} value={e.id}>{e.nivel ? "   " : ""}{e.rotulo}</option>)}
                      </select>
                      {etapaEscolhida && <span className="block text-xs text-muteddim mt-1">Usa as datas planejadas da etapa (pode ajustar) e aparece na etapa, no Cronograma.</span>}
                    </Campo>
                  ) : (
                    <Campo rotulo="Etapa">
                      <select value={especificar ? "especificar" : ""} onChange={(e) => { setEspecificar(e.target.value === "especificar"); setSelecaoEtapas({}); setEtapaEscolhida(""); }} disabled={!piEscolhido} className="input">
                        <option value="">Sem etapa — só período no PI</option>
                        <option value="especificar">Especificar etapa(s)</option>
                      </select>
                    </Campo>
                  )}
                  {!(especificar && !editandoAlocId) && <div>
                    <span className="rotulo">Modo</span>
                    <div className="flex gap-2">
                      <button type="button" onClick={() => setModo("periodo_percentual")} className={`chip !py-2 flex-1 justify-center ${modo === "periodo_percentual" ? "chip-ativo" : ""}`}>% / Período</button>
                      <button type="button" onClick={() => setModo("cadencia")} className={`chip !py-2 flex-1 justify-center ${modo === "cadencia" ? "!bg-amber !text-white !border-amber" : ""}`}>Cadência</button>
                    </div>
                  </div>}
                </div>
                {especificar && !editandoAlocId ? (
                  <>
                    <EtapasParaAlocar etapas={opcoesEtapa(piEscolhido)} selecao={selecaoEtapas} setSelecao={setSelecaoEtapas}
                      existentes={alocsDoSelecionado} usoNoPeriodo={usoNoPeriodo} periodoRuim={periodoRuim} />
                    <div className="flex gap-2 justify-end">
                      <button onClick={() => { setAlocarOpen(false); setSelecaoEtapas({}); }} className="btn btn-fantasma">Cancelar</button>
                      <button onClick={salvarMultiplas} disabled={multiInvalido} className="btn btn-primario">
                        Adicionar alocação{periodosNovos.length ? ` (${periodosNovos.length} período${periodosNovos.length > 1 ? "s" : ""})` : ""}
                      </button>
                    </div>
                  </>
                ) : (<>
                <div className="grid grid-cols-2 sm:grid-cols-3 gap-3">
                  <Campo rotulo="Início"><input type="date" value={periodoInicio} onChange={(e) => setPeriodoInicio(e.target.value)} className="input" /></Campo>
                  <Campo rotulo="Fim"><input type="date" value={periodoFim} min={periodoInicio} onChange={(e) => setPeriodoFim(e.target.value)} className={`input ${periodoInvalido ? "!border-red" : ""}`} /></Campo>
                  {modo === "periodo_percentual" && (
                    <Campo rotulo="Uso (%)"><input type="number" min="1" max="100" value={percentual} onChange={(e) => setPercentual(e.target.value)} className={`input ${percentualInvalido ? "!border-red" : ""}`} /></Campo>
                  )}
                </div>
                {periodoInvalido && <Aviso tipo="erro">A data de fim está antes da data de início.</Aviso>}
                {percentualInvalido && <Aviso tipo="erro">O uso deve ficar entre 1% e 100%.</Aviso>}
                {etapaDuplicada && <Aviso tipo="erro">Este recurso já está alocado nesta etapa.</Aviso>}
                {avisoOverlap && !periodoInvalido && (
                  <Aviso tipo="alerta">Com esta alocação o recurso chega a <strong>{somaSobreposta}%</strong> de uso no período — acima de 100%.</Aviso>
                )}
                <div className="flex gap-2 justify-end">
                  <button onClick={() => { setAlocarOpen(false); setEditandoAlocId(null); }} className="btn btn-fantasma">Cancelar</button>
                  <button onClick={salvarAlocacao} disabled={!piEscolhido || periodoInvalido || percentualInvalido || etapaDuplicada} className="btn btn-primario">
                    {editandoAlocId ? "Salvar alterações" : "Adicionar alocação"}
                  </button>
                </div>
                </>)}
              </div>
            )}

            <div className="titulo-secao mb-2">Alocações ({alocsDoSelecionado.length})</div>
            <div className="flex flex-col gap-2">
              {[...alocsDoSelecionado].sort((x, y) => (y.periodo_inicio || "").localeCompare(x.periodo_inicio || "")).map((a) => {
                const pi = pis.find((p) => p.id === a.pi_id);
                return (
                  <div key={a.id} className={`cartao flex flex-wrap items-center gap-3 px-4 py-3 text-sm ${editandoAlocId === a.id ? "ring-2 ring-cyan/30" : ""}`}>
                    <span className="font-mono text-cyan font-bold">{pi?.codigo || "?"}</span>
                    <span className="text-muted flex-1 min-w-[180px]">
                      {formatarData(a.periodo_inicio)} → {formatarData(a.periodo_fim)}
                      {a.etapa_id && <span className="text-muted"> · {nomeEtapa(a.etapa_id) || "etapa"}</span>}
                    </span>
                    <span className={`selo ${a.modo === "periodo_percentual" ? "bg-cyan/10 text-cyan" : "bg-amber/10 text-amber"}`}>
                      {a.modo === "periodo_percentual" ? `${a.percentual}%` : "cadência"}
                    </span>
                    {podeAlocar && (
                      <div className="flex items-center gap-1">
                        <button onClick={() => {
                          setEditandoAlocId(a.id); setPiEscolhido(a.pi_id); setEtapaEscolhida(a.etapa_id || ""); setModo(a.modo); setEspecificar(false);
                          setPeriodoInicio(a.periodo_inicio); setPeriodoFim(a.periodo_fim); setPercentual(a.percentual || 100);
                          fecharTudoMenos("alocar");
                        }} className="btn btn-fantasma btn-sm">Editar</button>
                        <button onClick={() => removerAlocacao(a)} className="p-1.5 rounded-lg text-muteddim hover:text-red hover:bg-red/5" aria-label="Remover alocação">
                          <Icone nome="lixo" className="w-4 h-4" />
                        </button>
                      </div>
                    )}
                  </div>
                );
              })}
              {alocsDoSelecionado.length === 0 && <div className="text-sm text-muteddim">Nenhuma alocação ainda.</div>}
            </div>
          </div>
        )}
      </section>
    </div>
      )}

      {excluindoRecurso && (
        <ConfirmacaoDupla titulo="Excluir recurso" onFechar={() => setExcluindoRecurso(null)}
          pergunta={<>Tem certeza que deseja excluir o recurso <strong>{excluindoRecurso.nome}</strong>?</>}
          perdas={<>O recurso e todas as suas alocações ({alocacoes.filter((a) => a.recurso_id === excluindoRecurso.id).length}) em PIs e etapas serão apagados. O usuário vinculado (se houver) não é excluído.</>}
          onConfirmar={() => excluirRecurso(excluindoRecurso)} />
      )}
      {massaOpen && (
        <AlocacaoEmMassaModal empresas={empresas} pis={pis} recursos={recursos} opcoesEtapa={opcoesEtapa} etapas={etapas} usuarios={usuarios} onAplicar={aplicarAlocacaoMassa} onCancelar={() => setMassaOpen(false)}
          preSelecionados={selecionadosIds} />
      )}
    </div>
    </PainelShell>
  );
}
const ROTULO_PERFIL_CURTO = { master: "Master", diretor: "Diretor", gerente: "Gerente", gerente_equipes: "Ger. Equipes", gerente_processo: "Ger. Processo", coordenador: "Coordenador", lider: "Líder", funcionario: "Funcionário", terceiro: "Terceiro", visualizador: "Visualizador" };
function RecursoForm({ usuarios, recursoDoUsuario = () => null, recursoAtualId, empresas = [], onIrParaEmpresas, onSalvar, rotuloBotao, onCancelar, valoresIniciais }) {
  const [nome, setNome] = useState(valoresIniciais?.nome || "");
  const [tipo, setTipo] = useState(valoresIniciais?.tipo || "mao_obra_propria");
  const [unidade, setUnidade] = useState(valoresIniciais?.unidade || "hora");
  const [usuarioId, setUsuarioId] = useState(valoresIniciais?.usuarioId || "");
  const [funcao, setFuncao] = useState(valoresIniciais?.funcao || "");
  const [empresaId, setEmpresaId] = useState(valoresIniciais?.empresaId || "");
  const [equipes, setEquipes] = useState(valoresIniciais?.equipes || []);
  const [ativo, setAtivo] = useState(valoresIniciais?.ativo !== false);
  const ehEdicao = !!valoresIniciais;
  const ehTerceira = tipo === "mao_obra_terceira";
  const faltaEmpresa = ehTerceira && !empresaId;

  const ehMaoDeObra = (t) => t === "mao_obra_propria" || t === "mao_obra_terceira";
  const bloqueadoPorVinculo = !!usuarioId;
  // a função só precisa ser escolhida quando o recurso NÃO está vinculado a um usuário
  const faltaFuncao = ehMaoDeObra(tipo) && !bloqueadoPorVinculo && !funcao;

  const onSelecionarUsuario = (id) => {
    setUsuarioId(id);
    const u = usuarios.find((x) => x.id === id);
    if (u) {
      setTipo(tipoParaPerfil(u.perfil));
      setFuncao(u.funcao || "");
      setNome(u.nome);
      if ((u.equipes || []).length) setEquipes(u.equipes); // herda as equipes do usuário (pode ajustar)
      // terceiro com empresa informada no cadastro de usuário: já sugere a empresa de mesmo nome
      const sugerida = u.empresa_terceira && empresas.find((e) => e.nome.trim().toLowerCase() === u.empresa_terceira.trim().toLowerCase());
      if (sugerida) setEmpresaId(sugerida.id);
    }
  };

  return (
    <form onSubmit={(e) => { e.preventDefault(); if (nome.trim() && !faltaEmpresa && !faltaFuncao) onSalvar({ nome: nome.trim(), tipo, unidade, usuarioId, funcao, empresaId, equipes, ativo }); }}
      className="bg-panel border border-line rounded-xl p-3.5 flex flex-col gap-3">
      {ehEdicao && (
        <div>
          <span className="rotulo">Situação</span>
          <div className="flex gap-2">
            <button type="button" onClick={() => setAtivo(true)} className={`chip !py-2 flex-1 justify-center ${ativo ? "!bg-green !text-white !border-green" : ""}`}>Ativo</button>
            <button type="button" onClick={() => setAtivo(false)} className={`chip !py-2 flex-1 justify-center ${!ativo ? "!bg-muted !text-white !border-muted" : ""}`}>Desabilitado</button>
          </div>
          {!ativo && <span className="block text-xs text-muteddim mt-1">Desabilitado não aparece para novas alocações.</span>}
        </div>
      )}
      <Campo rotulo="Vincular a um usuário (opcional)">
        <Select value={usuarioId} onChange={(e) => onSelecionarUsuario(e.target.value)} className="input">
          <option value="">Sem vínculo com usuário</option>
          {usuarios.map((u) => {
            const ja = recursoDoUsuario(u.id);
            const outro = ja && ja.id !== recursoAtualId;
            return <option key={u.id} value={u.id} disabled={outro}>{u.nome} — {ROTULO_PERFIL_CURTO[u.perfil] || u.perfil}{outro ? " (já é recurso)" : ""}</option>;
          })}
        </Select>
      </Campo>
      <Campo rotulo="Nome"><input placeholder="Ex: Caminhão Munck, João Silva..." value={nome} onChange={(e) => setNome(e.target.value)} className="input" /></Campo>
      <Campo rotulo="Tipo" dica={bloqueadoPorVinculo ? "Definido pelo perfil do usuário vinculado." : undefined}>
        <Select value={tipo} onChange={(e) => setTipo(e.target.value)} disabled={bloqueadoPorVinculo} className="input">
          {TIPOS_RECURSO.map(([v, l]) => <option key={v} value={v}>{l}</option>)}
        </Select>
      </Campo>
      {ehTerceira && (
        <Campo rotulo="Empresa terceira (obrigatório)">
          <Select value={empresaId} onChange={(e) => setEmpresaId(e.target.value)} className={`input ${faltaEmpresa ? "!border-amber" : ""}`}>
            <option value="">Selecione a empresa...</option>
            {empresas.map((e) => <option key={e.id} value={e.id}>{e.nome}{e.cnpj ? ` — ${e.cnpj}` : ""}{e.ativa ? "" : " (inativa)"}</option>)}
          </Select>
          {empresas.length === 0 && (
            <span className="block text-xs text-amber mt-1">
              Nenhuma empresa ativa cadastrada. <button type="button" onClick={onIrParaEmpresas} className="underline font-semibold">Cadastrar em Empresas terceiras</button>
            </span>
          )}
        </Campo>
      )}
      {ehMaoDeObra(tipo) && (bloqueadoPorVinculo ? (
        // vinculado a um usuário: a função vem do cadastro dele
        <Campo rotulo="Função" dica="Definida no cadastro do usuário vinculado.">
          <input value={funcao || "—"} disabled className="input" />
        </Campo>
      ) : (
        <Campo rotulo="Função (obrigatório)">
          <Select value={funcao} onChange={(e) => setFuncao(e.target.value)} className={`input ${faltaFuncao ? "!border-amber" : ""}`}>
            <option value="">Selecione...</option>
            {FUNCOES.map((f) => <option key={f} value={f}>{f}</option>)}
            {funcao && !FUNCOES.includes(funcao) && <option value={funcao}>{funcao} (antiga)</option>}
          </Select>
        </Campo>
      ))}
      <Campo rotulo="Equipes (opcional)">
        <SeletorEquipes opcoes={AREAS} valor={equipes} onChange={setEquipes} />
      </Campo>
      <Campo rotulo="Modo de apropriação">
        <Select value={unidade} onChange={(e) => setUnidade(e.target.value)} className="input">
          {UNIDADES.map(([v, l]) => <option key={v} value={v}>{l}</option>)}
        </Select>
      </Campo>
      <div className="flex gap-2">
        <button type="submit" disabled={!nome.trim() || faltaEmpresa || faltaFuncao} className="btn btn-escuro flex-1">{rotuloBotao}</button>
        {onCancelar && <button type="button" onClick={onCancelar} className="btn btn-fantasma">Cancelar</button>}
      </div>
    </form>
  );
}

function AlocacaoEmMassaModal({ pis, recursos, opcoesEtapa, etapas, onAplicar, onCancelar, preSelecionados, empresas = [] }) {
  const [piId, setPiId] = useState("");
  const [etapaId, setEtapaId] = useState("");
  const [modoM, setModoM] = useState("periodo_percentual");
  const [inicio, setInicio] = useState(hojeISO());
  const [fim, setFim] = useState(hojeISO());
  const [perc, setPerc] = useState(100);
  const [busca, setBusca] = useState("");
  const [filtroTipo, setFiltroTipo] = useState([]);
  const [filtroEquipeM, setFiltroEquipeM] = useState([]);
  const [filtroEmpresaM, setFiltroEmpresaM] = useState([]); // aparece quando o tipo "terceira" está no filtro
  const verEmpresas = filtroTipo.includes("mao_obra_terceira");
  const [selecionados, setSelecionados] = useState(preSelecionados || []);
  const [aplicando, setAplicando] = useState(false);

  const filtrados = recursos.filter((r) => r.ativo !== false &&
    passa(filtroTipo, r.tipo) && (!verEmpresas || !filtroEmpresaM.length || r.tipo !== "mao_obra_terceira" || filtroEmpresaM.includes(r.empresa_terceira_id || "__sem")) && (!filtroEquipeM.length || (r.equipes || []).some((e) => filtroEquipeM.includes(e))) &&
    (!busca.trim() || (r.nome || "").toLowerCase().includes(busca.trim().toLowerCase()))
  );
  const toggle = (id) => setSelecionados((p) => p.includes(id) ? p.filter((x) => x !== id) : [...p, id]);
  const marcarTodos = () => setSelecionados((p) => [...new Set([...p, ...filtrados.map((r) => r.id)])]);
  const desmarcarTodos = () => setSelecionados((p) => p.filter((id) => !filtrados.some((r) => r.id === id)));
  const periodoInvalido = inicio && fim && fim < inicio;
  const percInvalido = modoM === "periodo_percentual" && (!(Number(perc) > 0) || Number(perc) > 100);
  const podeAplicar = piId && inicio && fim && selecionados.length > 0 && !periodoInvalido && !percInvalido && !aplicando;

  const aplicar = async () => {
    setAplicando(true);
    await onAplicar({ piId, etapaId, modoM, inicio, fim, perc, recursoIds: selecionados });
    setAplicando(false);
  };

  return (
    <Modal titulo="⚡ Alocação em massa" onFechar={onCancelar} largura="max-w-2xl"
      rodape={<>
        <button onClick={onCancelar} className="btn btn-fantasma">Cancelar</button>
        <button onClick={aplicar} disabled={!podeAplicar} className="btn btn-primario">
          {aplicando ? "Aplicando..." : `Aplicar a ${selecionados.length} recurso(s)`}
        </button>
      </>}>
      <div className="flex flex-col gap-3 mb-4">
        <Campo rotulo="PI">
          <SeletorPi pis={pis} value={piId} onChange={(v) => { setPiId(v); setEtapaId(""); }} className="input" />
        </Campo>
        <Campo rotulo="Etapa (igual à alocação em Configurar Cronograma)">
          <select value={etapaId} disabled={!piId} className="input" onChange={(e) => {
            setEtapaId(e.target.value);
            const et = etapas.find((x) => x.id === e.target.value);
            if (et?.data_prevista_inicio) setInicio(et.data_prevista_inicio);
            if (et?.data_prevista_fim) setFim(et.data_prevista_fim);
            if (et) { setModoM("periodo_percentual"); setPerc(100); } // igual à alocação pelo Cronograma
          }}>
            <option value="">Sem etapa — só período no PI</option>
            {opcoesEtapa(piId).map((e) => <option key={e.id} value={e.id}>{e.nivel ? "   " : ""}{e.rotulo}</option>)}
          </select>
        </Campo>
        <div className="flex gap-2">
          <button type="button" onClick={() => setModoM("periodo_percentual")} className={`chip !py-2 flex-1 justify-center ${modoM === "periodo_percentual" ? "chip-ativo" : ""}`}>% / Período</button>
          <button type="button" onClick={() => setModoM("cadencia")} className={`chip !py-2 flex-1 justify-center ${modoM === "cadencia" ? "!bg-amber !text-white !border-amber" : ""}`}>Cadência</button>
        </div>
        <div className="grid grid-cols-2 sm:grid-cols-3 gap-3">
          <Campo rotulo="Início"><input type="date" value={inicio} onChange={(e) => setInicio(e.target.value)} className="input" /></Campo>
          <Campo rotulo="Fim"><input type="date" value={fim} min={inicio} onChange={(e) => setFim(e.target.value)} className={`input ${periodoInvalido ? "!border-red" : ""}`} /></Campo>
          {modoM === "periodo_percentual" && <Campo rotulo="Uso (%)"><input type="number" min="1" max="100" value={perc} onChange={(e) => setPerc(e.target.value)} className={`input ${percInvalido ? "!border-red" : ""}`} /></Campo>}
        </div>
        {periodoInvalido && <div className="text-sm text-red">A data de fim está antes do início.</div>}
      </div>

      <div className="border-t border-line pt-4">
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 mb-2">
          <input placeholder="Buscar recurso..." value={busca} onChange={(e) => setBusca(e.target.value)} className="input sm:col-span-2" />
          <div className="min-w-0"><FiltroMulti todos="Todos os tipos" valor={filtroTipo} onChange={setFiltroTipo} ariaLabel="Filtrar tipo"
            opcoes={disponiveis(TIPOS_RECURSO, new Set(recursos.filter((r) => r.ativo !== false && (!filtroEquipeM.length || (r.equipes || []).some((e) => filtroEquipeM.includes(e)))).map((r) => r.tipo)), filtroTipo)} /></div>
          {verEmpresas && <div className="min-w-0 sm:col-span-2"><FiltroMulti todos="Todas as empresas terceiras" valor={filtroEmpresaM} onChange={setFiltroEmpresaM} ariaLabel="Filtrar empresa terceira"
            opcoes={[...empresas.map((e) => [e.id, e.nome]), ["__sem", "Sem empresa"]]} /></div>}
          <div className="min-w-0"><FiltroMulti todos="Todas as equipes" valor={filtroEquipeM} onChange={setFiltroEquipeM} ariaLabel="Filtrar equipe"
            opcoes={disponiveis(AREAS.map((a) => [a, a]), new Set(recursos.filter((r) => r.ativo !== false && passa(filtroTipo, r.tipo)).flatMap((r) => r.equipes || [])), filtroEquipeM)} /></div>
          <div className="sm:col-span-2 flex justify-end"><BotaoLimpar qtd={[filtroTipo, filtroEquipeM, filtroEmpresaM].filter((f) => f.length).length + (busca ? 1 : 0)} onClick={() => { setFiltroTipo([]); setFiltroEquipeM([]); setFiltroEmpresaM([]); setBusca(""); }} /></div>
        </div>
        <div className="flex justify-between items-center mb-2">
          <span className="text-xs text-muted">{filtrados.length} resultado(s) · <strong>{selecionados.length}</strong> selecionado(s)</span>
          <div className="flex gap-3">
            <button onClick={marcarTodos} className="text-sm text-cyan font-semibold hover:underline">Marcar todos</button>
            <button onClick={desmarcarTodos} className="text-sm text-muted hover:underline">Desmarcar</button>
          </div>
        </div>
        <div className="flex flex-col gap-1">
          {filtrados.map((r) => {
            const marcado = selecionados.includes(r.id);
            return (
              <label key={r.id} className={`flex items-center gap-3 px-3 py-2.5 rounded-lg text-sm cursor-pointer border transition-colors ${marcado ? "border-cyan/40 bg-cyan/5" : "border-transparent bg-panel hover:bg-line/40"}`}>
                <input type="checkbox" className="accent-cyan w-4 h-4" checked={marcado} onChange={() => toggle(r.id)} />
                <span className="flex-1 truncate">{r.nome}</span>
                <span className="text-xs text-muted shrink-0 text-right">{rotuloTipo(r.tipo)}{r.empresa_terceira_id && <span className="block">{empresas.find((e) => e.id === r.empresa_terceira_id)?.nome}</span>}</span>
              </label>
            );
          })}
        </div>
      </div>
    </Modal>
  );
}

// "Especificar etapa(s)": todas as etapas e sub-etapas do PI com as datas do cronograma.
// Marcar a etapa já cria um período com as datas dela e 100% do dia; dá para ajustar as datas
// (alocação parcial), mudar o % diário e somar mais períodos na mesma etapa.
function EtapasParaAlocar({ etapas, selecao, setSelecao, existentes, usoNoPeriodo, periodoRuim }) {
  const marcar = (e, on) => setSelecao((s) => {
    const n = { ...s };
    if (on) n[e.id] = [{ inicio: e.data_prevista_inicio || hojeISO(), fim: e.data_prevista_fim || e.data_prevista_inicio || hojeISO(), perc: 100 }];
    else delete n[e.id];
    return n;
  });
  const alterar = (id, i, patch) => setSelecao((s) => ({ ...s, [id]: s[id].map((p, k) => (k === i ? { ...p, ...patch } : p)) }));
  const adicionar = (e) => setSelecao((s) => {
    const ult = s[e.id][s[e.id].length - 1];
    return { ...s, [e.id]: [...s[e.id], { inicio: ult.fim, fim: e.data_prevista_fim || ult.fim, perc: ult.perc }] };
  });
  const remover = (id, i) => setSelecao((s) => {
    const resto = s[id].filter((_, k) => k !== i);
    const n = { ...s };
    if (resto.length) n[id] = resto; else delete n[id];
    return n;
  });
  if (!etapas.length) return <div className="text-sm text-muteddim">Este PI ainda não tem etapas no cronograma.</div>;
  return (
    <div className="flex flex-col gap-1.5">
      <div className="text-xs text-muted">Marque as etapas. Cada uma já vem com o período do cronograma e 100% do dia; ajuste as datas para alocação parcial e use <strong>+ período</strong> para separar dias (ex: 11–15/10 e 20–22/10).</div>
      <div className="rounded-xl border border-line divide-y divide-line/70 max-h-[460px] overflow-y-auto rolagem-fina">
        {etapas.map((e) => {
          const ps = selecao[e.id];
          const jaTem = existentes.filter((a) => a.etapa_id === e.id);
          return (
            <div key={e.id} className={`px-3 py-2 ${ps ? "bg-cyan/5" : ""}`}>
              <label className={`flex items-start gap-2.5 cursor-pointer ${e.nivel ? "pl-5" : ""}`}>
                <input type="checkbox" className="accent-cyan w-4 h-4 mt-0.5" checked={!!ps} onChange={(ev) => marcar(e, ev.target.checked)} />
                <span className="flex-1 min-w-0">
                  <span className={`text-sm ${e.nivel ? "" : "font-semibold"}`}>{e.nivel ? e.nome : e.rotulo}</span>
                  <span className="block texto-apoio">
                    Cronograma: {e.data_prevista_inicio ? formatarData(e.data_prevista_inicio) : "—"} a {e.data_prevista_fim ? formatarData(e.data_prevista_fim) : "—"}
                    {jaTem.length > 0 && <span className="text-cyan"> · já alocado: {jaTem.map((a) => `${formatarData(a.periodo_inicio)}–${formatarData(a.periodo_fim)} (${a.percentual ?? "cad."}%)`).join(", ")}</span>}
                  </span>
                </span>
              </label>
              {ps && (
                <div className={`mt-2 flex flex-col gap-1.5 ${e.nivel ? "pl-12" : "pl-7"}`}>
                  {ps.map((p, i) => {
                    const ruim = periodoRuim(p);
                    const fora = (e.data_prevista_inicio && p.inicio < e.data_prevista_inicio) || (e.data_prevista_fim && p.fim > e.data_prevista_fim);
                    const uso = ruim ? 0 : usoNoPeriodo({ ...p, etapaId: e.id, i });
                    return (
                      <div key={i} className="flex flex-wrap items-center gap-1.5">
                        <input type="date" value={p.inicio} onChange={(ev) => alterar(e.id, i, { inicio: ev.target.value })} className="input !w-auto !py-1 !px-2 !text-xs" aria-label="Início do período" />
                        <span className="text-xs text-muted">a</span>
                        <input type="date" value={p.fim} min={p.inicio} onChange={(ev) => alterar(e.id, i, { fim: ev.target.value })} className={`input !w-auto !py-1 !px-2 !text-xs ${p.fim < p.inicio ? "!border-red" : ""}`} aria-label="Fim do período" />
                        <div className="relative">
                          <input type="number" min="1" max="100" value={p.perc} onChange={(ev) => alterar(e.id, i, { perc: ev.target.value })}
                            className={`input !w-[6.5rem] !py-1 !pl-2 !pr-12 !text-xs text-right tabular-nums ${!(Number(p.perc) > 0) || Number(p.perc) > 100 ? "!border-red" : ""}`} aria-label="Percentual do dia" />
                          <span className="absolute right-2 top-1/2 -translate-y-1/2 text-[10px] text-muted">% dia</span>
                        </div>
                        {ps.length > 1 && <button type="button" onClick={() => remover(e.id, i)} className="p-1 rounded text-muteddim hover:text-red" aria-label="Remover período"><Icone nome="lixo" className="w-3.5 h-3.5" /></button>}
                        {i === ps.length - 1 && <button type="button" onClick={() => adicionar(e)} className="text-xs text-cyan font-semibold hover:underline">+ período</button>}
                        {fora && !ruim && <span className="text-[11px] text-amber">fora das datas da etapa</span>}
                        {uso > 100 && <span className="text-[11px] text-red font-semibold">uso chega a {uso}% no período</span>}
                      </div>
                    );
                  })}
                </div>
              )}
            </div>
          );
        })}
      </div>
    </div>
  );
}
// ======================= PREVISÃO DE HORAS (equipes de campo) =======================
// Aloca pessoas do cadastro (ou "N × função" quando ainda não se sabe quem) num cliente/PI, num período,
// com os dias trabalhados. O sistema separa normais (dias úteis da jornada) e extras (sábado, domingo, feriado).
const PRIMEIRO_DIA_MES = () => { const h = new Date(); return `${h.getFullYear()}-${String(h.getMonth() + 1).padStart(2, "0")}-01`; };
const ULTIMO_DIA_MES = (meses = 0) => { const h = new Date(); const d = new Date(h.getFullYear(), h.getMonth() + 1 + meses, 0); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`; };
const fmtDia = (iso) => (iso ? iso.split("-").reverse().join("/") : "—");
export function dadosDoRecurso(r, usuarios = []) {
  if (!r) return {};
  const u = usuarios.find((x) => x.id === r.usuario_id);
  return { tipo: r.tipo === "mao_obra_terceira" || u?.perfil === "terceiro" ? "terceira" : "propria", empresaId: r.empresa_terceira_id || null, funcao: r.atributos?.funcao || u?.funcao || "" };
}

function PrevisaoHoras({ recursos, empresas, pis, usuarios, usuario, podeEditar, podeRecursos, onMudouRecursos }) {
  const { avisar } = useToast();
  const { dados: previsoes, carregando, erro, recarregar } = useTabela("previsao_horas", { order: { coluna: "inicio" } });
  const [de, setDe] = useState(PRIMEIRO_DIA_MES());
  const [ate, setAte] = useState(ULTIMO_DIA_MES(2));
  const [cliente, setCliente] = useState("");
  const [editando, setEditando] = useState(null); // null | {} (nova) | linha
  const [excluindo, setExcluindo] = useState(null);
  const nomeEmp = (id) => empresas.find((e) => e.id === id)?.nome || "Terceira (sem empresa)";
  const clientes = [...new Set(pis.map((p) => (p.cliente || "").trim()).filter(Boolean))].sort((a, b) => a.localeCompare(b, "pt-BR"));
  const noPeriodo = previsoes.filter((p) => p.inicio <= ate && p.fim >= de && (!cliente || p.cliente === cliente));
  const linhas = noPeriodo.map((p) => {
    const r = recursos.find((x) => x.id === p.recurso_id);
    return { ...p, r, nome: r ? r.nome : `${p.quantidade || 1} × ${p.funcao || "função"}`, h: horasDaPrevisao(p, de, ate) };
  });
  const tot = (lista) => FAIXAS_HORA.reduce((o, [k]) => ({ ...o, [k]: lista.reduce((s, l) => s + l.h[k], 0) }), {});
  const totalGeral = tot(linhas);
  const porCliente = [...new Set(linhas.map((l) => l.cliente))].sort((a, b) => a.localeCompare(b, "pt-BR")).map((c) => ({ cliente: c, itens: linhas.filter((l) => l.cliente === c) }));
  // mesma pessoa em dois clientes ao mesmo tempo
  const conflitos = new Set();
  previsoes.forEach((a) => previsoes.forEach((b) => { if (a.id < b.id && a.recurso_id && a.recurso_id === b.recurso_id && a.inicio <= b.fim && b.inicio <= a.fim && a.dias_semana?.some?.((d) => b.dias_semana?.includes?.(d))) { conflitos.add(a.id); conflitos.add(b.id); } }));

  const excluir = async (l) => {
    const { error } = await supabase.from("previsao_horas").delete().eq("id", l.id);
    if (error) { avisar(`Não deu para excluir: ${error.message}`, "erro"); return; }
    registrarLog(usuario, "Excluiu previsão de horas", `${l.nome} · ${l.cliente} · ${fmtDia(l.inicio)}–${fmtDia(l.fim)}`);
    setExcluindo(null); recarregar();
  };

  return (
    <div className="max-w-6xl">
      {erro && <Aviso tipo="erro" className="mb-3">A tabela da previsão ainda não existe. Rode o script <strong>previsao-horas.sql</strong> no Supabase.</Aviso>}
      <div className="cartao p-4 mb-4 flex flex-wrap items-end gap-3">
        <Campo rotulo="De"><input type="date" value={de} onChange={(e) => setDe(e.target.value)} className="input" /></Campo>
        <Campo rotulo="Até"><input type="date" value={ate} onChange={(e) => setAte(e.target.value)} className="input" /></Campo>
        <div className="flex gap-1 self-end pb-0.5">
          {[["Este mês", 0], ["3 meses", 2], ["6 meses", 5]].map(([l, m]) => <button key={l} onClick={() => { setDe(PRIMEIRO_DIA_MES()); setAte(ULTIMO_DIA_MES(m)); }} className="chip">{l}</button>)}
        </div>
        <Campo rotulo="Cliente" className="min-w-[200px]">
          <Select value={cliente} onChange={(e) => setCliente(e.target.value)} className="input"><option value="">Todos os clientes</option>{clientes.map((c) => <option key={c} value={c}>{c}</option>)}</Select>
        </Campo>
        {podeEditar && <button onClick={() => setEditando({})} className="btn btn-primario ml-auto"><Icone nome="mais2" className="w-4 h-4" /> Alocar na previsão</button>}
      </div>

      <div className="grid grid-cols-2 md:grid-cols-5 gap-2 mb-4">
        {FAIXAS_HORA.map(([k, l]) => <div key={k} className="cartao p-3"><div className="texto-apoio">{l}</div><div className="font-head font-bold text-xl tabular-nums">{fmtH(totalGeral[k], 0)}</div></div>)}
        <div className="cartao p-3 bg-cyan/5"><div className="texto-apoio">Total previsto</div><div className="font-head font-bold text-xl tabular-nums text-cyan">{fmtH(FAIXAS_HORA.reduce((s, [k]) => s + totalGeral[k], 0), 0)}</div></div>
      </div>
      <div className="texto-apoio mb-3">Relatórios por cliente, empresa terceira e equipe própria, e o comparativo previsto × realizado: <a href="/relatorios/horas?visao=previsao" className="text-cyan underline">Relatórios › Horas</a>.</div>

      {carregando && <Esqueleto linhas={4} altura={52} />}
      {!carregando && !linhas.length && <EstadoVazio icone="relogio" titulo="Nada previsto no período" texto={podeEditar ? "Use \"Alocar na previsão\" para escolher os recursos, o cliente e os dias." : "Ainda não há previsão de horas neste período."} />}
      {porCliente.map((g) => {
        const t = tot(g.itens);
        return (
          <section key={g.cliente} className="cartao mb-3 overflow-hidden">
            <div className="px-4 py-2.5 bg-panel border-b border-line flex flex-wrap items-center gap-x-4 gap-y-1">
              <span className="titulo-quadro">{g.cliente}</span>
              <span className="text-xs text-muted">{g.itens.length} alocação(ões)</span>
              <span className="text-xs ml-auto tabular-nums">{FAIXAS_HORA.map(([k, l]) => `${l}: ${fmtH(t[k], 0)}`).join(" · ")}</span>
            </div>
            <div className="overflow-x-auto">
              <table className="w-full text-sm min-w-[860px]">
                <thead><tr className="text-left border-b border-line">
                  {["Recurso", "Equipe", "Período", "Dias", "Normais", "Extras", ""].map((h) => <th key={h} className="px-3 py-2 titulo-secao">{h}</th>)}
                </tr></thead>
                <tbody>
                  {g.itens.map((l) => {
                    const pi = pis.find((p) => p.id === l.pi_id);
                    return (
                      <tr key={l.id} className="border-b border-line/60 hover:bg-panel/50">
                        <td className="px-3 py-2"><div className="font-semibold">{l.nome}{conflitos.has(l.id) && <span className="selo bg-red/10 text-red ml-2" title="A mesma pessoa está prevista em outro cliente nos mesmos dias">⚠ conflito</span>}</div>
                          <div className="texto-apoio">{[l.funcao || dadosDoRecurso(l.r, usuarios).funcao, pi && pi.codigo].filter(Boolean).join(" · ")}</div></td>
                        <td className="px-3 py-2">{l.tipo === "terceira" ? nomeEmp(l.empresa_terceira_id) : "Contric (própria)"}</td>
                        <td className="px-3 py-2 whitespace-nowrap tabular-nums">{fmtDia(l.inicio)} – {fmtDia(l.fim)}<div className="texto-apoio">{JORNADAS_PREVISAO[l.jornada] || l.jornada}</div></td>
                        <td className="px-3 py-2"><div className="flex gap-0.5">{[1, 2, 3, 4, 5, 6, 0].map((d) => <span key={d} className={`w-6 text-center text-[10px] rounded ${(l.dias_semana || []).includes(d) ? (d === 0 || d === 6 ? "bg-amber/15 text-amber font-bold" : "bg-cyan/10 text-cyan font-bold") : "text-muteddim"}`}>{DIAS_SEMANA_CURTO[d].slice(0, 3)}</span>)}</div>
                          {l.trabalha_feriado && <div className="texto-apoio text-amber">+ feriados</div>}</td>
                        <td className="px-3 py-2 tabular-nums whitespace-nowrap">{fmtH(l.h.normais, 1)}<div className="texto-apoio">{l.h.diasUteis} dia(s) útil(eis)</div></td>
                        <td className="px-3 py-2 tabular-nums whitespace-nowrap">{fmtH(l.h.extrasUtil + l.h.extrasSab + l.h.extrasDom, 1)}
                          <div className="texto-apoio">{[l.h.extrasUtil && `útil ${fmtH(l.h.extrasUtil, 0)}`, l.h.extrasSab && `sáb ${fmtH(l.h.extrasSab, 0)}`, l.h.extrasDom && `dom/fer ${fmtH(l.h.extrasDom, 0)}`].filter(Boolean).join(" · ") || "—"}</div></td>
                        <td className="px-3 py-2 text-right whitespace-nowrap">{podeEditar && <>
                          <button onClick={() => setEditando(l)} className="btn btn-fantasma btn-sm" aria-label="Editar"><Icone nome="editar" className="w-4 h-4" /></button>
                          <button onClick={() => setExcluindo(l)} className="btn btn-fantasma btn-sm text-red" aria-label="Excluir"><Icone nome="lixo" className="w-4 h-4" /></button></>}</td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          </section>
        );
      })}
      {editando && <ModalPrevisao inicial={editando} recursos={recursos} empresas={empresas} pis={pis} usuarios={usuarios} usuario={usuario} clientes={clientes}
        previsoes={previsoes} podeRecursos={podeRecursos} onMudouRecursos={onMudouRecursos} onFechar={() => setEditando(null)} onSalvo={() => { setEditando(null); recarregar(); }} />}
      {excluindo && (
        <Modal titulo="Excluir da previsão?" onFechar={() => setExcluindo(null)} rodape={<><button onClick={() => setExcluindo(null)} className="btn btn-fantasma">Cancelar</button><button onClick={() => excluir(excluindo)} className="btn btn-perigo">Excluir</button></>}>
          <p className="text-sm">{excluindo.nome} · {excluindo.cliente} · {fmtDia(excluindo.inicio)} a {fmtDia(excluindo.fim)}. As horas lançadas (realizado) não são afetadas.</p>
        </Modal>
      )}
    </div>
  );
}

function ModalPrevisao({ inicial, recursos, empresas, pis, usuarios, usuario, clientes, previsoes, onFechar, onSalvo, podeRecursos, onMudouRecursos }) {
  const [gerirEquipe, setGerirEquipe] = useState(null); // "propria" | empresa
  const { avisar } = useToast();
  const edicao = !!inicial.id;
  const [cliente, setCliente] = useState(inicial.cliente || "");
  const [piId, setPiId] = useState(inicial.pi_id || "");
  const [inicio, setInicio] = useState(inicial.inicio || hojeISO());
  const [fim, setFim] = useState(inicial.fim || ULTIMO_DIA_MES(0));
  const [jornada, setJornada] = useState(inicial.jornada || "8h");
  const [dias, setDias] = useState(Array.isArray(inicial.dias_semana) ? inicial.dias_semana : [1, 2, 3, 4, 5]);
  const [feriado, setFeriado] = useState(!!inicial.trabalha_feriado);
  const [horasFds, setHorasFds] = useState(inicial.horas_fds ?? 8);
  const [extrasUtil, setExtrasUtil] = useState(inicial.extras_dia_util ?? 0);
  const [obs, setObs] = useState(inicial.observacao || "");
  const [modo, setModo] = useState(edicao ? (inicial.recurso_id ? "pessoas" : "quantidade") : "pessoas");
  const [sel, setSel] = useState(inicial.recurso_id ? [inicial.recurso_id] : []);
  const [busca, setBusca] = useState("");
  const [filtroEquipe, setFiltroEquipe] = useState(""); // "" | propria | empresa id
  const [qtds, setQtds] = useState(edicao && !inicial.recurso_id ? [{ tipo: inicial.tipo || "propria", empresa: inicial.empresa_terceira_id || "", funcao: inicial.funcao || "", quantidade: inicial.quantidade || 1 }] : [{ tipo: "propria", empresa: "", funcao: "", quantidade: 1 }]);
  const [salvando, setSalvando] = useState(false);

  const maoDeObra = recursos.filter((r) => (r.tipo === "mao_obra_propria" || r.tipo === "mao_obra_terceira") && (r.ativo !== false || sel.includes(r.id)));
  const termo = busca.trim().toLowerCase();
  const visiveis = maoDeObra.filter((r) => { const d = dadosDoRecurso(r, usuarios); return (!termo || [r.nome, d.funcao].some((c) => String(c || "").toLowerCase().includes(termo))) && (!filtroEquipe || (filtroEquipe === "propria" ? d.tipo === "propria" : d.empresaId === filtroEquipe)); })
    .sort((a, b) => a.nome.localeCompare(b.nome, "pt-BR"));
  const pisDoCliente = pis.filter((p) => (p.cliente || "").trim() === cliente).sort((a, b) => String(a.codigo).localeCompare(String(b.codigo), "pt-BR", { numeric: true }));
  const base = { inicio, fim, jornada, dias_semana: dias, trabalha_feriado: feriado, horas_fds: Number(horasFds) || 0, extras_dia_util: Number(extrasUtil) || 0 };
  const nPessoas = modo === "pessoas" ? sel.length : qtds.reduce((s, q) => s + (q.funcao ? Number(q.quantidade) || 0 : 0), 0);
  const prev = horasDaPrevisao({ ...base, quantidade: Math.max(1, nPessoas) }, null, null);
  const ocupado = (rid) => previsoes.some((p) => p.recurso_id === rid && p.id !== inicial.id && p.inicio <= fim && p.fim >= inicio);
  const ok = cliente && inicio && fim && fim >= inicio && dias.length + (feriado ? 1 : 0) > 0 && (modo === "pessoas" ? sel.length > 0 : qtds.some((q) => q.funcao && Number(q.quantidade) > 0 && (q.tipo === "propria" || q.empresa)));

  const salvar = async () => {
    if (!ok) return;
    setSalvando(true);
    const comum = { ...base, cliente, pi_id: piId || null, observacao: obs.trim() || null };
    const linhas = modo === "pessoas"
      ? sel.map((rid) => { const d = dadosDoRecurso(recursos.find((r) => r.id === rid), usuarios); return { ...comum, recurso_id: rid, tipo: d.tipo, empresa_terceira_id: d.empresaId, funcao: d.funcao || null, quantidade: 1 }; })
      : qtds.filter((q) => q.funcao && Number(q.quantidade) > 0).map((q) => ({ ...comum, recurso_id: null, tipo: q.tipo, empresa_terceira_id: q.tipo === "terceira" ? q.empresa || null : null, funcao: q.funcao, quantidade: Number(q.quantidade) }));
    let error;
    if (edicao) {
      const [primeira, ...resto] = linhas;
      ({ error } = await supabase.from("previsao_horas").update(primeira).eq("id", inicial.id));
      if (!error && resto.length) ({ error } = await supabase.from("previsao_horas").insert(resto.map((l) => ({ ...l, criado_por: usuario?.id }))));
    } else ({ error } = await supabase.from("previsao_horas").insert(linhas.map((l) => ({ ...l, criado_por: usuario?.id }))));
    setSalvando(false);
    if (error) { avisar(/previsao_horas/.test(error.message) ? "Rode o script previsao-horas.sql no Supabase." : `Não deu para salvar: ${error.message}`, "erro"); return; }
    registrarLog(usuario, edicao ? "Editou previsão de horas" : "Previsão de horas", `${cliente} · ${linhas.length} linha(s) · ${fmtDia(inicio)}–${fmtDia(fim)}`);
    avisar(edicao ? "Previsão atualizada." : `${linhas.length} alocação(ões) na previsão de ${cliente}.`);
    onSalvo();
  };

  return (
    <Modal titulo={edicao ? "Editar previsão" : "Alocar recursos na previsão"} onFechar={onFechar} largura="max-w-4xl"
      rodape={<>
        <span className="text-sm mr-auto self-center tabular-nums">{nPessoas} pessoa(s) · <strong>{fmtH(prev.normais, 0)}</strong> normais · <strong className="text-amber">{fmtH(prev.extrasUtil + prev.extrasSab + prev.extrasDom, 0)}</strong> extras</span>
        <button onClick={onFechar} className="btn btn-fantasma">Cancelar</button>
        <button onClick={salvar} disabled={!ok || salvando} className="btn btn-primario">{salvando ? "Salvando..." : edicao ? "Salvar" : "Alocar"}</button>
      </>}>
      <div className="grid grid-cols-1 md:grid-cols-2 gap-5">
        <div className="flex flex-col gap-3">
          <div className="grid grid-cols-2 gap-3">
            <Campo rotulo="Cliente *" className="col-span-2">
              <Select value={cliente} onChange={(e) => { setCliente(e.target.value); setPiId(""); }} className="input"><option value="">Escolha o cliente</option>{clientes.map((c) => <option key={c} value={c}>{c}</option>)}</Select>
            </Campo>
            <Campo rotulo="PI (opcional)" className="col-span-2">
              <Select value={piId} onChange={(e) => setPiId(e.target.value)} className="input" disabled={!cliente}><option value="">— só o cliente —</option>{pisDoCliente.map((p) => <option key={p.id} value={p.id}>{p.codigo}{p.projeto ? ` · ${p.projeto}` : ""}</option>)}</Select>
            </Campo>
            <Campo rotulo="Início *"><input type="date" value={inicio} onChange={(e) => setInicio(e.target.value)} className="input" /></Campo>
            <Campo rotulo="Fim *"><input type="date" value={fim} min={inicio} onChange={(e) => setFim(e.target.value)} className="input" /></Campo>
          </div>
          <div>
            <span className="rotulo">Jornada (horas normais)</span>
            <div className="flex flex-col gap-1">{Object.entries(JORNADAS_PREVISAO).map(([v, l]) => <label key={v} className="flex items-center gap-2 text-sm cursor-pointer"><input type="radio" checked={jornada === v} onChange={() => setJornada(v)} className="accent-cyan" /> {l}</label>)}</div>
          </div>
          <div>
            <span className="rotulo">Dias que serão trabalhados</span>
            <div className="flex flex-wrap gap-1">
              {[1, 2, 3, 4, 5, 6, 0].map((d) => <button key={d} type="button" aria-pressed={dias.includes(d)} onClick={() => setDias((x) => (x.includes(d) ? x.filter((y) => y !== d) : [...x, d]))}
                className={`chip ${dias.includes(d) ? (d === 0 || d === 6 ? "!bg-amber/15 !text-amber !border-amber/40" : "chip-ativo") : ""}`}>{DIAS_SEMANA_CURTO[d]}</button>)}
              <button type="button" aria-pressed={feriado} onClick={() => setFeriado((v) => !v)} className={`chip ${feriado ? "!bg-amber/15 !text-amber !border-amber/40" : ""}`}>Feriados</button>
            </div>
            <div className="texto-apoio mt-1">Sábado, domingo e feriado contam como <strong>hora extra</strong>. Feriados nacionais, de SP e os cadastrados em Configurações.</div>
          </div>
          <div className="grid grid-cols-2 gap-3">
            <Campo rotulo="Horas/dia em sáb, dom e feriado"><input type="number" min="0" max="24" step="0.5" value={horasFds} onChange={(e) => setHorasFds(e.target.value)} className="input" /></Campo>
            <Campo rotulo="Extras por dia útil"><input type="number" min="0" max="12" step="0.5" value={extrasUtil} onChange={(e) => setExtrasUtil(e.target.value)} className="input" /></Campo>
          </div>
          <Campo rotulo="Observação"><input value={obs} onChange={(e) => setObs(e.target.value)} className="input" placeholder="Ex.: parada de manutenção" /></Campo>
          <div className="rounded-xl bg-panel p-3 text-sm grid grid-cols-2 gap-x-3 gap-y-1 tabular-nums">
            <span>Dias úteis: <strong>{prev.diasUteis}</strong></span><span>Sábados: <strong>{prev.diasSab}</strong></span>
            <span>Dom./feriados: <strong>{prev.diasDom}</strong></span><span>Pessoas: <strong>{nPessoas}</strong></span>
            {FAIXAS_HORA.map(([k, l]) => <span key={k}>{l}: <strong>{fmtH(prev[k], 0)}</strong></span>)}
          </div>
        </div>

        <div className="flex flex-col gap-2 min-h-0">
          {!edicao && <div className="flex p-1 rounded-xl bg-panel border border-line">{[["pessoas", "Pessoas do cadastro"], ["quantidade", "Quantidade por função"]].map(([v, l]) => (
            <button key={v} type="button" onClick={() => setModo(v)} className={`flex-1 rounded-lg py-1.5 text-sm font-semibold ${modo === v ? "bg-white text-cyan shadow-sm" : "text-muted"}`}>{l}</button>))}</div>}
          {modo === "pessoas" ? (<>
            <div className="flex gap-2">
              <input value={busca} onChange={(e) => setBusca(e.target.value)} placeholder="Buscar nome ou função" className="input flex-1" />
              <Select value={filtroEquipe} onChange={(e) => setFiltroEquipe(e.target.value)} className="input w-44"><option value="" data-fixo>Todas as equipes</option><option value="propria" data-fixo>Contric (própria)</option>{empresas.map((e) => <option key={e.id} value={e.id}>{e.nome}</option>)}</Select>
            </div>
            {filtroEquipe && <button type="button" onClick={() => setGerirEquipe(filtroEquipe === "propria" ? "propria" : empresas.find((e) => e.id === filtroEquipe))} className="text-xs text-cyan underline self-start">
              Gerenciar recursos de {filtroEquipe === "propria" ? "Contric (própria)" : empresas.find((e) => e.id === filtroEquipe)?.nome} (incluir, editar, ativar)</button>}
            {gerirEquipe && <RecursosDaEquipe empresa={gerirEquipe === "propria" ? null : gerirEquipe} recursos={recursos} usuarios={usuarios} usuario={usuario} editavel={podeRecursos} onFechar={() => setGerirEquipe(null)} onMudou={onMudouRecursos} />}
            {!edicao && <div className="flex gap-2 text-xs"><button type="button" onClick={() => setSel([...new Set([...sel, ...visiveis.map((r) => r.id)])])} className="text-cyan underline">Marcar os {visiveis.length} visíveis</button><button type="button" onClick={() => setSel([])} className="text-muted underline">Limpar</button><span className="ml-auto text-muted">{sel.length} selecionado(s)</span></div>}
            <div className="border border-line rounded-xl divide-y divide-line/60 overflow-y-auto rolagem-fina max-h-[52vh]">
              {visiveis.map((r) => { const d = dadosDoRecurso(r, usuarios), on = sel.includes(r.id); return (
                <label key={r.id} className={`flex items-center gap-2 px-3 py-2 text-sm cursor-pointer ${on ? "bg-cyan/5" : "hover:bg-panel"}`}>
                  <input type={edicao ? "radio" : "checkbox"} checked={on} onChange={() => setSel(edicao ? [r.id] : on ? sel.filter((x) => x !== r.id) : [...sel, r.id])} className="accent-cyan" />
                  <span className="flex-1 min-w-0"><span className="font-semibold">{r.nome}</span><span className="block texto-apoio truncate">{[d.funcao, d.tipo === "terceira" ? (empresas.find((e) => e.id === d.empresaId)?.nome || "Terceira") : "Contric"].filter(Boolean).join(" · ")}</span></span>
                  {ocupado(r.id) && <span className="selo bg-amber/10 text-amber" title="Já está na previsão de outro cliente em parte deste período">ocupado</span>}
                </label>); })}
              {!visiveis.length && <div className="p-4 text-sm text-muteddim text-center">Nenhum recurso de mão de obra encontrado.</div>}
            </div>
          </>) : (
            <div className="flex flex-col gap-2">
              <div className="texto-apoio">Quando ainda não sabe quem vai: informe a equipe, a função e quantas pessoas.</div>
              {qtds.map((q, i) => (
                <div key={i} className="grid grid-cols-[1fr_1fr_70px_auto] gap-2 items-end rounded-xl border border-line p-2">
                  <Campo rotulo="Equipe"><Select value={q.tipo === "propria" ? "propria" : q.empresa} onChange={(e) => setQtds(qtds.map((x, k) => (k === i ? { ...x, tipo: e.target.value === "propria" ? "propria" : "terceira", empresa: e.target.value === "propria" ? "" : e.target.value } : x)))} className="input">
                    <option value="propria" data-fixo>Contric (própria)</option>{empresas.filter((e) => e.ativa !== false).map((e) => <option key={e.id} value={e.id}>{e.nome}</option>)}</Select></Campo>
                  <Campo rotulo="Função"><Select value={q.funcao} onChange={(e) => setQtds(qtds.map((x, k) => (k === i ? { ...x, funcao: e.target.value } : x)))} className="input"><option value="">Escolha</option>{FUNCOES.map((f) => <option key={f} value={f}>{f}</option>)}</Select></Campo>
                  <Campo rotulo="Qtd."><input type="number" min="1" max="200" value={q.quantidade} onChange={(e) => setQtds(qtds.map((x, k) => (k === i ? { ...x, quantidade: e.target.value } : x)))} className="input" /></Campo>
                  {!edicao && qtds.length > 1 ? <button type="button" onClick={() => setQtds(qtds.filter((_, k) => k !== i))} className="btn btn-fantasma btn-sm text-red mb-1" aria-label="Remover linha">✕</button> : <span />}
                </div>
              ))}
              {!edicao && <button type="button" onClick={() => setQtds([...qtds, { tipo: "propria", empresa: "", funcao: "", quantidade: 1 }])} className="btn btn-contorno btn-sm self-start"><Icone nome="mais2" className="w-4 h-4" /> Outra função</button>}
            </div>
          )}
        </div>
      </div>
    </Modal>
  );
}

// ======================= CUSTO POR HORA (somente master, diretor e gerentes) =======================
function CustosHora({ empresas, usuario }) {
  const { avisar } = useToast();
  const { dados: custos, carregando, erro, recarregar } = useTabela("custos_hora");
  const [equipe, setEquipe] = useState("propria"); // propria | id da empresa terceira
  const [edicoes, setEdicoes] = useState({}); // funcao → { valor_normal, valor_extra50, valor_extra100 }
  const [salvando, setSalvando] = useState(false);
  const tipo = equipe === "propria" ? "propria" : "terceira", empresaId = tipo === "terceira" ? equipe : null;
  const doGrupo = custos.filter((c) => c.tipo === tipo && (tipo === "propria" || c.empresa_terceira_id === empresaId));
  const funcoes = [...new Set([...FUNCOES, ...doGrupo.map((c) => c.funcao)])].sort((a, b) => a.localeCompare(b, "pt-BR"));
  const atual = (f) => doGrupo.find((c) => String(c.funcao).toLowerCase() === f.toLowerCase());
  const val = (f, k) => (edicoes[f]?.[k] !== undefined ? edicoes[f][k] : atual(f)?.[k] ?? "");
  const mudar = (f, k, v) => setEdicoes((e) => ({ ...e, [f]: { ...e[f], [k]: v } }));
  const trocarEquipe = (v) => { if (Object.keys(edicoes).length && !window.confirm("Descartar os valores não salvos?")) return; setEdicoes({}); setEquipe(v); };
  const salvar = async () => {
    setSalvando(true);
    let falhas = 0;
    for (const [f, e] of Object.entries(edicoes)) {
      const num = (k) => { const v = e[k] !== undefined ? e[k] : atual(f)?.[k]; return v === "" || v === null || v === undefined ? null : Number(v); };
      const dados = { tipo, empresa_terceira_id: empresaId, funcao: f, valor_normal: num("valor_normal") ?? 0, valor_extra50: num("valor_extra50"), valor_extra100: num("valor_extra100"), atualizado_por: usuario?.nome, updated_at: new Date().toISOString() };
      const ex = atual(f);
      const { error } = ex ? await supabase.from("custos_hora").update(dados).eq("id", ex.id) : await supabase.from("custos_hora").insert(dados);
      if (error) falhas++;
    }
    setSalvando(false);
    if (falhas) { avisar(`${falhas} valor(es) não foram salvos. Confira se o script previsao-horas.sql foi rodado.`, "erro"); return; }
    registrarLog(usuario, "Custos por hora", `${tipo === "propria" ? "Contric (própria)" : empresas.find((x) => x.id === empresaId)?.nome}: ${Object.keys(edicoes).length} função(ões)`);
    avisar("Custos salvos."); setEdicoes({}); recarregar();
  };
  const alterados = Object.keys(edicoes).length;
  return (
    <div className="max-w-4xl">
      <Aviso tipo="info" className="mb-3">🔒 Visível somente para Master, Diretor e Gerentes (também bloqueado no banco). Usado na previsão e no comparativo previsto × realizado em R$. Hora extra vazia = normal × 1,5 (dia útil e sábado) e × 2 (domingo e feriado).</Aviso>
      {erro && <Aviso tipo="erro" className="mb-3">Tabela de custos não encontrada. Rode o script <strong>previsao-horas.sql</strong> no Supabase.</Aviso>}
      <div className="cartao p-4 mb-3 flex flex-wrap items-end gap-3">
        <Campo rotulo="Equipe" className="min-w-[260px]">
          <Select value={equipe} onChange={(e) => trocarEquipe(e.target.value)} className="input"><option value="propria" data-fixo>Contric — funcionários próprios (por função)</option>{empresas.map((e) => <option key={e.id} value={e.id}>{e.nome} (terceira)</option>)}</Select>
        </Campo>
        <button onClick={salvar} disabled={!alterados || salvando} className="btn btn-primario ml-auto">{salvando ? "Salvando..." : `Salvar${alterados ? ` (${alterados})` : ""}`}</button>
      </div>
      {carregando ? <Esqueleto linhas={6} altura={40} /> : (
        <div className="cartao overflow-x-auto">
          <table className="w-full text-sm min-w-[620px]">
            <thead><tr className="text-left border-b border-line">
              <th className="px-3 py-2 titulo-secao">Função</th><th className="px-3 py-2 titulo-secao text-right">R$/h normal</th>
              <th className="px-3 py-2 titulo-secao text-right">R$/h extra 50% <span className="font-normal normal-case">(útil e sáb.)</span></th><th className="px-3 py-2 titulo-secao text-right">R$/h extra 100% <span className="font-normal normal-case">(dom. e feriado)</span></th>
            </tr></thead>
            <tbody>{funcoes.map((f) => (
              <tr key={f} className={`border-b border-line/60 ${edicoes[f] ? "bg-amber/5" : ""}`}>
                <td className="px-3 py-1.5 font-semibold">{f}{atual(f)?.atualizado_por && <div className="texto-apoio font-normal">{atual(f).atualizado_por}</div>}</td>
                {["valor_normal", "valor_extra50", "valor_extra100"].map((k) => (
                  <td key={k} className="px-3 py-1.5"><input type="number" min="0" step="0.01" value={val(f, k)} onChange={(e) => mudar(f, k, e.target.value)} aria-label={`${f} ${k}`}
                    placeholder={k === "valor_normal" ? "0,00" : val(f, "valor_normal") ? (Number(val(f, "valor_normal")) * (k === "valor_extra50" ? 1.5 : 2)).toFixed(2) : "auto"} className="input !py-1.5 text-right" /></td>
                ))}
              </tr>
            ))}</tbody>
          </table>
        </div>
      )}
    </div>
  );
}