"use client";

import { useState, useMemo, useEffect, useLayoutEffect, useRef } from "react";
import Link from "next/link";
import { useTabela, chamarApi } from "../lib/dados";
import { useAuth } from "../lib/AuthContext";
import { useToast } from "../lib/Toast";
import { tsLocal, diasAte as diffDias, formatarData as formatarDataIso } from "../lib/datas";
import { avancoPonderado, AREAS, STATUS_ETAPA, PRAZOS, datasAlertaEtapa, consolidarMacros, LISTA_STATUS_ETAPA } from "../lib/constantes";

import { Select, CabecalhoPagina, EstadoVazio, Modal, Aviso } from "./ui";
import Icone from "./Icone";
import { ModalQrPi } from "./LeitorQR";
import { PainelSuspenso } from "./ui";

const STATUS_COR = Object.fromEntries(Object.entries(STATUS_ETAPA).map(([k, v]) => [k, v.barra]));
const LABEL_W = 470; // planilha à esquerda: Etapa · Resp. · % · Período
// Resp.: o responsável digitado na etapa; sem ele, as iniciais de quem está alocado
const COLUNAS_PLANILHA = "minmax(0,1fr) 108px 42px 92px";
const iniciais = (nome) => String(nome || "?").trim().split(/\s+/).filter(Boolean).map((p) => p[0]).slice(0, 2).join("").toUpperCase();
const ddmm = (iso) => (iso ? `${iso.slice(8, 10)}/${iso.slice(5, 7)}` : "—");
const COR_MEDICAO = "#8E5CD9"; // mesma cor do indicador de medições do Dashboard
const COR_SINO = "#E8590C";    // alertas de prazo programados (mesma cor do botão no Configurar Cronograma)
// listas de filtro (clientes, equipes, recursos) com o mesmo visual de um campo de seleção
const ESTILO_LISTA = "input !w-auto !py-2 !text-sm max-w-[220px] truncate text-left cursor-pointer";
const ESTILO_LISTA_ATIVA = "!border-cyan/40 !text-cyan";
const PALETA_FILTRO =["#0B84A5", "#2E9E44", "#C97A21", "#8E5CD9", "#D64545", "#3D8FB5", "#B5752E", "#5C8E5C"];

function formatarData(ts) {
  return new Date(ts).toLocaleDateString("pt-BR", { day: "2-digit", month: "2-digit" });
}
// primeiro "meia-noite local" a partir de um instante qualquer — as marcas da régua
// caíam em horários quebrados (ex: 14h37) e o rótulo podia mostrar o dia errado
// "08:30" / "08:30:00" → milissegundos desde a meia-noite (padrao quando vazio)
const horaMs = (h, padrao) => { const m = /^(\d{1,2}):(\d{2})/.exec(String(h || "")); return m ? (Number(m[1]) * 60 + Number(m[2])) * 60000 : padrao; };
function proximaMeiaNoite(ts) {
  const d = new Date(ts);
  d.setHours(0, 0, 0, 0);
  if (d.getTime() < ts) d.setDate(d.getDate() + 1);
  return d.getTime();
}

// Janela "Atualizar avanço": etapas do PI em que o usuário está alocado; altera status e %.
// Grava pelo servidor (/api/avanco-etapa), que confere a alocação e registra na Auditoria.
function ModalAtualizarAvanco({ pi, etapas, todas, porOrdem, onFechar, onSalvo }) {
  const { avisar } = useToast();
  const lista = useMemo(() => {
    // ordem do cronograma: pela macro e depois pela própria etapa
    const macroDe = (e) => (e.parent_etapa_id ? todas.find((m) => m.id === e.parent_etapa_id) : e);
    return [...etapas].sort((a, b) => porOrdem(macroDe(a) || a, macroDe(b) || b) || (a.parent_etapa_id ? 1 : 0) - (b.parent_etapa_id ? 1 : 0) || porOrdem(a, b))
      .map((e) => ({ e, macro: e.parent_etapa_id ? todas.find((m) => m.id === e.parent_etapa_id)?.nome : null }));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [etapas]);
  const [valores, setValores] = useState(() => Object.fromEntries(etapas.map((e) => [e.id, { status: e.status || "nao_iniciada", percentual: e.status === "concluida" ? 100 : Number(e.percentual) || 0 }])));
  const [salvando, setSalvando] = useState(false);
  const [erro, setErro] = useState("");
  const mudar = (id, patch) => setValores((p) => {
    const v = { ...p[id], ...patch };
    if (patch.status === "concluida") v.percentual = 100;
    if (patch.status === "nao_iniciada") v.percentual = 0;
    if (patch.percentual !== undefined) {
      const n = Math.max(0, Math.min(100, Math.round(Number(patch.percentual) || 0)));
      v.percentual = patch.percentual === "" ? "" : n;
      if (n === 100 && v.status !== "concluida") v.status = "concluida";
      else if (n > 0 && n < 100 && (v.status === "nao_iniciada" || v.status === "concluida")) v.status = "em_andamento";
    }
    return { ...p, [id]: v };
  });
  const alteradas = etapas.filter((e) => {
    const v = valores[e.id];
    return v.status !== (e.status || "nao_iniciada") || Number(v.percentual) !== (e.status === "concluida" ? 100 : Number(e.percentual) || 0);
  });
  const salvar = async () => {
    setSalvando(true); setErro("");
    for (const e of alteradas) {
      const v = valores[e.id];
      const { ok, json } = await chamarApi("/api/avanco-etapa", { etapaId: e.id, status: v.status, percentual: Number(v.percentual) || 0 });
      if (!ok) { setErro(`"${e.nome}": ${json.error || "não foi possível salvar"}`); setSalvando(false); onSalvo?.(); return; }
    }
    setSalvando(false);
    avisar(`${alteradas.length} etapa(s) atualizada(s) — registrado na Auditoria.`);
    onSalvo?.();
    onFechar();
  };
  return (
    <Modal titulo={`Atualizar avanço — ${pi.codigo}`} onFechar={onFechar} largura="max-w-2xl"
      rodape={<>
        <button onClick={onFechar} className="btn btn-fantasma">Cancelar</button>
        <button onClick={salvar} disabled={!alteradas.length || salvando} className="btn btn-primario">
          {salvando ? "Salvando..." : alteradas.length ? `Salvar ${alteradas.length} alteração(ões)` : "Salvar"}
        </button>
      </>}>
      <div className="flex flex-col gap-3">
        <div className="text-sm text-muted">{pi.cliente}{pi.projeto ? ` · ${pi.projeto}` : ""}</div>
        <Aviso tipo="info">Aparecem só as etapas em que você está alocado. A alteração fica registrada na Auditoria com o seu nome.</Aviso>
        {!lista.length && <div className="text-sm text-muteddim">Nenhuma etapa para atualizar.</div>}
        <div className="flex flex-col divide-y divide-line border border-line rounded-xl">
          {lista.map(({ e, macro }) => {
            const v = valores[e.id];
            const mudou = alteradas.includes(e);
            return (
              <div key={e.id} className={`p-3 flex flex-col sm:flex-row sm:items-center gap-2.5 ${mudou ? "bg-cyan/5" : ""}`}>
                <div className="flex-1 min-w-0">
                  {macro && <div className="text-[11px] text-muteddim">{macro} ›</div>}
                  <div className="text-sm font-semibold leading-snug">{e.nome}</div>
                  <div className="text-xs text-muted">{formatarDataIso(e.data_prevista_inicio)} → {formatarDataIso(e.data_prevista_fim)}</div>
                </div>
                <div className="flex items-center gap-2 shrink-0">
                  <select value={v.status} onChange={(ev) => mudar(e.id, { status: ev.target.value })} className="input !w-auto !py-1.5" aria-label={`Status de ${e.nome}`}>
                    {LISTA_STATUS_ETAPA.map(([s, r]) => <option key={s} value={s}>{r}</option>)}
                  </select>
                  <div className="relative w-24">
                    <input type="number" inputMode="numeric" min="0" max="100" step="5" value={v.percentual}
                      onChange={(ev) => mudar(e.id, { percentual: ev.target.value })} disabled={v.status === "concluida"}
                      className="input !py-1.5 text-right pr-7" aria-label={`Percentual de ${e.nome}`} />
                    <span className="absolute right-2.5 top-1/2 -translate-y-1/2 text-xs text-muted">%</span>
                  </div>
                </div>
              </div>
            );
          })}
        </div>
        {erro && <Aviso tipo="erro">{erro}</Aviso>}
      </div>
    </Modal>
  );
}

function useFecharAoClicarFora(aberto, fechar) {
  const ref = useRef(null);
  useEffect(() => {
    if (!aberto) return;
    const aoClicar = (e) => { if (ref.current && !ref.current.contains(e.target)) fechar(); };
    document.addEventListener("mousedown", aoClicar);
    document.addEventListener("touchstart", aoClicar);
    return () => { document.removeEventListener("mousedown", aoClicar); document.removeEventListener("touchstart", aoClicar); };
  }, [aberto, fechar]);
  return ref;
}

// Visão do cronograma (página Cronograma e aba Cronograma da Página do PI).
// piFixo: mostra só aquele PI (sem escolha de PIs nem cabeçalho); acoes: botões extras no topo.
// pisFixos: vários PIs fixos (ex: as obras de um contrato, na Página do PI Pai)
export default function CronogramaVisao({ piFixo = null, pisFixos = null, acoes = null }) {
  const embutido = !!(piFixo || pisFixos);
  const { dados: pis, carregando: carregandoPis } = useTabela("pis", { order: { coluna: "codigo" } });
  const { dados: todasEtapas, recarregar: recarregarEtapas } = useTabela("etapas", { order: { coluna: "created_at" }, incluirRotas: true }); // mesma ordem de inserção do Cronograma
  // ROTAS: por padrão mostra a que está valendo (pis.rota_ativa_id; vazio = A · Base); dá para ver as outras opções
  const { dados: rotas } = useTabela("cronograma_rotas", { order: { coluna: "created_at" } });
  const [rotaVisao, setRotaVisao] = useState({}); // { piId: rotaId | null }
  const rotaValendo = (piId) => pis.find((p) => p.id === piId)?.rota_ativa_id || null;
  const rotaVista = (piId) => (piId in rotaVisao ? rotaVisao[piId] : rotaValendo(piId));
  const etapasBrutas = useMemo(() => todasEtapas.filter((e) => (e.rota_id || null) === rotaVista(e.pi_id)), [todasEtapas, rotaVisao, pis]);
  // macro-etapa = resultado das sub-etapas (datas, %, status)
  const etapas = useMemo(() => consolidarMacros(etapasBrutas), [etapasBrutas]);
  const { dados: recursos } = useTabela("recursos");
  const { dados: alocacoesRecurso } = useTabela("alocacoes_recurso");
  const [selecionarAberto, setSelecionarAberto] = useState(false);
  // TELA INTEIRA: só o cronograma com os comandos básicos (tipo, rota, escala/período) e as legendas.
  // Usa a tela inteira do navegador; onde não houver (ex: iPhone), ocupa a janela toda.
  const telaRef = useRef(null);
  const [telaInteira, setTelaInteira] = useState(false);
  useEffect(() => {
    const aoMudar = () => { if (!document.fullscreenElement) setTelaInteira(false); };
    const aoTeclar = (e) => { if (e.key === "Escape") setTelaInteira(false); };
    document.addEventListener("fullscreenchange", aoMudar); document.addEventListener("keydown", aoTeclar);
    return () => { document.removeEventListener("fullscreenchange", aoMudar); document.removeEventListener("keydown", aoTeclar); };
  }, []);
  const alternarTelaInteira = async () => {
    if (telaInteira) { setTelaInteira(false); if (document.fullscreenElement) document.exitFullscreen?.().catch(() => {}); return; }
    setTelaInteira(true);
    try { await telaRef.current?.requestFullscreen?.(); } catch { /* sem suporte: fica ocupando a janela */ }
  };
  // visualização: convencional (linha do tempo) ou Gantt — a escolha fica guardada neste navegador
  const [modoVisao, setModoVisao] = useState("convencional");
  useEffect(() => { try { const m = localStorage.getItem("contric:modoCronograma"); if (m) setModoVisao(m); } catch { /* sem armazenamento */ } }, []);
  const [qrPi, setQrPi] = useState(null); // PI com o QR Code aberto (ver / PDF / imprimir)
  const [piIds, setPiIds] = useState([]);
  // na primeira carga já mostra os PIs ativos (antes a tela abria vazia)
  const iniciouRef = useRef(false);
  useEffect(() => {
    if (iniciouRef.current || carregandoPis) return;
    iniciouRef.current = true;
    setPiIds(pisFixos ? pisFixos : piFixo ? [piFixo] : pis.filter((p) => p.status === "ativo").map((p) => p.id));
  }, [pis, carregandoPis]);
  // período visível (em dias) — a barra de rolagem desloca essa "janela" ao longo do cronograma
  const [janelaDias, setJanelaDias] = useState(60);
  const rolagemRef = useRef(null);
  const [larguraContainer, setLarguraContainer] = useState(0);
  const [rolagem, setRolagem] = useState(0);
  const [nivelPorPi, setNivelPorPi] = useState({}); // "tudo" (padrão) | "macro" | "pi"
  const nivelDe = (piId) => nivelPorPi[piId] || "tudo";
  const proximoNivel = { tudo: "macro", macro: "pi", pi: "tudo" };
  const ciclarNivel = (piId) => setNivelPorPi((p) => ({ ...p, [piId]: proximoNivel[nivelDe(piId)] }));

  // ---- filtro por equipe/recurso ----
  const [equipesDropdownAberto, setEquipesDropdownAberto] = useState(false);
  const [recursosDropdownAberto, setRecursosDropdownAberto] = useState(false);
  const [equipesDraft, setEquipesDraft] = useState([]);
  const [recursosDraft, setRecursosDraft] = useState([]);
  const [filtroAtivo, setFiltroAtivo] = useState({ equipes: [], recursos: [] });
  const toggleEquipeDraft = (a) => setEquipesDraft((p) => p.includes(a) ? p.filter((x) => x !== a) : [...p, a]);
  const toggleRecursoDraft = (id) => setRecursosDraft((p) => p.includes(id) ? p.filter((x) => x !== id) : [...p, id]);
  // listas de filtro: abrem em primeiro plano (PainelSuspenso), presas ao botão
  const equipesRef = useRef(null);
  const recursosRef = useRef(null);
  // ---- filtro por cliente (texto, sem diferenciar maiúsculas/minúsculas) ----
  const chaveCliente = (c) => (c || "").trim().toLocaleLowerCase("pt-BR");
  const [clientesDropdownAberto, setClientesDropdownAberto] = useState(false);
  const [clientesDraft, setClientesDraft] = useState([]); // chaves normalizadas
  const [clientesAtivos, setClientesAtivos] = useState([]);
  const toggleClienteDraft = (k) => setClientesDraft((p) => p.includes(k) ? p.filter((x) => x !== k) : [...p, k]);
  const clientesRef = useRef(null);
  // uma opção por cliente (agrupa grafias como "ACME" e "Acme"), exibindo a primeira grafia encontrada
  const clientes = useMemo(() => {
    const mapa = new Map();
    pis.forEach((p) => { const k = chaveCliente(p.cliente); if (k && !mapa.has(k)) mapa.set(k, p.cliente.trim()); });
    return [...mapa].map(([chave, nome]) => ({ chave, nome })).sort((a, b) => a.nome.localeCompare(b.nome, "pt-BR", { sensitivity: "base" }));
  }, [pis]);
  const fecharListas = () => { setEquipesDropdownAberto(false); setRecursosDropdownAberto(false); setClientesDropdownAberto(false); };

  const aplicarFiltro = () => { setFiltroAtivo({ equipes: equipesDraft, recursos: recursosDraft }); setClientesAtivos(clientesDraft); fecharListas(); };
  const limparFiltro = () => { setEquipesDraft([]); setRecursosDraft([]); setClientesDraft([]); setClientesAtivos([]); setFiltroAtivo({ equipes: [], recursos: [] }); };

  // cada equipe/recurso selecionado no filtro ganha uma cor fixa (mesma ordem: equipes depois recursos)
  const itensFiltro = useMemo(() => {
    const nomeRecurso = (id) => recursos.find((r) => r.id === id)?.nome || "?";
    const lista = [
      ...filtroAtivo.equipes.map((a) => ({ tipo: "equipe", valor: a, rotulo: a })),
      ...filtroAtivo.recursos.map((id) => ({ tipo: "recurso", valor: id, rotulo: nomeRecurso(id) })),
    ];
    return lista.map((it, i) => ({ ...it, cor: PALETA_FILTRO[i % PALETA_FILTRO.length] }));
  }, [filtroAtivo, recursos]);

  const sobrepoePeriodo = (iniA, fimA, iniB, fimB) => iniA && fimA && iniB && fimB && iniA <= fimB && iniB <= fimA;
  const recursoBateNaEtapa = (recursoId, etapa) => alocacoesRecurso.some((al) => {
    if (al.recurso_id !== recursoId) return false;
    if (al.etapa_id) return al.etapa_id === etapa.id; // alocação feita direto na etapa (Cronograma)
    // alocação feita por PI + período (tela Recursos, sem etapa específica) — vale se o período cruza com a etapa
    // contrato: alocação no PI Pai vale para as etapas de todas as obras (filhos) no mesmo período
    const piDaEtapa = pis.find((p) => p.id === etapa.pi_id);
    return (al.pi_id === etapa.pi_id || (piDaEtapa?.pi_pai_id && al.pi_id === piDaEtapa.pi_pai_id)) &&
      sobrepoePeriodo(al.periodo_inicio, al.periodo_fim, etapa.data_prevista_inicio, etapa.data_prevista_fim);
  });

  // equipe "bate" na etapa se a etapa é da área OU se tem alocado um recurso daquela equipe
  const equipeBateNaEtapa = (equipe, etapa) =>
    (etapa.areas || []).includes(equipe) ||
    recursos.some((r) => (r.equipes || []).includes(equipe) && recursoBateNaEtapa(r.id, etapa));
  const itemBateNaEtapa = (it, etapa) => it.tipo === "equipe" ? equipeBateNaEtapa(it.valor, etapa) : recursoBateNaEtapa(it.valor, etapa);
  const itensQueBatemNaEtapa = (etapa) => itensFiltro.filter((it) => itemBateNaEtapa(it, etapa));

  // ---- Meus PIs: obras em que o recurso do usuário está alocado em ao menos uma etapa ----
  const { usuario } = useAuth();
  const meusRecursos = useMemo(() => recursos.filter((r) => usuario?.id && r.usuario_id === usuario.id).map((r) => r.id), [recursos, usuario?.id]);
  // etapas em que estou alocado e que posso atualizar (macro com sub-etapas é calculada: ficam as subs).
  // Alocação na macro vale para as sub-etapas dela.
  const minhasEtapas = useMemo(() => {
    if (!meusRecursos.length) return [];
    const temSubs = new Set(etapas.filter((e) => e.parent_etapa_id).map((e) => e.parent_etapa_id));
    const bate = (e) => meusRecursos.some((rid) => recursoBateNaEtapa(rid, e) || (e.parent_etapa_id && alocacoesRecurso.some((al) => al.recurso_id === rid && al.etapa_id === e.parent_etapa_id)));
    return etapas.filter((e) => !temSubs.has(e.id) && bate(e));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [etapas, meusRecursos, alocacoesRecurso]);
  const meusPis = useMemo(() => new Set(minhasEtapas.map((e) => e.pi_id)), [minhasEtapas]);
  const [soMeus, setSoMeus] = useState(false);
  const [atualizandoPi, setAtualizandoPi] = useState(null); // PI com a janela "Atualizar avanço" aberta

  const pisBase = pis.filter((p) => (soMeus ? meusPis.has(p.id) : piIds.includes(p.id)) && (clientesAtivos.length === 0 || clientesAtivos.includes(chaveCliente(p.cliente))));
  // contrato: PI Pai selecionado traz as obras dele (o pai só consolida)
  const idsBase = new Set(pisBase.map((p) => p.id));
  const pisSelecionados = pis.filter((p) => idsBase.has(p.id) || (p.pi_pai_id && idsBase.has(p.pi_pai_id) && !soMeus));
  // linhas do quadro: PI comum, ou grupo { pai, obras } quando há obras de um contrato
  const grupos = useMemo(() => {
    const porPai = new Map();
    const saida = [];
    pisSelecionados.forEach((p) => {
      if (p.pi_pai_id && pis.some((x) => x.id === p.pi_pai_id)) {
        if (!porPai.has(p.pi_pai_id)) { const g = { pai: pis.find((x) => x.id === p.pi_pai_id), obras: [] }; porPai.set(p.pi_pai_id, g); saida.push(g); }
        porPai.get(p.pi_pai_id).obras.push(p);
      } else if (!pis.some((x) => x.pi_pai_id === p.id)) saida.push({ pi: p });
    });
    // o pai entra no lugar dele na ordem (pelo código), mesmo quando só as obras foram escolhidas
    const cod = (g) => String((g.pi || g.pai).codigo || "");
    saida.forEach((g) => g.obras?.sort((a, b) => String(a.codigo).localeCompare(String(b.codigo), "pt-BR", { numeric: true })));
    return saida.sort((a, b) => cod(a).localeCompare(cod(b), "pt-BR", { numeric: true }));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [pisSelecionados.map((p) => p.id).join(","), pis]);
  // nível do contrato: "pi" (só o total) → "obras" (uma linha por obra, padrão) → "aberto" (todas as obras abertas)
  const [nivelContrato, setNivelContrato] = useState({});
  const [obrasAbertas, setObrasAbertas] = useState({}); // obra aberta individualmente no nível "obras"
  const nivelC = (paiId) => nivelContrato[paiId] || "obras";
  const ciclarContrato = (paiId) => setNivelContrato((p) => ({ ...p, [paiId]: { pi: "obras", obras: "aberto", aberto: "pi" }[nivelC(paiId)] }));
  const alternarObra = (id) => setObrasAbertas((p) => ({ ...p, [id]: !p[id] }));
  const idsVisiveis = pisSelecionados.map((p) => p.id);
  const etapasDosPis = etapas.filter((e) => idsVisiveis.includes(e.pi_id));
  // monta a lista na mesma ordem de criação do Cronograma: cada macro-etapa
  // seguida imediatamente das suas sub-etapas (também na ordem em que foram criadas)
  const porOrdem = (a, b) => (a.ordem ?? 999999) - (b.ordem ?? 999999) || String(a.created_at || "").localeCompare(String(b.created_at || ""));
  const itensOrdenados = (piId) => {
    const doPi = etapasDosPis.filter((e) => e.pi_id === piId);
    const macros = doPi.filter((e) => !e.parent_etapa_id).sort(porOrdem);
    return macros.flatMap((m) => [
      { ...m, nivel: 0 },
      ...doPi.filter((e) => e.parent_etapa_id === m.id).sort(porOrdem).flatMap((s) => [
        { ...s, nivel: 1 },
        ...doPi.filter((d) => d.parent_etapa_id === s.id).sort(porOrdem).map((d) => ({ ...d, nivel: 2 })),
      ]),
    ]);
  };

  const periodoTotalDoPi = (piId) => {
    const doPi = etapasDosPis.filter((e) => e.pi_id === piId);
    const tempos = doPi.flatMap((e) => [
      tsLocal(e.data_prevista_inicio),
      tsLocal(e.data_prevista_fim),
    ]).filter(Boolean);
    if (tempos.length === 0) return null;
    return { inicio: Math.min(...tempos), fim: Math.max(...tempos) + 86400000 };
  };

  const escala = useMemo(() => {
    if (etapasDosPis.length === 0) {
      const hoje = new Date();
      return { min: hoje.getTime(), max: hoje.getTime() + 14 * 86400000 };
    }
    const tempos = etapasDosPis.flatMap((e) => [
      tsLocal(e.data_prevista_inicio),
      tsLocal(e.data_prevista_fim),
    ]).filter(Boolean);
    const min = Math.min(...tempos), max = Math.max(...tempos) + 86400000;
    const folga = Math.max((max - min) * 0.04, 2 * 86400000);
    return { min: min - folga, max: max + folga };
  }, [etapasDosPis]);

  const span = escala.max - escala.min || 1;
  const spanDias = span / 86400000;
  // celular/tela estreita: planilha compacta (só Etapa e %), para sobrar espaço às barras
  const compacto = larguraContainer > 0 && larguraContainer < 760;
  const LW = compacto ? 200 : LABEL_W;
  const COLUNAS = compacto ? "minmax(0,1fr) 36px" : COLUNAS_PLANILHA;
  const larguraVisivel = Math.max(300, (larguraContainer || 900) - LW);
  // "Tudo" (janelaDias = null) encaixa o cronograma inteiro na tela, sem rolagem
  const pxPorDia = janelaDias ? larguraVisivel / janelaDias : larguraVisivel / spanDias;
  const largura = Math.max(larguraVisivel, spanDias * pxPorDia);
  const hojeX = ((Date.now() - escala.min) / span) * largura;
  const rolagemMax = Math.max(0, largura - larguraVisivel);
  const inicioVisivel = escala.min + (rolagem / pxPorDia) * 86400000;
  const fimVisivel = inicioVisivel + (larguraVisivel / pxPorDia) * 86400000;

  // mede a largura disponível (muda ao redimensionar a janela ou abrir/fechar a barra lateral)
  const temGrafico = pisSelecionados.length > 0;
  useEffect(() => {
    const el = rolagemRef.current;
    if (!el) return;
    const medir = () => setLarguraContainer(el.clientWidth);
    medir();
    const ro = new ResizeObserver(medir);
    ro.observe(el);
    window.addEventListener("resize", medir);
    return () => { ro.disconnect(); window.removeEventListener("resize", medir); };
  }, [temGrafico]);
  // garantia extra: confere a largura a cada renderização (só atualiza se mudou)
  useLayoutEffect(() => {
    const w = rolagemRef.current?.clientWidth;
    if (w && w !== larguraContainer) setLarguraContainer(w);
  });

  const rolarPara = (x, suave = true) => {
    const el = rolagemRef.current;
    if (!el) return;
    el.scrollTo({ left: Math.max(0, Math.min(rolagemMax, x)), behavior: suave ? "smooth" : "auto" });
  };
  const irParaHoje = (suave = true) => rolarPara(hojeX - larguraVisivel / 2, suave);

  // ao abrir (ou trocar o período), centraliza no dia de hoje
  const centralizouRef = useRef("");
  useEffect(() => {
    const chave = `${janelaDias}|${piIds.join(",")}|${Math.round(largura)}`;
    if (!temGrafico || !larguraContainer || centralizouRef.current === chave) return;
    centralizouRef.current = chave;
    setTimeout(() => irParaHoje(false), 0);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [janelaDias, piIds, largura, larguraContainer, temGrafico]);

  const OPCOES_JANELA = [[14, "2 sem."], [30, "1 mês"], [60, "2 meses"], [90, "3 meses"], [180, "6 meses"], [null, "Tudo"]];
  const idxJanela = OPCOES_JANELA.findIndex(([v]) => v === janelaDias);
  const aproximar = () => idxJanela > 0 && setJanelaDias(OPCOES_JANELA[idxJanela - 1][0]);
  const afastar = () => idxJanela < OPCOES_JANELA.length - 1 && setJanelaDias(OPCOES_JANELA[idxJanela + 1][0]);

  // ---- indicadores e ritmo (sobre os PIs e filtros aplicados) ----
  const hojeIso = new Date().toLocaleDateString("sv-SE");
  const maisDias = (n) => { const d = new Date(`${hojeIso}T12:00:00`); d.setDate(d.getDate() + n); return d.toLocaleDateString("sv-SE"); };
  // indicadores e ritmo contam as etapas de trabalho (sub-etapas e macros sem subs), sem repetir a macro calculada
  const folhas = etapasDosPis.filter((e) => !e.calculada);
  const abertas = folhas.filter((e) => e.status !== "concluida" && e.data_prevista_fim);
  const vencidas = abertas.filter((e) => e.data_prevista_fim < hojeIso);
  const vencem7 = abertas.filter((e) => e.data_prevista_fim >= hojeIso && e.data_prevista_fim <= maisDias(7));
  const alertasSemana = etapasDosPis.filter((e) => e.status !== "concluida").flatMap((e) => datasAlertaEtapa(e).filter((a) => a.data >= hojeIso && a.data <= maisDias(6)));
  const mesAtual = hojeIso.slice(0, 7);
  const medicoesMes = etapasDosPis.filter((e) => e.medicao && (e.data_prevista_fim || "").startsWith(mesAtual));
  const valorMedicoes = medicoesMes.reduce((s, e) => s + (Number(e.medicao_valor) || 0), 0);
  const nomePi = (id) => pis.find((p) => p.id === id)?.codigo || "";
  const indicadores = [
    { valor: vencidas.length, titulo: vencidas.length === 1 ? "Etapa vencida" : "Etapas vencidas", sub: vencidas.length ? vencidas.slice(0, 2).map((e) => `${e.nome} · ${nomePi(e.pi_id)}`).join(" · ") : "nenhuma", cor: "#D64545", fundo: "#FDECEC" },
    { valor: vencem7.length, titulo: "Vencem em 7 dias", sub: `${new Set(vencem7.map((e) => e.pi_id)).size} PI(s)`, cor: "#B86E00", fundo: "#FDF4E3" },
    { valor: alertasSemana.length, titulo: "Alertas nesta semana", sub: `${alertasSemana.filter((a) => a.data === hojeIso).length} hoje`, cor: COR_SINO, fundo: "#FDF0E7" },
    { valor: medicoesMes.length, titulo: "Medições no mês", sub: valorMedicoes ? `R$ ${valorMedicoes.toLocaleString("pt-BR", { maximumFractionDigits: 0 })} previstos` : "no período do mês", cor: COR_MEDICAO, fundo: "#F3EDFC" },
  ];
  // ritmo: % do prazo já decorrido × % concluído das etapas em andamento
  const [ritmoTodas, setRitmoTodas] = useState(false);
  const ritmo = folhas.filter((e) => e.status !== "concluida" && e.data_prevista_inicio && e.data_prevista_fim && e.data_prevista_inicio <= hojeIso)
    .map((e) => {
      const ini = tsLocal(e.data_prevista_inicio), fim = tsLocal(e.data_prevista_fim) + 86400000;
      const tempo = Math.max(0, Math.min(100, Math.round(((Date.now() - ini) / (fim - ini)) * 100)));
      const feito = Math.round(Number(e.percentual) || 0), dif = feito - tempo;
      const sit = dif >= 5 ? ["Adiantada", "#2E9E44", "#E7F5EA"] : dif >= -10 ? ["No ritmo", "#0B84A5", "#E6F3F7"] : ["Atrasando", "#D64545", "#FDECEC"];
      return { e, tempo, feito, dif, sit };
    }).sort((a, b) => a.dif - b.dif);
  // quem está alocado na etapa (iniciais na coluna Resp.)
  // macro com sub-etapas: quem está alocado em qualquer uma das subs
  const pessoasDaEtapa = (etapa) => {
    const subs = etapa.calculada ? etapasDosPis.filter((s) => s.parent_etapa_id === etapa.id) : [];
    return recursos.filter((r) => recursoBateNaEtapa(r.id, etapa) || subs.some((s) => recursoBateNaEtapa(r.id, s)));
  };

  const marcas = useMemo(() => {
    // espaçamento das datas da régua conforme o zoom: pelo menos ~56px entre rótulos
    const passo = [1, 2, 3, 7, 14, 30, 60].find((p) => p * pxPorDia >= 56) || 90;
    const arr = [];
    for (let t = proximaMeiaNoite(escala.min); t <= escala.max; ) { arr.push(t); const d = new Date(t); d.setDate(d.getDate() + passo); t = d.getTime(); }
    return arr;
  }, [escala, pxPorDia]);

  return (
    <>
      <div className={embutido ? "" : "p-4 md:p-8"}>
        {embutido && acoes && <div className="flex flex-wrap justify-end gap-2 mb-3">{acoes}</div>}
        {!embutido && <CabecalhoPagina
          titulo="Cronograma"
          subtitulo="Visão multi-PI, para acompanhamento e apresentação."
          acoes={<>
            {/* contrato: mostra só as obras (PIs filhos) de um PI Pai */}
            {pis.some((p) => p.pi_pai_id) && (
              <Select value="" onChange={(e) => { const id = e.target.value; if (!id) return; setSoMeus(false); setPiIds(pis.filter((p) => p.pi_pai_id === id).map((p) => p.id)); }}
                className="input !w-auto !py-2 !text-sm" aria-label="Mostrar as obras de um contrato">
                <option value="">Contrato…</option>
                {pis.filter((p) => pis.some((f) => f.pi_pai_id === p.id)).map((p) => <option key={p.id} value={p.id}>{p.codigo} — {pis.filter((f) => f.pi_pai_id === p.id).length} obras</option>)}
              </Select>
            )}
            {meusRecursos.length > 0 && (
              <button onClick={() => setSoMeus((v) => !v)} aria-pressed={soMeus}
                className={`btn ${soMeus ? "btn-primario" : "btn-contorno"}`} title="Só os PIs em que você está alocado em ao menos uma etapa">
                <Icone nome="usuarios" className="w-4 h-4" /> Meus PIs ({meusPis.size})
              </button>
            )}
            <button onClick={() => { setSoMeus(false); setSelecionarAberto(true); }} className={`btn btn-contorno ${soMeus ? "" : "!border-cyan !text-cyan hover:!bg-cyan/5"}`}>
              <Icone nome="buscar" className="w-4 h-4" /> PIs ({soMeus ? meusPis.size : piIds.length} de {pis.length})
            </button>
          </>}
        />}

        {/* ---- indicadores ---- */}
        {pisSelecionados.length > 0 && (
          <div className="grid grid-cols-2 lg:grid-cols-4 gap-3 mb-4">
            {indicadores.map((k) => (
              <div key={k.titulo} className="cartao p-3.5 flex items-center gap-3 min-w-0">
                <span className="min-w-[44px] h-11 px-2 rounded-xl flex items-center justify-center font-head font-extrabold text-xl tabular-nums" style={{ background: k.fundo, color: k.cor }}>{k.valor}</span>
                <span className="min-w-0">
                  <span className="block text-sm font-semibold">{k.titulo}</span>
                  <span className="block text-xs text-muted truncate" title={k.sub}>{k.sub}</span>
                </span>
              </div>
            ))}
          </div>
        )}

        {/* ---- filtro por equipe / recurso ---- */}
        <div className="cartao flex flex-wrap items-center gap-2 mb-4 p-3">
          <div className="relative" ref={clientesRef}>
            <button onClick={() => { const abrir = !clientesDropdownAberto; fecharListas(); setClientesDropdownAberto(abrir); }} className={`${ESTILO_LISTA} ${clientesDraft.length ? ESTILO_LISTA_ATIVA : ""}`}>
              {clientesDraft.length > 0 ? `Clientes (${clientesDraft.length})` : "Todos os clientes"} ▾
            </button>
            <PainelSuspenso ancoraRef={clientesRef} aberto={clientesDropdownAberto} onFechar={() => setClientesDropdownAberto(false)}>
                {clientes.length === 0 && <div className="text-sm text-muteddim px-2 py-1.5">Nenhum cliente cadastrado.</div>}
                {clientes.map((c) => (
                  <label key={c.chave} className="flex items-center gap-2 px-2 py-1.5 text-sm cursor-pointer rounded-lg hover:bg-panel">
                    <input type="checkbox" className="accent-cyan" checked={clientesDraft.includes(c.chave)} onChange={() => toggleClienteDraft(c.chave)} />
                    <span className="truncate">{c.nome}</span>
                  </label>
                ))}
              </PainelSuspenso>
          </div>

          <div className="relative" ref={equipesRef}>
            <button onClick={() => { const abrir = !equipesDropdownAberto; fecharListas(); setEquipesDropdownAberto(abrir); }} className={`${ESTILO_LISTA} ${equipesDraft.length ? ESTILO_LISTA_ATIVA : ""}`}>
              {equipesDraft.length > 0 ? `Equipes (${equipesDraft.length})` : "Todas as equipes"} ▾
            </button>
            <PainelSuspenso ancoraRef={equipesRef} aberto={equipesDropdownAberto} onFechar={() => setEquipesDropdownAberto(false)}>
                {AREAS.map((a) => (
                  <label key={a} className="flex items-center gap-2 px-2 py-1.5 text-sm cursor-pointer rounded-lg hover:bg-panel">
                    <input type="checkbox" className="accent-cyan" checked={equipesDraft.includes(a)} onChange={() => toggleEquipeDraft(a)} />
                    {a}
                  </label>
                ))}
              </PainelSuspenso>
          </div>

          <div className="relative" ref={recursosRef}>
            <button onClick={() => { const abrir = !recursosDropdownAberto; fecharListas(); setRecursosDropdownAberto(abrir); }} className={`${ESTILO_LISTA} ${recursosDraft.length ? ESTILO_LISTA_ATIVA : ""}`}>
              {recursosDraft.length > 0 ? `Recursos (${recursosDraft.length})` : "Todos os recursos"} ▾
            </button>
            <PainelSuspenso ancoraRef={recursosRef} aberto={recursosDropdownAberto} onFechar={() => setRecursosDropdownAberto(false)}>
                {recursos.length === 0 && <div className="text-sm text-muteddim px-2 py-1.5">Nenhum recurso cadastrado.</div>}
                {/* encadeado: com equipes marcadas, só os recursos dessas equipes (e os já marcados) */}
                {recursos.filter((r) => !equipesDraft.length || recursosDraft.includes(r.id) || (r.equipes || []).some((a) => equipesDraft.includes(a))).map((r) => (
                  <label key={r.id} className="flex items-center gap-2 px-2 py-1.5 text-sm cursor-pointer rounded-lg hover:bg-panel">
                    <input type="checkbox" className="accent-cyan" checked={recursosDraft.includes(r.id)} onChange={() => toggleRecursoDraft(r.id)} />
                    <span className="truncate">{r.nome}</span>
                  </label>
                ))}
              </PainelSuspenso>
          </div>

          <button onClick={aplicarFiltro} className="btn btn-primario btn-sm !py-2">Filtrar</button>
          {(itensFiltro.length > 0 || clientesAtivos.length > 0 || clientesDraft.length > 0 || equipesDraft.length > 0 || recursosDraft.length > 0) && (
            <button onClick={limparFiltro} className="btn btn-fantasma btn-sm !py-2">Limpar filtro</button>
          )}

          {itensFiltro.length > 0 && (
            <div className="flex flex-wrap items-center gap-1.5 sm:ml-2">
              {itensFiltro.map((it) => (
                <span key={it.tipo + it.valor} className="text-xs font-semibold px-2.5 py-1 rounded-full text-white" style={{ background: it.cor }}>
                  {it.rotulo}
                </span>
              ))}
            </div>
          )}

          <div className="flex flex-wrap items-center gap-3 text-xs text-muted w-full lg:w-auto lg:ml-auto pt-1 lg:pt-0">
            {Object.entries(STATUS_ETAPA).map(([k, v]) => (
              <span key={k} className="flex items-center gap-1.5"><span className="w-3 h-2 rounded-sm" style={{ background: v.barra }} />{v.rotulo}</span>
            ))}
            <span className="flex items-center gap-1.5"><span className="w-px h-3 bg-red" />Hoje</span>
            <span className="flex items-center gap-1.5">
              <span className="w-3 h-3 flex items-center justify-center text-white text-[7px] font-bold" style={{ background: COR_MEDICAO, borderRadius: 2, transform: "rotate(45deg)" }}><span style={{ transform: "rotate(-45deg)" }}>M</span></span>
              Medição (fim do período)
            </span>
            <span className="flex items-center gap-1.5">
              <span className="w-4 h-4 rounded-full text-white flex items-center justify-center" style={{ background: COR_SINO }}><Icone nome="sino" className="w-2.5 h-2.5" /></span>
              Alerta de prazo por e-mail
            </span>
          </div>
        </div>

        {!carregandoPis && pisSelecionados.length === 0 && (
          <EstadoVazio icone="linhaTempo" titulo="Nenhum PI selecionado" texto="Escolha quais PIs aparecem no cronograma."
            acao={<button onClick={() => setSelecionarAberto(true)} className="btn btn-primario">Selecionar PIs</button>} />
        )}
        {pisSelecionados.length > 0 && (
          <div className="text-xs text-muteddim mb-2">Clique no nome de um PI para alternar: tudo (macro + sub-etapas) → só macro-etapas → contraído.</div>
        )}

        <div ref={telaRef} className={telaInteira ? "fixed inset-0 z-[200] bg-white overflow-auto p-3 flex flex-col" : ""}>
        {pisSelecionados.length > 0 && (
          <div className="flex flex-wrap items-center gap-1 mb-2" role="group" aria-label="Tipo de visualização">
            {[["convencional", "Convencional"], ["gantt", "Gantt"]].map(([v, l]) => (
              <button key={v} onClick={() => { setModoVisao(v); try { localStorage.setItem("contric:modoCronograma", v); } catch { /* sem armazenamento */ } }}
                className={`btn btn-sm !py-1.5 ${modoVisao === v ? "btn-primario" : "btn-contorno"}`}>{l}</button>
            ))}
            <button onClick={alternarTelaInteira} className="btn btn-sm !py-1.5 ml-auto border border-navy/40 text-navy bg-navy/5 hover:bg-navy/10 font-bold"
              title={telaInteira ? "Voltar à página (Esc)" : "Mostrar só o cronograma, ocupando a tela inteira"}>
              {telaInteira ? "✕ SAIR DA TELA INTEIRA" : "⛶ TELA INTEIRA"}
            </button>
            {telaInteira && (
              <div className="w-full flex flex-wrap items-center gap-3 text-xs text-muted pt-1.5">
                {Object.entries(STATUS_ETAPA).map(([k, s]) => (
                  <span key={k} className="flex items-center gap-1.5"><span className="w-3 h-2 rounded-sm" style={{ background: s.barra }} />{s.rotulo}</span>
                ))}
                <span className="flex items-center gap-1.5"><span className="w-px h-3 bg-red" />Hoje</span>
                <span className="flex items-center gap-1.5"><span className="w-3 h-3" style={{ background: COR_MEDICAO, borderRadius: 2, transform: "rotate(45deg)" }} />Medição</span>
                <span className="flex items-center gap-1.5"><span className="w-4 h-4 rounded-full text-white flex items-center justify-center" style={{ background: COR_SINO }}><Icone nome="sino" className="w-2.5 h-2.5" /></span>Alerta de prazo</span>
                <span className="flex items-center gap-1.5"><span className="w-4 h-3" style={{ background: "rgba(21,128,61,.25)" }} />Parada/shutdown</span>
                <span className="flex items-center gap-1.5"><span className="w-3 h-3 rounded-sm bg-[#E8590C]" />Rota alternativa</span>
              </div>
            )}
          </div>
        )}
        {pisSelecionados.length > 0 && rotas.some((r) => pisSelecionados.some((p) => p.id === r.pi_id)) && (() => {
          const nomes = [...new Set(rotas.filter((r) => pisSelecionados.some((p) => p.id === r.pi_id)).map((r) => r.nome))].sort((a, b) => a.localeCompare(b, "pt-BR", { numeric: true }));
          const alternativas = pisSelecionados.filter((p) => rotaVista(p.id) !== rotaValendo(p.id));
          const aplicar = (nome) => setRotaVisao(nome === "__valendo" ? {} : Object.fromEntries(pisSelecionados.map((p) => {
            const r = nome === "__base" ? null : rotas.find((x) => x.pi_id === p.id && x.nome === nome);
            return [p.id, r === undefined ? rotaValendo(p.id) : r ? r.id : null];
          })));
          return (
            <div className={`flex flex-wrap items-center gap-2 mb-2 rounded-xl px-3 py-2 border ${alternativas.length ? "border-[#E8590C] bg-[#E8590C]/10" : "border-line bg-panel/50"}`}>
              <span className="text-xs font-semibold text-muted">Rota exibida:</span>
              <Select value="" onChange={(e) => e.target.value && aplicar(e.target.value)} className="input !w-auto !py-1 !text-sm" aria-label="Escolher a rota exibida">
                <option value="">Escolher…</option>
                <option data-fixo value="__valendo">✓ A que está valendo (padrão)</option>
                <option data-fixo value="__base">A · Base</option>
                {nomes.map((n) => <option key={n} value={n}>{n}</option>)}
              </Select>
              {alternativas.length > 0
                ? <span className="text-sm font-bold text-[#E8590C]">⚠ ROTA ALTERNATIVA em {alternativas.map((p) => p.codigo).join(", ")} — não é a que está valendo</span>
                : <span className="text-xs text-green font-semibold">✓ Mostrando a rota que está valendo</span>}
              <span className="text-[11px] text-muted w-full">Também dá para trocar a rota de cada PI nos botões do cabeçalho dele. Se a rota escolhida não existir num PI, ele continua na que está valendo.</span>
            </div>
          );
        })()}
        {modoVisao === "gantt" && pisSelecionados.length > 0 && (
          <GanttVisao pis={pisSelecionados} todosPis={pis} etapas={etapasDosPis} rotaAlt={(piId) => (rotaVista(piId) !== rotaValendo(piId) ? rotas.find((r) => r.id === rotaVista(piId))?.nome || "A · Base" : null)} />
        )}
        {modoVisao !== "gantt" && pisSelecionados.length > 0 && (
          <div className="cartao px-3 py-2.5 mb-2 flex flex-wrap items-center gap-x-3 gap-y-2 sticky top-[calc(3.5rem+env(safe-area-inset-top))] md:top-0 z-30">
            {/* período visível */}
            <div className="flex items-center gap-1" role="group" aria-label="Período visível">
              <button onClick={afastar} disabled={idxJanela === OPCOES_JANELA.length - 1} className="btn btn-contorno btn-sm !px-2.5" title="Mostrar um período maior" aria-label="Diminuir zoom">−</button>
              <select value={janelaDias ?? ""} onChange={(e) => setJanelaDias(e.target.value ? Number(e.target.value) : null)}
                className="input !w-auto !py-1.5 !text-sm font-semibold" aria-label="Período visível">
                {OPCOES_JANELA.map(([v, l]) => <option key={l} value={v ?? ""}>{l}</option>)}
              </select>
              <button onClick={aproximar} disabled={idxJanela === 0} className="btn btn-contorno btn-sm !px-2.5" title="Mostrar um período menor (mais detalhe)" aria-label="Aumentar zoom">+</button>
            </div>

            {/* barra de rolagem do período */}
            <div className="flex items-center gap-2 flex-1 min-w-[260px]">
              <button onClick={() => rolarPara(rolagem - larguraVisivel * 0.8)} disabled={rolagem <= 0} className="btn btn-contorno btn-sm !px-2" aria-label="Período anterior">
                <Icone nome="voltar" className="w-4 h-4" />
              </button>
              <input type="range" min="0" max={Math.max(1, Math.round(rolagemMax))} step="1" value={Math.round(rolagem)} disabled={rolagemMax <= 0}
                onChange={(e) => rolarPara(Number(e.target.value), false)}
                className="flex-1 accent-cyan h-2 cursor-pointer disabled:cursor-default disabled:opacity-40" aria-label="Deslocar o período visível" />
              <button onClick={() => rolarPara(rolagem + larguraVisivel * 0.8)} disabled={rolagem >= rolagemMax - 1} className="btn btn-contorno btn-sm !px-2" aria-label="Próximo período">
                <Icone nome="seta" className="w-4 h-4" />
              </button>
              <button onClick={() => irParaHoje()} className="btn btn-contorno btn-sm !border-red/40 !text-red hover:!bg-red/5">Hoje</button>
            </div>

            <div className="text-xs text-muted whitespace-nowrap">
              <span className="font-semibold text-textmain">{new Date(inicioVisivel).toLocaleDateString("pt-BR")}</span> a <span className="font-semibold text-textmain">{new Date(fimVisivel).toLocaleDateString("pt-BR")}</span>
            </div>
          </div>
        )}

        {modoVisao !== "gantt" && pisSelecionados.length > 0 && (
          <div ref={rolagemRef} onScroll={(e) => setRolagem(e.currentTarget.scrollLeft)}
            className="cartao overflow-auto rolagem-linha-tempo overscroll-contain"
            style={{ maxHeight: "max(360px, calc(100dvh - 230px))" }}>
            <div style={{ minWidth: LW + largura }}>
              {/* cabeçalho: rótulo vazio (fixo) + régua de datas */}
              <div className="flex sticky top-0 bg-white z-20 border-b border-line">
                <div className="shrink-0 sticky left-0 bg-white z-30 grid gap-2 items-center px-3 text-[10px] font-semibold uppercase tracking-wider text-muted border-r border-line"
                  style={{ width: LW, gridTemplateColumns: COLUNAS }}>
                  <span>Etapa</span>{!compacto && <span>Resp.</span>}<span className="text-right">%</span>{!compacto && <span>Período</span>}
                </div>
                <div className="relative h-7" style={{ width: largura }}>
                  {marcas.map((t) => (
                    <div key={t} className="absolute top-0 h-full text-[11px] font-mono text-muteddim border-l border-line pl-1 pt-1.5" style={{ left: ((t - escala.min) / span) * largura }}>
                      {formatarData(t)}
                    </div>
                  ))}
                </div>
              </div>

              {(() => {
              // parada / disponibilidade do cliente (pis.periodos_cliente; obra herda os do PI Pai): faixas transparentes
              const periodosCliente = (piId) => {
                const p = pis.find((x) => x.id === piId), pai = p?.pi_pai_id ? pis.find((x) => x.id === p.pi_pai_id) : null;
                return [...(Array.isArray(p?.periodos_cliente) ? p.periodos_cliente : []), ...(Array.isArray(pai?.periodos_cliente) ? pai.periodos_cliente : [])].filter((x, k, arr) => x?.inicio && x?.fim && x.tipo !== "disponibilidade" && arr.findIndex((y) => y?.inicio === x.inicio && y?.fim === x.fim) === k);
              };
              const faixas = (piId) => periodosCliente(piId).map((x, k) => {
                const ini = tsLocal(x.inicio), fim = tsLocal(x.fim);
                if (ini === null || fim === null) return null;
                const left = Math.max(0, ((ini - escala.min) / span) * largura), right = Math.min(largura, ((fim + 86400000 - escala.min) / span) * largura);
                if (right <= 0 || left >= largura || right <= left) return null;
                const cor = "21,128,61";
                return <div key={`f${k}`} className="absolute top-0 bottom-0 pointer-events-auto" style={{ left, width: right - left, zIndex: 0,
                  background: `repeating-linear-gradient(135deg, rgba(${cor},.16) 0 6px, rgba(${cor},.08) 6px 12px)`, borderLeft: `1px solid rgba(${cor},.45)`, borderRight: `1px solid rgba(${cor},.45)` }}
                  title={`Parada / shutdown do cliente: ${formatarDataIso(x.inicio)} → ${formatarDataIso(x.fim)}${x.descricao ? ` · ${x.descricao}` : ""}`} />;
              });
              const renderPi = (pi, recuo = false) => {
                const itens = itensOrdenados(pi.id);
                const nivel = nivelDe(pi.id);
                const periodo = periodoTotalDoPi(pi.id);
                const icone = { tudo: "▾▾", macro: "▾", pi: "▸" }[nivel];
                const dicaProximo = { tudo: "mostrar só macro-etapas", macro: "contrair para o PI inteiro", pi: "expandir tudo" }[nivel];
                const itensVisiveis = nivel === "macro" ? itens.filter((e) => !e.nivel) : itens;
                return (
                  <div key={pi.id}>
                    {/* faixa cinza do PI: fica parada (não rola na horizontal) e usa a largura visível
                        inteira, para o nome do cliente e do projeto aparecerem por completo */}
                    <div className="bg-panel border-y border-line" style={{ width: LW + largura }}>
                      <div className="sticky left-0 z-10 flex items-center" style={{ width: larguraContainer || LW + larguraVisivel }}>
                      <button onClick={() => ciclarNivel(pi.id)} title={`Clique para ${dicaProximo}`}
                        className={`flex-1 min-w-0 ${recuo ? "pl-7" : "px-3"} pr-3 py-2 text-sm flex items-center gap-2 text-left hover:bg-line/40 transition-colors`}>
                        <span className="text-[10px] w-4 shrink-0 text-cyan">{icone}</span>
                        <span className="min-w-0 truncate" title={`${pi.codigo} — ${pi.cliente}${pi.projeto ? ` · ${pi.projeto}` : ""}${pi.responsavel_cliente_nome ? ` · Resp. no cliente: ${[pi.responsavel_cliente_nome, pi.responsavel_cliente_email, pi.responsavel_cliente_telefone].filter(Boolean).join(" · ")}` : ""}`}>
                          <span className="font-mono text-cyan font-bold">{pi.codigo}</span>
                          <span className="font-semibold"> — {pi.cliente}</span>
                          {pi.projeto && <span className="text-muted"> · {pi.projeto}</span>}
                          {pi.responsavel_cliente_nome && (
                            <span className="text-muted" title={[pi.responsavel_cliente_email, pi.responsavel_cliente_telefone].filter(Boolean).join(" · ") || undefined}>
                              {" "}· Resp. no cliente: <strong className="text-textmain font-semibold">{pi.responsavel_cliente_nome}</strong>
                            </span>
                          )}
                        </span>
                        {periodo && (
                          <span className="ml-auto shrink-0 text-xs text-muteddim font-mono pl-3 hidden sm:inline">
                            {new Date(periodo.inicio).toLocaleDateString("pt-BR")} → {new Date(periodo.fim - 86400000).toLocaleDateString("pt-BR")}
                          </span>
                        )}
                      </button>
                      {rotas.some((r) => r.pi_id === pi.id) && (
                        <div className="shrink-0 ml-2 flex items-center gap-1" title="Opções de cronograma deste PI — a marcada com ✓ é a que está valendo">
                          {[{ id: null, nome: "A · Base" }, ...rotas.filter((r) => r.pi_id === pi.id)].map((r) => {
                            const vale = rotaValendo(pi.id) === r.id, vendo = rotaVista(pi.id) === r.id;
                            return (
                              <button key={r.id || "base"} onClick={() => setRotaVisao((p) => ({ ...p, [pi.id]: r.id }))} title={vale ? "Rota que está valendo" : `Ver a opção ${r.nome} (não está valendo)`}
                                className={`text-[11px] rounded-full px-2 py-0.5 border whitespace-nowrap ${vendo ? (vale ? "bg-green text-white border-green" : "bg-[#E8590C] text-white border-[#E8590C]") : vale ? "border-green text-green bg-white" : "border-[#E8590C]/50 text-[#E8590C] bg-white hover:bg-[#E8590C]/10"}`}>
                                {vale ? "✓ " : ""}{r.nome}
                              </button>
                            );
                          })}
                        </div>
                      )}
                      {rotaVista(pi.id) !== rotaValendo(pi.id) && <span className="shrink-0 ml-2 selo !bg-[#E8590C] !text-white font-bold">ROTA ALTERNATIVA — não está valendo</span>}
                      {meusPis.has(pi.id) && (
                        <button onClick={() => setAtualizandoPi(pi)} title="Atualizar status e % das etapas em que você está alocado"
                          className="shrink-0 ml-2 btn btn-primario btn-sm !py-1.5 whitespace-nowrap">
                          <Icone nome="editar" className="w-3.5 h-3.5" /> <span className="hidden sm:inline">Atualizar avanço</span>
                        </button>
                      )}
                      <Link href={`/pi?id=${pi.id}`} title="Abrir a Página do PI" aria-label={`Abrir a Página do PI ${pi.codigo}`}
                        className="shrink-0 ml-2 p-1.5 rounded-lg text-cyan hover:bg-cyan/10"><Icone nome="obra" className="w-4 h-4" /></Link>
                      <button onClick={() => setQrPi(pi)} title="QR Code do PI (ver, gerar PDF e imprimir)" aria-label={`QR Code do PI ${pi.codigo}`}
                        className="shrink-0 mx-2 p-1.5 rounded-lg text-cyan hover:bg-cyan/10"><Icone nome="qr" className="w-4 h-4" /></button>
                      </div>
                    </div>
                    {nivel === "pi" && (
                    <div className="flex border-b border-line/60">
                      <div className="shrink-0 sticky left-0 bg-white z-10 px-3 py-2 text-xs text-muted border-r border-line" style={{ width: LW }}>Período total do PI</div>
                      <div className="relative h-8" style={{ width: largura }}>
                        {faixas(pi.id)}
                        <div className="absolute top-0 bottom-0" style={{ left: hojeX, width: 1, background: "#D64545", opacity: 0.5 }} />
                        {periodo && (() => {
                          const left = ((periodo.inicio - escala.min) / span) * largura;
                          const width = Math.max(4, ((periodo.fim - periodo.inicio) / span) * largura);
                          return (
                            <div className="absolute top-3 h-3.5 rounded" style={{ left, width, background: "#0B84A5" }}
                              title={`${pi.codigo} — do início até a última etapa planejada`} />
                          );
                        })()}
                      </div>
                    </div>
                    )}

                    {nivel !== "pi" && itensVisiveis.map((e) => {
                      // com horário: a barra começa e termina na hora exata; sem horário, o dia inteiro
                      const inicio = (tsLocal(e.data_prevista_inicio) ?? escala.min) + horaMs(e.hora_inicio, 0);
                      const fim = (tsLocal(e.data_prevista_fim) ?? tsLocal(e.data_prevista_inicio) ?? escala.min) + horaMs(e.hora_fim, 86400000); // sem hora: até o FIM do último dia
                      const left = ((inicio - escala.min) / span) * largura;
                      const width = Math.max(4, ((fim - inicio) / span) * largura);
                      const dias = e.data_prevista_fim ? diffDias(e.data_prevista_fim) : null;
                      const vencido = e.status !== "concluida" && dias !== null && dias < 0;
                      // prazos dos alertas editáveis em Configurações
                      const urgente = e.status !== "concluida" && dias !== null && dias >= 0 && dias <= PRAZOS.urgente;
                      const atencao = e.status !== "concluida" && dias !== null && dias > PRAZOS.urgente && dias <= PRAZOS.atencao;
                      const marcas2 = itensQueBatemNaEtapa(e);
                      const cor = vencido ? "#D64545" : STATUS_COR[e.status];
                      const pct = e.status === "concluida" ? 100 : Math.max(0, Math.min(100, Number(e.percentual) || 0));
                      // marcos (medição e alertas) numa faixa própria ACIMA da barra, com pino e etiqueta
                      const xDia = (iso) => ((tsLocal(iso) + 43200000 - escala.min) / span) * largura;
                      const marcos = [
                        ...datasAlertaEtapa(e).map((a) => ({ chave: `a${a.dias}`, x: xDia(a.data), tipo: "alerta", cor: a.data < hojeIso ? "#9AA3B2" : COR_SINO, texto: a.dias === 0 ? "no dia" : `${a.dias}d`,
                          dica: `Alerta por e-mail em ${formatarDataIso(a.data)} · ${a.dias === 0 ? `no dia do ${a.ref}` : `${a.dias} dia(s) antes do ${a.ref}`}${a.data < hojeIso ? " (já passou)" : ""}` })),
                        ...(e.medicao && e.data_prevista_fim ? [{ chave: "m", x: xDia(e.data_prevista_fim), tipo: "medicao", cor: COR_MEDICAO,
                          texto: [e.medicao_percentual != null ? `${e.medicao_percentual}%` : "M", e.medicao_valor != null ? `R$ ${Number(e.medicao_valor).toLocaleString("pt-BR", { maximumFractionDigits: 0 })}` : ""].filter(Boolean).join(" · "),
                          dica: `Medição${e.medicao_percentual != null ? ` · ${e.medicao_percentual}%` : ""}${e.medicao_valor != null ? ` · R$ ${Number(e.medicao_valor).toLocaleString("pt-BR", { minimumFractionDigits: 2 })}` : ""} · término previsto ${formatarDataIso(e.data_prevista_fim)}` }] : []),
                      ].filter((m) => m.x >= 0 && m.x <= largura);
                      const temFaixa = marcos.length > 0;
                      const topoBarra = temFaixa ? 26 : (e.nivel ? 9 : 10);
                      const alturaBarra = e.nivel ? 8 : 12;
                      const altura = topoBarra + alturaBarra + (e.nivel ? 9 : 10);
                      const pessoas = pessoasDaEtapa(e);
                      return (
                        <div key={e.id} className="flex items-stretch border-b border-line/60">
                          <div className={`shrink-0 sticky left-0 bg-white z-10 grid gap-2 items-center border-r border-line py-1.5 ${e.nivel === 2 ? "pl-11 pr-3" : e.nivel ? "pl-7 pr-3" : "px-3"}`}
                            style={{ width: LW, gridTemplateColumns: COLUNAS }}>
                            {/* nome completo: quebra em mais linhas e a linha da etapa cresce (antes cortava com "...") */}
                            <span className={`min-w-0 break-words leading-snug ${e.nivel ? "text-xs text-muted" : "text-sm font-medium"}`} title={e.nome}>
                              {e.nivel === 2 ? "·· " : e.nivel ? "· " : ""}{e.nome}{e.hora_inicio || e.hora_fim ? ` (${String(e.hora_inicio || "?").slice(0, 5)}–${String(e.hora_fim || "?").slice(0, 5)})` : ""}
                              {datasAlertaEtapa(e).length > 0 && (
                                <span className="inline-flex items-center justify-center w-4 h-4 ml-1 -mt-0.5 align-middle rounded-full text-white" style={{ background: COR_SINO }} title="Etapa com alertas de prazo">
                                  <Icone nome="sino" className="w-2.5 h-2.5" />
                                </span>
                              )}
                            </span>
                            {!compacto && e.responsavel_texto && (
                              <span className="text-xs text-textmain break-words leading-snug min-w-0" title={`Responsável: ${e.responsavel_texto}${pessoas.length ? ` · alocados: ${pessoas.map((r) => r.nome).join(", ")}` : ""}`}>{e.responsavel_texto}</span>
                            )}
                            {!compacto && !e.responsavel_texto && <span className="flex items-center min-w-0" title={pessoas.map((r) => r.nome).join(", ") || "Ninguém alocado"}>
                              {pessoas.slice(0, 2).map((r) => (
                                <span key={r.id} className="w-5 h-5 -ml-1 first:ml-0 rounded-full bg-navy text-white text-[9px] font-semibold flex items-center justify-center ring-2 ring-white">{iniciais(r.nome)}</span>
                              ))}
                              {pessoas.length > 2 && <span className="text-[10px] text-muted ml-0.5">+{pessoas.length - 2}</span>}
                              {pessoas.length === 0 && <span className="text-[11px] text-muteddim">—</span>}
                            </span>}
                            <span className={`text-right font-mono text-xs tabular-nums ${vencido ? "text-red font-semibold" : ""}`}>{pct}%</span>
                            {!compacto && <span className="font-mono text-[11px] text-muted tabular-nums whitespace-nowrap">{ddmm(e.data_prevista_inicio)}–{ddmm(e.data_prevista_fim)}</span>}
                          </div>
                          <div className="relative" style={{ width: largura, minHeight: altura }}>
                            {faixas(e.pi_id)}
                            <div className="absolute top-0 bottom-0" style={{ left: hojeX, width: 2, background: "#D64545", opacity: 0.45 }} />
                            {temFaixa && <div className="absolute left-0 right-0 border-b border-dashed border-line/80" style={{ top: 20 }} />}
                            {/* barra: fundo claro + % concluído preenchido */}
                            <div className="absolute overflow-hidden" title={`${e.nome} · ${STATUS_ETAPA[e.status]?.rotulo || e.status} · ${formatarDataIso(e.data_prevista_inicio)} → ${formatarDataIso(e.data_prevista_fim)} · ${pct}%`}
                              style={{ left, width, top: topoBarra, height: alturaBarra, borderRadius: alturaBarra / 2, background: `${cor}33`,
                                outline: urgente ? "2px solid #D64545" : atencao ? "2px solid #C97A21" : "none", outlineOffset: 1, opacity: e.nivel ? 0.85 : 1 }}>
                              <div className="h-full" style={{ width: `${pct}%`, background: cor, borderRadius: alturaBarra / 2 }} />
                            </div>
                            {marcas2.length > 0 && (
                              <div className="absolute flex gap-0.5" style={{ left, top: topoBarra - 8 }}>
                                {marcas2.map((m) => (
                                  <span key={m.tipo + m.valor} className="block rounded-full" style={{ width: 6, height: 6, background: m.cor }} title={m.rotulo} />
                                ))}
                              </div>
                            )}
                            {/* situação depois da barra */}
                            {(vencido || e.status === "em_andamento") && (
                              <span className={`absolute whitespace-nowrap text-[11px] font-mono ${vencido ? "text-red font-semibold" : "text-muted"}`}
                                style={{ left: left + width + 6, top: topoBarra + alturaBarra / 2 - 8 }}>
                                {vencido ? `VENCIDO · ${pct}%` : `${pct}%`}
                              </span>
                            )}
                            {/* faixa de marcos: pino + haste até a barra + etiqueta */}
                            {marcos.map((m) => (
                              <span key={m.chave} title={m.dica}>
                                <span className="absolute" style={{ left: m.x, top: 15, width: 1, height: topoBarra - 15, background: m.cor }} />
                                <span className="absolute flex items-center justify-center text-white" style={{ left: m.x - 7, top: 3, width: 14, height: 14, background: m.cor, boxShadow: "0 0 0 2px #fff",
                                  borderRadius: m.tipo === "medicao" ? 3 : 999, transform: m.tipo === "medicao" ? "rotate(45deg)" : undefined }}>
                                  {m.tipo === "alerta" ? <Icone nome="sino" className="w-2.5 h-2.5" /> : <span className="text-[8px] font-bold" style={{ transform: "rotate(-45deg)" }}>M</span>}
                                </span>
                                <span className="absolute whitespace-nowrap text-[10px] font-semibold" style={{ left: m.x + 10, top: 3, color: m.cor }}>{m.texto}</span>
                              </span>
                            ))}
                          </div>
                        </div>
                      );
                    })}
                    {nivel !== "pi" && itensVisiveis.length === 0 && (
                      <div className="flex">
                        <div className="shrink-0 sticky left-0 bg-white z-10 px-3 py-2 text-xs text-muteddim border-r border-line" style={{ width: LW }}>Sem macro-etapas</div>
                        <div style={{ width: largura }} />
                      </div>
                    )}
                  </div>
                );
              };
              // barra de período (linha compacta): PI Pai inteiro ou uma obra sem abrir
              const barraPeriodo = (periodo, cor, dica, piId = null) => (
                <div className="relative h-8" style={{ width: largura }}>
                  {piId && faixas(piId)}
                  <div className="absolute top-0 bottom-0" style={{ left: hojeX, width: 1, background: "#D64545", opacity: 0.5 }} />
                  {periodo && <div className="absolute top-3 h-3.5 rounded" title={dica}
                    style={{ left: ((periodo.inicio - escala.min) / span) * largura, width: Math.max(4, ((periodo.fim - periodo.inicio) / span) * largura), background: cor }} />}
                </div>
              );
              const juntarPeriodos = (lista) => {
                const ps = lista.map((p) => periodoTotalDoPi(p.id)).filter(Boolean);
                return ps.length ? { inicio: Math.min(...ps.map((p) => p.inicio)), fim: Math.max(...ps.map((p) => p.fim)) } : null;
              };
              const pctObra = (obraId) => {
                const ms = etapasDosPis.filter((e) => e.pi_id === obraId && !e.parent_etapa_id);
                return avancoPonderado(etapasDosPis.filter((e) => e.pi_id === obraId)) ?? 0;
              };
              const renderContrato = ({ pai, obras }) => {
                const nivel = nivelC(pai.id);
                const periodo = juntarPeriodos(obras);
                const icone = { aberto: "▾▾", obras: "▾", pi: "▸" }[nivel];
                const dica = { aberto: "contrair para o PI", obras: "abrir todas as obras", pi: "mostrar as obras" }[nivel];
                return (
                  <div key={`c-${pai.id}`}>
                    <div className="bg-navy/10 border-y border-line" style={{ width: LW + largura }}>
                      <div className="sticky left-0 z-10 flex items-center" style={{ width: larguraContainer || LW + larguraVisivel }}>
                        <button onClick={() => ciclarContrato(pai.id)} title={`Clique para ${dica}`}
                          className="flex-1 min-w-0 px-3 py-2 text-sm flex items-center gap-2 text-left hover:bg-line/40 transition-colors">
                          <span className="text-[10px] w-4 shrink-0 text-cyan">{icone}</span>
                          <span className="min-w-0 truncate">
                            <span className="font-mono text-cyan font-bold">{pai.codigo}</span>
                            <span className="font-semibold"> — {pai.cliente}</span>
                            {pai.projeto && <span className="text-muted"> · {pai.projeto}</span>}
                            <span className="selo bg-navy text-white ml-2 align-middle">CONTRATO · {obras.length} obras</span>
                          </span>
                          {periodo && <span className="ml-auto shrink-0 text-xs text-muteddim font-mono pl-3 hidden sm:inline">
                            {new Date(periodo.inicio).toLocaleDateString("pt-BR")} → {new Date(periodo.fim - 86400000).toLocaleDateString("pt-BR")}</span>}
                        </button>
                        <Link href={`/pi?id=${pai.id}`} title="Abrir a Página do PI Pai" className="shrink-0 mx-2 p-1.5 rounded-lg text-cyan hover:bg-cyan/10"><Icone nome="obra" className="w-4 h-4" /></Link>
                      </div>
                    </div>
                    {nivel === "pi" && (
                      <div className="flex border-b border-line/60">
                        <div className="shrink-0 sticky left-0 bg-white z-10 px-3 py-2 text-xs text-muted border-r border-line" style={{ width: LW }}>Período total do contrato</div>
                        {barraPeriodo(periodo, "#16324F", `${pai.codigo} — da primeira à última etapa das obras`, pai.id)}
                      </div>
                    )}
                    {nivel === "obras" && obras.map((o) => obrasAbertas[o.id] ? (
                      <div key={o.id} className="pl-0">
                        <button onClick={() => alternarObra(o.id)} className="sticky left-0 z-10 text-[11px] text-cyan px-3 py-1 hover:underline">▴ recolher {o.codigo}</button>
                        {renderPi(o, true)}
                      </div>
                    ) : (
                      <div key={o.id} className="flex border-b border-line/60">
                        <button onClick={() => alternarObra(o.id)} title="Clique para abrir esta obra"
                          className="shrink-0 sticky left-0 bg-white z-10 pl-7 pr-3 py-2 text-sm text-left border-r border-line hover:bg-panel flex items-center gap-2" style={{ width: LW }}>
                          <span className="text-[10px] text-cyan">▸</span>
                          <span className="min-w-0 flex-1 truncate"><span className="font-mono font-semibold">{o.codigo}</span>{o.projeto && <span className="text-muted text-xs"> · {o.projeto}</span>}</span>
                          <span className="font-mono text-xs tabular-nums">{pctObra(o.id)}%</span>
                        </button>
                        {barraPeriodo(periodoTotalDoPi(o.id), "#0B84A5", `${o.codigo} — período da obra`, o.id)}
                      </div>
                    ))}
                    {nivel === "aberto" && obras.map((o) => <div key={o.id}>{renderPi(o, true)}</div>)}
                  </div>
                );
              };
              return grupos.map((g) => (g.pi ? renderPi(g.pi) : renderContrato(g)));
              })()}
            </div>
          </div>
        )}

        </div>
        {/* ---- ritmo das etapas: % do prazo decorrido × % concluído ---- */}
        {pisSelecionados.length > 0 && ritmo.length > 0 && (
          <div className="cartao p-4 mt-4">
            <div className="flex flex-wrap items-baseline justify-between gap-2 mb-3">
              <div>
                <div className="font-head font-bold">Ritmo das etapas em andamento</div>
                <div className="text-xs text-muted">Barra fina: quanto do prazo já passou · barra grossa: quanto foi concluído. As que mais atrasam aparecem primeiro.</div>
              </div>
              <div className="flex gap-1.5 text-xs">
                {[["Atrasando", "#D64545", "#FDECEC"], ["No ritmo", "#0B84A5", "#E6F3F7"], ["Adiantada", "#2E9E44", "#E7F5EA"]].map(([l, c, f]) => (
                  <span key={l} className="px-2 py-0.5 rounded-full font-semibold" style={{ color: c, background: f }}>{ritmo.filter((r) => r.sit[0] === l).length} {l.toLowerCase()}</span>
                ))}
              </div>
            </div>
            <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-x-6 gap-y-4">
              {(ritmoTodas ? ritmo : ritmo.slice(0, 9)).map(({ e, tempo, feito, sit }) => (
                <div key={e.id} className="flex flex-col gap-1 min-w-0">
                  <div className="flex items-center gap-2 min-w-0">
                    <span className="font-mono text-[11px] font-semibold text-cyan shrink-0">{nomePi(e.pi_id)}</span>
                    <span className="text-sm font-medium break-words leading-snug flex-1 min-w-0" title={e.nome}>{e.nome}</span>
                    <span className="text-[11px] font-bold px-2 py-0.5 rounded-full shrink-0" style={{ color: sit[1], background: sit[2] }}>{sit[0]}</span>
                  </div>
                  <div className="relative h-2.5 rounded-full bg-panel mt-1">
                    <div className="absolute inset-y-0 left-0 rounded-full" style={{ width: `${feito}%`, background: sit[1] }} />
                    <div className="absolute -top-1 left-0 h-[3px] rounded-full bg-navy" style={{ width: `${tempo}%` }} />
                  </div>
                  <div className="flex justify-between text-[11px] font-mono text-muted"><span>{feito}% concluído</span><span>{tempo}% do prazo · até {ddmm(e.data_prevista_fim)}</span></div>
                </div>
              ))}
            </div>
            {ritmo.length > 9 && (
              <button onClick={() => setRitmoTodas((v) => !v)} className="btn btn-fantasma btn-sm mt-3">{ritmoTodas ? "Mostrar menos" : `Ver todas (${ritmo.length})`}</button>
            )}
          </div>
        )}

        {/* ---- tabelas de detalhe por equipe/recurso selecionado no filtro ---- */}
        {itensFiltro.length > 0 && (
          <div className="mt-6 flex flex-col gap-5">
            {itensFiltro.map((it) => {
              const linhas = pisSelecionados.flatMap((pi) =>
                itensOrdenados(pi.id)
                  .filter((e) => itemBateNaEtapa(it, e))
                  .map((e) => ({ pi, etapa: e }))
              );
              return (
                <div key={it.tipo + it.valor}>
                  <div className="font-head font-bold text-sm mb-2 px-2 py-1 rounded inline-block text-white" style={{ background: it.cor }}>
                    {it.rotulo}
                  </div>
                  <div className="cartao overflow-x-auto">
                    <table className="w-full text-sm min-w-[640px]">
                      <thead>
                        <tr className="bg-panel text-left">
                          <th className="px-3 py-2 titulo-secao">PI / descrição</th>
                          <th className="px-3 py-2 titulo-secao">Etapa</th>
                          <th className="px-3 py-2 titulo-secao">Início</th>
                          <th className="px-3 py-2 titulo-secao">Fim</th>
                        </tr>
                      </thead>
                      <tbody>
                        {linhas.map(({ pi, etapa: e }) => (
                          <tr key={pi.id + e.id} className="border-t border-line">
                            <td className="px-3 py-2">
                              <div className="font-semibold text-cyan">{pi.codigo}</div>
                              <div className="text-xs text-muted">{pi.cliente}{pi.projeto ? ` · ${pi.projeto}` : ""}</div>
                            </td>
                            <td className="px-3 py-2">
                              {e.nivel ? (
                                <><div className="text-xs text-muted">{etapasDosPis.find((m) => m.id === e.parent_etapa_id)?.nome}</div><div>› {e.nome}</div></>
                              ) : <div className="font-semibold">{e.nome}</div>}
                            </td>
                            <td className="px-3 py-2 whitespace-nowrap">{formatarDataIso(e.data_prevista_inicio)}</td>
                            <td className="px-3 py-2 whitespace-nowrap">{formatarDataIso(e.data_prevista_fim)}</td>
                          </tr>
                        ))}
                        {linhas.length === 0 && (
                          <tr><td colSpan={4} className="px-3 py-3 text-muteddim text-center">Nenhuma etapa encontrada nos PIs selecionados.</td></tr>
                        )}
                      </tbody>
                    </table>
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </div>

      {qrPi && <ModalQrPi pi={qrPi} comPdf onFechar={() => setQrPi(null)} />}
      {atualizandoPi && (
        <ModalAtualizarAvanco pi={atualizandoPi} onFechar={() => setAtualizandoPi(null)} onSalvo={recarregarEtapas}
          etapas={minhasEtapas.filter((e) => e.pi_id === atualizandoPi.id)} todas={etapas} porOrdem={porOrdem} />
      )}
      {selecionarAberto && (
        <SelecionarPisModal pis={pis} selecionados={piIds} onConfirmar={(ids) => { setPiIds(ids); setSelecionarAberto(false); }} onCancelar={() => setSelecionarAberto(false)} />
      )}
    </>
  );
}

function SelecionarPisModal({ pis, selecionados, onConfirmar, onCancelar }) {
  const [busca, setBusca] = useState("");
  const [statusFiltro, setStatusFiltro] = useState("");
  const [locais, setLocais] = useState(selecionados);

  const ehAberto = (p) => p.status === "ativo" || p.status === "pausado" || p.status === "nao_iniciado";
  // filtra enquanto digita (antes era preciso clicar em "Pesquisar")
  const termo = busca.trim().toLowerCase();
  const resultados = pis.filter((p) =>
    (!termo || [p.codigo, p.cliente, p.projeto].some((c) => (c || "").toLowerCase().includes(termo))) &&
    (!statusFiltro || (statusFiltro === "abertos" ? ehAberto(p) : !ehAberto(p))));
  const toggleLocal = (id) => setLocais((p) => p.includes(id) ? p.filter((x) => x !== id) : [...p, id]);
  const marcarTodos = () => setLocais((p) => [...new Set([...p, ...resultados.map((r) => r.id)])]);
  const desmarcarTodos = () => setLocais((p) => p.filter((id) => !resultados.some((r) => r.id === id)));

  return (
    <Modal titulo="Selecionar PIs" onFechar={onCancelar}
      rodape={<>
        <span className="text-sm text-muted mr-auto self-center">{locais.length} selecionado(s)</span>
        <button onClick={onCancelar} className="btn btn-fantasma">Cancelar</button>
        <button onClick={() => onConfirmar(locais)} className="btn btn-primario">Mostrar no cronograma</button>
      </>}>
      <div className="relative mb-3">
        <Icone nome="buscar" className="w-4 h-4 absolute left-3 top-1/2 -translate-y-1/2 text-muteddim" />
        <input autoFocus placeholder="Buscar por nº, cliente ou projeto" value={busca} onChange={(e) => setBusca(e.target.value)} className="input pl-9" />
      </div>
      <div className="flex flex-wrap items-center gap-2 mb-3">
        {[["", "Todos"], ["abertos", "Abertos"], ["encerrados", "Encerrados"]].map(([v, l]) => (
          <button key={v} type="button" onClick={() => setStatusFiltro(v)} className={`chip ${statusFiltro === v ? "chip-ativo" : ""}`}>{l}</button>
        ))}
        <div className="flex gap-3 ml-auto">
          <button onClick={marcarTodos} className="text-sm text-cyan font-semibold hover:underline">Marcar todos</button>
          <button onClick={desmarcarTodos} className="text-sm text-muted hover:underline">Desmarcar</button>
        </div>
      </div>
      <div className="flex flex-col gap-1">
        {resultados.map((p) => {
          const marcado = locais.includes(p.id);
          return (
            <label key={p.id} className={`flex items-center gap-3 px-3 py-2.5 rounded-lg text-sm cursor-pointer border transition-colors ${marcado ? "border-cyan/40 bg-cyan/5" : "border-transparent bg-panel hover:bg-line/40"}`}>
              <input type="checkbox" className="accent-cyan w-4 h-4" checked={marcado} onChange={() => toggleLocal(p.id)} />
              <span className="font-mono text-cyan font-bold w-24 shrink-0 truncate">{p.codigo}</span>
              <span className="flex-1 min-w-0 truncate">{p.cliente}{p.projeto ? <span className="text-muted"> · {p.projeto}</span> : ""}</span>
              <span className={`selo shrink-0 ${ehAberto(p) ? "bg-green/10 text-green" : "bg-panel text-muteddim"}`}>{ehAberto(p) ? "Aberto" : "Encerrado"}</span>
            </label>
          );
        })}
        {resultados.length === 0 && <div className="text-sm text-muteddim text-center py-6">Nenhum PI encontrado.</div>}
      </div>
    </Modal>
  );
}

// ======================= GANTT =======================
// Tabela (EDT, nome, início, término, duração, %) + barras na escala de tempo, com barras-resumo
// nas macro/sub-etapas que têm itens dentro, progresso dentro da barra, marcos (1 dia), linha de hoje,
// fins de semana sombreados, faixas de parada/shutdown do cliente e setas de dependência (fim → início).
const ESCALAS_GANTT = [["dia", "Dias (com horários)", 96], ["semana", "Semanas", 12], ["mes", "Meses", 4]];
const DIA_G = 86400000;
function GanttVisao(props) {
  const { dados: deps } = useTabela("etapa_dependencias");
  return <GanttDesenho {...props} deps={deps} />;
}
// só o desenho, sem consultar o banco (usado também no Jarvis público). compacto: celular (só etapa e %)
export function GanttDesenho({ pis, todosPis, etapas, deps, rotaAlt = () => null, compacto = false, altura = "max(360px, calc(100dvh - 230px))" }) {
  const [escalaG, setEscalaG] = useState("semana");
  const [fechados, setFechados] = useState({}); // ids de etapas recolhidas
  const pxDia = ESCALAS_GANTT.find(([v]) => v === escalaG)[2];
  const LINHA = 26, COLS = compacto ? 190 : 470, GRADE = compacto ? "minmax(0,1fr) 34px" : "44px 1fr 62px 62px 40px 38px";
  const ord = (a, b) => (a.ordem ?? 999999) - (b.ordem ?? 999999) || String(a.created_at || "").localeCompare(String(b.created_at || ""));
  // linhas: PI (resumo) → macro → sub → detalhamento, com numeração EDT
  const linhas = [];
  pis.forEach((pi, ip) => {
    const doPi = etapas.filter((e) => e.pi_id === pi.id);
    const filhos = (id) => doPi.filter((e) => (e.parent_etapa_id || null) === id).sort(ord);
    const ini = doPi.map((e) => e.data_prevista_inicio).filter(Boolean).sort()[0];
    const fim = doPi.map((e) => e.data_prevista_fim).filter(Boolean).sort().pop();
    linhas.push({ tipo: "pi", id: `pi-${pi.id}`, nome: `${pi.codigo} — ${pi.cliente}${pi.projeto ? ` · ${pi.projeto}` : ""}`, edt: String(ip + 1),
      ini, fim, pct: avancoPonderado(doPi) ?? 0, resumo: true, nivel: -1, pi });
    const desce = (id, prefixo, nivel) => filhos(id).forEach((e, k) => {
      const edt = `${prefixo}.${k + 1}`, fs = filhos(e.id);
      linhas.push({ tipo: "etapa", id: e.id, e, nome: e.nome, edt, ini: e.data_prevista_inicio, fim: e.data_prevista_fim, pct: e.status === "concluida" ? 100 : e.percentual || 0, resumo: fs.length > 0, nivel, pi });
      if (fs.length && !fechados[e.id]) desce(e.id, edt, nivel + 1);
    });
    if (!fechados[`pi-${pi.id}`]) desce(null, String(ip + 1), 0);
  });
  const datas = linhas.flatMap((l) => [l.ini, l.fim]).filter(Boolean).map((d) => tsLocal(d)).filter((x) => x !== null);
  const hoje = new Date(); hoje.setHours(0, 0, 0, 0);
  const min0 = datas.length ? Math.min(...datas, hoje.getTime()) : hoje.getTime();
  const max0 = datas.length ? Math.max(...datas, hoje.getTime()) : hoje.getTime() + 30 * DIA_G;
  const inicioEsc = new Date(min0); inicioEsc.setDate(inicioEsc.getDate() - 7 - ((inicioEsc.getDay() + 6) % 7)); // começa numa segunda
  const min = inicioEsc.getTime(), dias = Math.ceil((max0 - min) / DIA_G) + 21;
  const largura = dias * pxDia;
  const x = (iso, fimDoDia = false, hora = null) => { const t = tsLocal(iso); return t === null ? null : ((t - min) / DIA_G + (hora !== null ? hora / DIA_G : fimDoDia ? 1 : 0)) * pxDia; };
  // horário da etapa (vale em qualquer escala; na de Dias fica visível)
  const hIni = (l) => (l.e?.hora_inicio ? horaMs(l.e.hora_inicio, null) : null), hFim = (l) => (l.e?.hora_fim ? horaMs(l.e.hora_fim, null) : null);
  // régua: meses em cima; dias / semanas embaixo
  const meses = [], baixo = [];
  for (let d = 0; d < dias; d++) {
    const dt = new Date(min + d * DIA_G);
    if (dt.getDate() === 1 || d === 0) meses.push({ x: d * pxDia, rot: dt.toLocaleDateString("pt-BR", { month: escalaG === "mes" ? "short" : "long", year: "numeric" }) });
    if (escalaG === "dia") baixo.push({ x: d * pxDia, rot: dt.getDate(), fds: dt.getDay() === 0 || dt.getDay() === 6 });
    else if (escalaG === "semana" && dt.getDay() === 1) baixo.push({ x: d * pxDia, rot: dt.toLocaleDateString("pt-BR", { day: "2-digit", month: "2-digit" }) });
  }
  if (meses.length > 1 && meses[1].x < 110) meses.shift(); // mês com poucos dias no começo: o nome ficaria por cima do seguinte
  const idx = Object.fromEntries(linhas.map((l, i) => [l.id, i]));
  const xHoje = ((Date.now() - min) / DIA_G) * pxDia; // na hora atual
  // paradas/shutdown do cliente (do PI e do PI Pai)
  const faixas = pis.flatMap((pi) => {
    const pai = pi.pi_pai_id ? todosPis.find((p) => p.id === pi.pi_pai_id) : null;
    return [...(pi.periodos_cliente || []), ...(pai?.periodos_cliente || [])].filter((p) => p?.inicio && p?.fim && p.tipo !== "disponibilidade");
  }).filter((p, k, arr) => arr.findIndex((y) => y.inicio === p.inicio && y.fim === p.fim) === k);
  const setas = deps.map((d) => {
    const a = linhas[idx[d.depende_de_etapa_id]], b = linhas[idx[d.etapa_id]];
    if (!a || !b) return null;
    const x1 = x(a.fim, true, hFim(a)), x2 = x(b.ini, false, hIni(b));
    if (x1 === null || x2 === null) return null;
    const y1 = idx[a.id] * LINHA + LINHA / 2, y2 = idx[b.id] * LINHA + LINHA / 2;
    const meio = Math.max(x1 + 8, Math.min(x2 - 8, x1 + 8));
    const dd = x2 - 8 >= x1 + 8 ? `M${x1},${y1} H${x2 - 8} V${y2} H${x2 - 3}` : `M${x1},${y1} H${meio} V${y1 + (y2 > y1 ? LINHA / 2 : -LINHA / 2)} H${x2 - 12} V${y2} H${x2 - 3}`;
    return { k: `${d.depende_de_etapa_id}-${d.etapa_id}`, dd, atraso: x2 < x1 };
  }).filter(Boolean);
  const fmt = (iso) => (iso ? iso.slice(2, 10).split("-").reverse().join("/") : "—"); // dd/mm/aa
  const dur = (l) => (l.ini && l.fim ? Math.round((tsLocal(l.fim) - tsLocal(l.ini)) / DIA_G) + 1 : "—");
  const alternar = (id) => setFechados((p) => ({ ...p, [id]: !p[id] }));
  const rolarRef = useRef(null);
  useEffect(() => { if (rolarRef.current) rolarRef.current.scrollLeft = Math.max(0, xHoje - (compacto ? 70 : 200)); }, [escalaG, pis.length, compacto]);
  return (
    <div className="cartao overflow-hidden">
      <div className="flex flex-wrap items-center gap-2 px-3 py-2 border-b border-line text-xs">
        <span className="text-muted">Escala:</span>
        {ESCALAS_GANTT.map(([v, l]) => <button key={v} onClick={() => setEscalaG(v)} className={`btn btn-sm !py-1 ${escalaG === v ? "btn-primario" : "btn-contorno"}`}>{l}</button>)}
        <button onClick={() => { if (rolarRef.current) rolarRef.current.scrollLeft = Math.max(0, xHoje - (compacto ? 70 : 200)); }} className="btn btn-contorno btn-sm !py-1 !border-red/40 !text-red">Hoje</button>
        <span className="ml-auto flex flex-wrap items-center gap-3 text-muted">
          <span className="flex items-center gap-1"><span className="inline-block w-5 h-2 rounded-sm bg-[#1d3557]" /> resumo</span>
          <span className="flex items-center gap-1"><span className="inline-block w-5 h-2.5 rounded-sm bg-cyan/40 relative overflow-hidden"><span className="absolute inset-y-0 left-0 w-1/2 bg-cyan" /></span> progresso</span>
          <span className="flex items-center gap-1"><span className="inline-block w-2.5 h-2.5 rotate-45 bg-[#8E5CD9]" /> marco</span>
          <span className="flex items-center gap-1"><span className="inline-block w-0.5 h-3 bg-red" /> hoje</span>
          {faixas.length > 0 && <span className="flex items-center gap-1"><span className="inline-block w-4 h-3" style={{ background: "rgba(21,128,61,.25)" }} /> parada/shutdown</span>}
        </span>
      </div>
      <div ref={rolarRef} className="overflow-auto rolagem-linha-tempo overscroll-contain" style={{ maxHeight: altura }}>
        <div className="relative" style={{ width: COLS + largura }}>
          {/* cabeçalho */}
          <div className="flex sticky top-0 z-30 bg-white border-b border-line" style={{ height: 40 }}>
            <div className="sticky left-0 z-40 bg-white border-r border-line grid items-end pb-1 px-2 text-[10px] font-semibold uppercase tracking-wider text-muted"
              style={{ width: COLS, gridTemplateColumns: GRADE }}>
              {!compacto && <span>EDT</span>}<span>Etapa</span>{!compacto && <><span>Início</span><span>Término</span><span className="text-right">Dias</span></>}<span className="text-right">%</span>
            </div>
            <div className="relative" style={{ width: largura }}>
              {meses.map((m, i) => <div key={i} className="absolute top-0 h-5 border-l border-line pl-1 text-[11px] font-semibold text-textmain whitespace-nowrap capitalize" style={{ left: m.x }}>{m.rot}</div>)}
              {baixo.map((b, i) => <div key={i} className={`absolute top-5 h-5 border-l border-line/70 text-[10px] font-mono text-muteddim ${escalaG === "dia" ? "text-center" : "pl-0.5"} ${b.fds ? "bg-panel" : ""}`} style={{ left: b.x, width: escalaG === "dia" ? pxDia : undefined }}>{b.rot}{escalaG === "dia" && <span className="absolute inset-x-0 -bottom-0.5 flex justify-around text-[8px] text-muteddim/80"><span>6h</span><span>12h</span><span>18h</span></span>}</div>)}
            </div>
          </div>
          {/* corpo */}
          <div className="relative">
            {/* fundo: fins de semana, paradas, hoje */}
            <div className="absolute top-0 bottom-0 pointer-events-none" style={{ left: COLS, width: largura }}>
              {escalaG !== "mes" && baixo.filter((b) => escalaG === "dia" ? b.fds : false).map((b, i) => <div key={i} className="absolute top-0 bottom-0 bg-panel/70" style={{ left: b.x, width: pxDia }} />)}
              {escalaG === "semana" && baixo.map((b, i) => <div key={i} className="absolute top-0 bottom-0 border-l border-line/40" style={{ left: b.x }} />)}
              {escalaG === "dia" && baixo.map((b, i) => <div key={i} className="absolute top-0 bottom-0 border-l border-line/50" style={{ left: b.x }}>{[0.25, 0.5, 0.75].map((f) => <div key={f} className="absolute top-0 bottom-0 border-l border-dashed border-line/30" style={{ left: f * pxDia }} />)}</div>)}
              {faixas.map((f, i) => { const a = x(f.inicio), b = x(f.fim, true); return a === null || b === null ? null : (
                <div key={i} className="absolute top-0 bottom-0" title={`Parada / shutdown do cliente: ${fmt(f.inicio)} → ${fmt(f.fim)}${f.descricao ? ` · ${f.descricao}` : ""}`}
                  style={{ left: a, width: b - a, background: "repeating-linear-gradient(135deg, rgba(21,128,61,.16) 0 6px, rgba(21,128,61,.08) 6px 12px)" }} />); })}
              <div className="absolute top-0 bottom-0 w-0.5 bg-red/70" style={{ left: xHoje }} />
            </div>
            {linhas.map((l) => {
              const a = x(l.ini, false, hIni(l)), b = x(l.fim, true, hFim(l)), marco = l.tipo === "etapa" && !l.resumo && l.ini && l.ini === l.fim && /marco|entrega|libera/i.test(l.nome);
              const cor = l.tipo === "pi" ? "#0B2545" : l.resumo ? "#1d3557" : STATUS_ETAPA[l.e?.status]?.barra || "#0B84A5";
              return (
                <div key={l.id} className={`flex border-b border-line/50 ${l.tipo === "pi" ? "bg-panel" : "hover:bg-cyan/5"}`} style={{ height: LINHA, boxShadow: rotaAlt(l.pi.id) ? "inset 4px 0 0 #E8590C" : undefined }}>
                  <div className={`sticky left-0 z-20 border-r border-line grid items-center px-2 text-xs ${l.tipo === "pi" ? "bg-panel font-bold" : "bg-white"}`}
                    style={{ width: COLS, gridTemplateColumns: GRADE }}>
                    {!compacto && <span className="font-mono text-[10px] text-muteddim truncate">{l.edt}</span>}
                    <span className={`truncate flex items-center gap-1 ${l.resumo ? "font-semibold" : ""}`} style={{ paddingLeft: Math.max(0, l.nivel) * 14 }} title={l.nome}>
                      {l.resumo ? <button onClick={() => alternar(l.id)} className="w-3.5 text-cyan shrink-0" aria-label={fechados[l.id] ? "Expandir" : "Recolher"}>{fechados[l.id] ? "▸" : "▾"}</button> : <span className="w-3.5 shrink-0" />}
                      <span className="truncate">{l.nome}</span>
                      {l.tipo === "pi" && rotaAlt(l.pi.id) && <span className="shrink-0 text-[10px] font-bold rounded px-1.5 bg-[#E8590C] text-white">ALTERNATIVA · {rotaAlt(l.pi.id)}</span>}
                      {!compacto && (l.e?.hora_inicio || l.e?.hora_fim) && <span className="text-[10px] text-muteddim shrink-0">{String(l.e.hora_inicio || "?").slice(0, 5)}–{String(l.e.hora_fim || "?").slice(0, 5)}</span>}
                    </span>
                    {!compacto && <>
                      <span className="font-mono text-[10px]">{fmt(l.ini)}</span>
                      <span className="font-mono text-[10px]">{fmt(l.fim)}</span>
                      <span className="font-mono text-[10px] text-right">{dur(l)}</span>
                    </>}
                    <span className="font-mono text-[10px] text-right tabular-nums">{Math.round(l.pct)}%</span>
                  </div>
                  <div className="relative" style={{ width: largura }}>
                    {a !== null && b !== null && (marco ? (
                      <div className="absolute w-3 h-3 rotate-45" style={{ left: a + (b - a) / 2 - 6, top: LINHA / 2 - 6, background: "#8E5CD9" }} title={`${l.nome} · ${fmt(l.ini)}`} />
                    ) : l.resumo ? (
                      <div className="absolute" style={{ left: a, width: Math.max(2, b - a), top: LINHA / 2 - 4, height: 8 }} title={`${l.nome} · ${fmt(l.ini)} → ${fmt(l.fim)} · ${Math.round(l.pct)}%`}>
                        <div className="absolute inset-x-0 top-0 h-[5px]" style={{ background: cor }} />
                        <div className="absolute top-0 h-[5px]" style={{ width: `${Math.min(100, l.pct)}%`, background: "#2fb5d0" }} />
                        <div className="absolute left-0 top-0 w-0 h-0" style={{ borderLeft: `5px solid ${cor}`, borderBottom: "6px solid transparent", top: 4 }} />
                        <div className="absolute right-0 top-0 w-0 h-0" style={{ borderRight: `5px solid ${cor}`, borderBottom: "6px solid transparent", top: 4 }} />
                      </div>
                    ) : (
                      <div className="absolute rounded-[3px] overflow-hidden" style={{ left: a, width: Math.max(3, b - a), top: 5, height: LINHA - 10, background: `${cor}40`, border: `1px solid ${cor}` }}
                        title={`${l.nome} · ${fmt(l.ini)} → ${fmt(l.fim)} · ${dur(l)} dia(s) · ${Math.round(l.pct)}%${l.e?.responsavel_texto ? ` · ${l.e.responsavel_texto}` : ""}`}>
                        <div className="h-full" style={{ width: `${Math.min(100, l.pct)}%`, background: cor }} />
                      </div>
                    ))}
                    {a !== null && b !== null && !l.resumo && l.tipo === "etapa" && pxDia >= 12 && (
                      <span className="absolute text-[10px] text-muted whitespace-nowrap pointer-events-none" style={{ left: b + 4, top: LINHA / 2 - 7 }}>{l.e?.responsavel_texto || ""}</span>
                    )}
                  </div>
                </div>
              );
            })}
            {/* dependências: fim da predecessora → início da sucessora */}
            <svg className="absolute top-0 pointer-events-none" style={{ left: COLS, width: largura, height: linhas.length * LINHA }}>
              <defs><marker id="gantt-seta" markerWidth="6" markerHeight="6" refX="5" refY="3" orient="auto"><path d="M0,0 L6,3 L0,6 z" fill="#5b6b82" /></marker></defs>
              {setas.map((s) => <path key={s.k} d={s.dd} fill="none" stroke={s.atraso ? "#D64545" : "#5b6b82"} strokeWidth="1.2" markerEnd="url(#gantt-seta)" />)}
            </svg>
          </div>
        </div>
      </div>
    </div>
  );
}