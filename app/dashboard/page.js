"use client";

import { Fragment, useEffect, useMemo, useRef, useState } from "react";
import Link from "next/link";
import { Responsive, WidthProvider } from "react-grid-layout";
import "react-grid-layout/css/styles.css";
import "react-resizable/css/styles.css";
import { useTabela, chamarApi } from "../../lib/dados";
import { useAuth, pode } from "../../lib/AuthContext";
import { diasAte, formatarData, saudacao } from "../../lib/datas";
import { avancoPonderado, previstoPonderado, STATUS_PI, COR_STATUS_PI, STATUS_OPERACIONAL, statusDoPi, operacionalDoPi, rotuloStatusPi, corStatusPi, PRAZOS, consolidarMacros, textoHorario } from "../../lib/constantes";
import { horasDoLancamento } from "../../lib/horas";
import PainelShell from "../../components/PainelShell";
import { CabecalhoPagina, Esqueleto, EstadoVazio, BotaoLimpar } from "../../components/ui";
import Icone from "../../components/Icone";
import DocumentosNaoAbertos from "../../components/DocumentosNaoAbertos";
import { GanttDesenho } from "../../components/CronogramaVisao";

const GradeResponsiva = WidthProvider(Responsive);

function formatarValor(v) { return v === null || v === undefined ? "—" : `R$ ${Number(v).toLocaleString("pt-BR", { minimumFractionDigits: 2 })}`; }
function formatarPercentual(v) { return v === null || v === undefined ? "—" : `${v}%`; }

// disposição padrão dos quadros (12 colunas; cada linha tem 56px)
const LAYOUT_PADRAO = {
  lg: [
    { i: "pis-ativos", x: 0, y: 0, w: 3, h: 2, minW: 2, minH: 2 },
    { i: "aprovacoes", x: 3, y: 0, w: 3, h: 2, minW: 2, minH: 2 },
    { i: "atrasadas", x: 6, y: 0, w: 3, h: 2, minW: 2, minH: 2 },
    { i: "medicoes-20", x: 9, y: 0, w: 3, h: 2, minW: 2, minH: 2 },
    { i: "lista-pis", x: 0, y: 2, w: 5, h: 9, minW: 3, minH: 4 },
    { i: "medicoes", x: 5, y: 2, w: 7, h: 9, minW: 4, minH: 4 },
    { i: "docs-nao-abertos", x: 0, y: 11, w: 12, h: 8, minW: 4, minH: 4 },
    { i: "nao-iniciados", x: 0, y: 19, w: 12, h: 7, minW: 4, minH: 4 },
  ],
  md: [
    { i: "pis-ativos", x: 0, y: 0, w: 6, h: 2, minW: 3, minH: 2 },
    { i: "aprovacoes", x: 6, y: 0, w: 6, h: 2, minW: 3, minH: 2 },
    { i: "atrasadas", x: 0, y: 2, w: 6, h: 2, minW: 3, minH: 2 },
    { i: "medicoes-20", x: 6, y: 2, w: 6, h: 2, minW: 3, minH: 2 },
    { i: "lista-pis", x: 0, y: 4, w: 12, h: 8, minW: 4, minH: 4 },
    { i: "medicoes", x: 0, y: 12, w: 12, h: 8, minW: 4, minH: 4 },
    { i: "docs-nao-abertos", x: 0, y: 20, w: 12, h: 8, minW: 4, minH: 4 },
    { i: "nao-iniciados", x: 0, y: 28, w: 12, h: 7, minW: 4, minH: 4 },
  ],
  sm: [
    { i: "pis-ativos", x: 0, y: 0, w: 1, h: 2 },
    { i: "aprovacoes", x: 0, y: 2, w: 1, h: 2 },
    { i: "atrasadas", x: 0, y: 4, w: 1, h: 2 },
    { i: "medicoes-20", x: 0, y: 6, w: 1, h: 2 },
    { i: "lista-pis", x: 0, y: 8, w: 1, h: 9 },
    { i: "medicoes", x: 0, y: 17, w: 1, h: 9 },
    { i: "docs-nao-abertos", x: 0, y: 26, w: 1, h: 9 },
    { i: "nao-iniciados", x: 0, y: 35, w: 1, h: 9 },
  ],
};
const IDS = LAYOUT_PADRAO.lg.map((l) => l.i);

// garante que um layout salvo tem todos os quadros atuais (e nenhum que não exista mais)
function completarLayouts(salvos) {
  const r = {};
  for (const bp of Object.keys(LAYOUT_PADRAO)) {
    const s = (salvos?.[bp] || []).filter((l) => IDS.includes(l.i));
    const faltando = LAYOUT_PADRAO[bp].filter((p) => !s.some((l) => l.i === p.i));
    // mantém os limites mínimos atuais mesmo em layouts salvos antes
    r[bp] = [...s.map((l) => ({ ...LAYOUT_PADRAO[bp].find((p) => p.i === l.i), ...l, minW: LAYOUT_PADRAO[bp].find((p) => p.i === l.i)?.minW, minH: LAYOUT_PADRAO[bp].find((p) => p.i === l.i)?.minH })), ...faltando];
  }
  return r;
}

// /jarvis/<código> (next.config.js) cai aqui: mostra só o Jarvis público, sem login e sem consultar o banco
export default function PaginaDashboard() {
  const [codigo, setCodigo] = useState(undefined); // undefined = ainda não sabe; null = Dashboard normal
  useEffect(() => { setCodigo(/^\/jarvis\/([^/]+)/.exec(window.location.pathname)?.[1] || null); }, []);
  if (codigo === undefined) return null;
  return codigo ? <JarvisPublico codigo={codigo} /> : <DashboardPage />;
}

function DashboardPage() {
  const { usuario } = useAuth();
  const { dados: pis, carregando: carregandoPis } = useTabela("pis", { order: { coluna: "created_at", asc: false } });
  const { dados: etapas } = useTabela("etapas");
  const { dados: rdosPendentes } = useTabela("rdos", { select: "id", filtro: [["status", "pendente"]] });
  const { dados: horasPendentes } = useTabela("apontamentos_horas", { select: "id", filtro: [["status", "pendente"]] });
  const [busca, setBusca] = useState("");
  const [filtroStatus, setFiltroStatus] = useState("ativo");
  const [jarvis, setJarvis] = useState(false);
  useEffect(() => { if (new URLSearchParams(window.location.search).get("jarvis")) setJarvis(true); }, []);

  // ---- layout dos quadros (salvo por usuário neste navegador) ----
  const chave = usuario ? `contric:dashboard:${usuario.id}` : null;
  const [layouts, setLayouts] = useState(LAYOUT_PADRAO);
  const [pronto, setPronto] = useState(false);
  const [breakpoint, setBreakpoint] = useState("lg");
  useEffect(() => {
    if (!chave) return;
    try {
      const salvo = JSON.parse(localStorage.getItem(chave) || "null");
      if (salvo) setLayouts(completarLayouts(salvo));
    } catch { /* sem armazenamento local: usa o padrão */ }
    setPronto(true);
  }, [chave]);
  const aoMudarLayout = (_atual, todos) => {
    const completos = completarLayouts(todos);
    setLayouts(completos);
    try { if (chave) localStorage.setItem(chave, JSON.stringify(completos)); } catch { /* ignora */ }
  };
  const restaurar = () => {
    setLayouts(LAYOUT_PADRAO);
    try { if (chave) localStorage.removeItem(chave); } catch { /* ignora */ }
  };
  const podeMover = breakpoint !== "sm";

  // ---- dados ----
  const pisAtivos = pis.filter((p) => statusDoPi(p) === "ativo");
  const etapasAtrasadas = etapas.filter((e) => e.status !== "concluida" && diasAte(e.data_prevista_fim) !== null && diasAte(e.data_prevista_fim) < 0
    && pisAtivos.some((p) => p.id === e.pi_id));
  const pendencias = rdosPendentes.length + horasPendentes.length;

  // agrupa por PI: cada macro/sub-etapa com Medição marcada, exceto as já concluídas,
  // ordenada dentro do PI pela previsão de término mais próxima
  const gruposMedicoes = useMemo(() => pis
    .map((pi) => {
      const itens = etapas
        .filter((e) => e.pi_id === pi.id && e.medicao && e.status !== "concluida")
        .sort((a, b) => (a.data_prevista_fim || "9999").localeCompare(b.data_prevista_fim || "9999"));
      return { pi, itens };
    })
    .filter((g) => g.itens.length > 0)
    .sort((a, b) => (a.itens[0].data_prevista_fim || "9999").localeCompare(b.itens[0].data_prevista_fim || "9999")), [pis, etapas]);
  const medicoesProximas = gruposMedicoes.flatMap((g) => g.itens).filter((e) => { const d = diasAte(e.data_prevista_fim); return d !== null && d <= PRAZOS.medicoes; }).length;

  const progressoDoPi = (piId) => {
    const macros = etapas.filter((e) => e.pi_id === piId && !e.parent_etapa_id);
    if (!macros.length) return null;
    return avancoPonderado(etapas.filter((e) => e.pi_id === piId));
    // (avanço ponderado pela duração das atividades)
  };

  const termo = busca.trim().toLowerCase();
  const pisFiltrados = pis.filter((p) =>
    (!filtroStatus || (STATUS_OPERACIONAL[filtroStatus] ? statusDoPi(p) === "ativo" && operacionalDoPi(p) === filtroStatus : statusDoPi(p) === filtroStatus)) &&
    (!termo || [p.codigo, p.cliente, p.projeto].some((c) => (c || "").toLowerCase().includes(termo))));

  const quadros = {
    "docs-nao-abertos": <DocumentosNaoAbertos usuario={usuario} pis={pis} />,
    "nao-iniciados": <PisNaoIniciados pis={pisAtivos} etapas={etapas} />,
    "pis-ativos": <Indicador titulo="PIs ativos" valor={pisAtivos.length} detalhe={`${pis.length} no total`} icone="obra" cor="text-cyan bg-cyan/10" href="/cronograma" />,
    aprovacoes: <Indicador titulo="Aprovações pendentes" valor={pendencias} detalhe={`${rdosPendentes.length} RDO · ${horasPendentes.length} horas`} icone="aprovar"
      cor={pendencias ? "text-amber bg-amber/10" : "text-green bg-green/10"} href="/aprovacoes" destaque={pendencias > 0} />,
    atrasadas: <Indicador titulo="Etapas atrasadas" valor={etapasAtrasadas.length} detalhe="em PIs ativos" icone="alerta"
      cor={etapasAtrasadas.length ? "text-red bg-red/10" : "text-green bg-green/10"} href="/linha-do-tempo" />,
    "medicoes-20": <Indicador titulo={`Medições em ${PRAZOS.medicoes} dias`} valor={medicoesProximas} detalhe="vencidas ou próximas" icone="calendario" cor="text-[#8E5CD9] bg-[#8E5CD9]/10" />,

    "lista-pis": (
      <section className="cartao p-4 md:p-5 h-full flex flex-col min-h-0">
        <div className="flex items-center justify-between gap-2 mb-3">
          <h2 className="titulo-quadro">PIs</h2>
          <span className="text-xs text-muted">{pisFiltrados.length} de {pis.length}</span>
        </div>
        <div className="relative mb-2">
          <Icone nome="buscar" className="w-4 h-4 absolute left-3 top-1/2 -translate-y-1/2 text-muteddim" />
          <input value={busca} onChange={(e) => setBusca(e.target.value)} placeholder="Buscar por nº, cliente ou projeto" className="input pl-9" />
        </div>
        <div className="flex flex-wrap gap-1.5 mb-3">
          {[["", "Todos"], ...Object.entries(STATUS_PI), ...Object.entries(STATUS_OPERACIONAL)].map(([v, l]) => (
            <button key={v} onClick={() => setFiltroStatus(v)} className={`chip ${filtroStatus === v ? "chip-ativo" : ""}`}>{l}</button>
          ))}
          <BotaoLimpar qtd={(busca ? 1 : 0) + (filtroStatus !== "ativo" ? 1 : 0)} onClick={() => { setBusca(""); setFiltroStatus("ativo"); }} />
        </div>
        {carregandoPis && <Esqueleto linhas={4} altura={56} />}
        {!carregandoPis && pis.length === 0 && (
          <EstadoVazio icone="obra" titulo="Nenhum PI ainda" texto="Crie o primeiro PI em Cadastro de PIs."
            acao={<Link href="/pis" className="btn btn-primario btn-sm">Ir para Cadastro de PIs</Link>} />
        )}
        {!carregandoPis && pis.length > 0 && pisFiltrados.length === 0 && <div className="text-sm text-muteddim py-6 text-center">Nenhum PI encontrado.</div>}
        <div className="flex flex-col gap-2 overflow-y-auto rolagem-fina flex-1 min-h-0 -mx-1 px-1">
          {pisFiltrados.map((pi) => {
            const prog = progressoDoPi(pi.id);
            return (
              <Link key={pi.id} href={`/pi?id=${pi.id}`} draggable={false} className="group block p-3 rounded-xl border border-transparent bg-panel hover:bg-white hover:border-line hover:shadow-sm transition-all">
                <div className="flex items-start justify-between gap-2">
                  <div className="min-w-0">
                    <div className="font-semibold text-sm truncate"><span className="font-mono text-cyan">{pi.codigo}</span> · {pi.cliente || "—"}</div>
                    {pi.projeto && <div className="text-xs text-muted truncate">{pi.projeto}</div>}
                  </div>
                  <span className={`selo shrink-0 ${corStatusPi(pi)}`}>{rotuloStatusPi(pi)}</span>
                </div>
                {prog !== null && (
                  <div className="flex items-center gap-2 mt-2">
                    <div className="flex-1 h-1.5 rounded-full bg-line overflow-hidden"><div className="h-full bg-cyan rounded-full" style={{ width: `${prog}%` }} /></div>
                    <span className="text-[11px] font-mono text-muted w-8 text-right">{prog}%</span>
                  </div>
                )}
              </Link>
            );
          })}
        </div>
      </section>
    ),

    medicoes: (
      <section className="cartao p-4 md:p-5 h-full flex flex-col min-h-0">
        <h2 className="titulo-quadro mb-3">Medições em aberto</h2>
        {gruposMedicoes.length === 0 && (
          <EstadoVazio icone="calendario" titulo="Nada a medir" texto="Marque “Medição” em macro ou sub-etapas em Configurar Cronograma para acompanhar aqui." />
        )}
        {gruposMedicoes.length > 0 && (
          <div className="overflow-auto rolagem-fina flex-1 min-h-0 -mx-4 md:mx-0">
            <table className="w-full text-sm min-w-[560px]">
              <thead className="sticky top-0 bg-white z-10">
                <tr className="text-left border-b border-line">
                  <th className="py-2 px-4 md:pl-0 titulo-secao">Etapa</th>
                  <th className="py-2 pr-3 titulo-secao text-right">Avanço</th>
                  <th className="py-2 pr-3 titulo-secao text-right">Medição</th>
                  <th className="py-2 pr-3 titulo-secao text-right">Valor</th>
                  <th className="py-2 pr-4 md:pr-0 titulo-secao">Término previsto</th>
                </tr>
              </thead>
              <tbody>
                {gruposMedicoes.map(({ pi, itens }) => (
                  <Fragment key={pi.id}>
                    <tr>
                      <td colSpan={5} className="pt-4 pb-1.5 px-4 md:pl-0 text-sm text-cyan font-semibold">
                        {pi.codigo} — {pi.cliente}{pi.projeto ? ` — ${pi.projeto}` : ""}
                      </td>
                    </tr>
                    {itens.map((etapa) => {
                      const dias = diasAte(etapa.data_prevista_fim);
                      const vencida = dias !== null && dias < 0;
                      const proxima = dias !== null && dias >= 0 && dias <= PRAZOS.medicoes;
                      return (
                        <tr key={etapa.id} className="border-b border-line/60 hover:bg-panel/60">
                          <td className="py-2 px-4 md:pl-0">{etapa.parent_etapa_id ? <span className="text-muteddim">· </span> : ""}{etapa.nome}</td>
                          <td className="py-2 pr-3 text-right tabular-nums">{formatarPercentual(etapa.percentual)}</td>
                          <td className="py-2 pr-3 text-right tabular-nums">{formatarPercentual(etapa.medicao_percentual)}</td>
                          <td className="py-2 pr-3 text-right tabular-nums whitespace-nowrap">{formatarValor(etapa.medicao_valor)}</td>
                          <td className="py-2 pr-4 md:pr-0 whitespace-nowrap tabular-nums">
                            {formatarData(etapa.data_prevista_fim)}
                            {vencida && <span className="selo bg-red/10 text-red ml-2">vencida</span>}
                            {proxima && <span className="selo bg-amber/10 text-amber ml-2">{dias === 0 ? "hoje" : `em ${dias}d`}</span>}
                          </td>
                        </tr>
                      );
                    })}
                  </Fragment>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>
    ),
  };

  return (
    <PainelShell>
      <div className="p-4 md:p-8">
        <CabecalhoPagina
          titulo={`${saudacao()}, ${usuario?.nome?.split(" ")[0] || ""}`}
          subtitulo={podeMover ? "Arraste os quadros para reorganizar e puxe as bordas para mudar o tamanho." : "Visão geral das obras"}
          acoes={<>
            <button onClick={() => setJarvis(true)} className="btn btn-escuro" title="Cockpit de controle geral das obras">
              <span className="w-2 h-2 rounded-full bg-[#29d3ff] shadow-[0_0_8px_#29d3ff] animate-pulse" /> Ativar Jarvis
            </button>
            {podeMover && <button onClick={restaurar} className="btn btn-contorno">Restaurar layout</button>}
            <Link href="/cronograma" className="btn btn-primario"><Icone nome="cronograma" className="w-4 h-4" /> Abrir cronograma</Link>
          </>}
        />

        {pronto && (
          <GradeResponsiva
            className="dashboard-grade -mx-2"
            layouts={layouts}
            breakpoints={{ lg: 1100, md: 700, sm: 0 }}
            cols={{ lg: 12, md: 12, sm: 1 }}
            rowHeight={56}
            margin={[16, 16]}
            containerPadding={[8, 0]}
            isDraggable={podeMover}
            isResizable={podeMover}
            resizeHandles={["n", "s", "e", "w", "ne", "nw", "se", "sw"]}
            draggableCancel="input, textarea, select, button, a, .nao-arrastar"
            compactType="vertical"
            onBreakpointChange={setBreakpoint}
            onLayoutChange={aoMudarLayout}
          >
            {IDS.map((id) => (
              <div key={id} className={podeMover ? "quadro-movel" : ""}>{quadros[id]}</div>
            ))}
          </GradeResponsiva>
        )}
      </div>
      {jarvis && <Jarvis pis={pis} etapasBrutas={etapas} usuario={usuario} onFechar={() => setJarvis(false)} />}
    </PainelShell>
  );
}

// ======================= JARVIS: cockpit de controle geral das obras =======================
const JV = { ok: "var(--jv-ac)", bom: "#3ee08f", at: "#ffb547", ru: "#ff4d5e", off: "var(--jv-off)" };
const OPCOES_POR_TELA = [4, 6, 8, 10, 12, 15, 20, 24, 30, 40, 50];
// temas: escuro (HUD original) e claro — todas as cores do Jarvis saem destas variáveis
const TEMAS_JV = {
  escuro: { "--jv-fundo": "radial-gradient(ellipse at top, #06243a 0%, #020b14 55%, #01060c 100%)", "--jv-t0": "#e8fbff", "--jv-t": "#bfefff", "--jv-t2": "#7fd8ff",
    "--jv-t3": "#9fdcf5", "--jv-t4": "#3fb6e0", "--jv-t5": "#4f9cc4", "--jv-t6": "#2f6f92", "--jv-ac": "#29d3ff", "--jv-ac2": "#7fe6ff", "--jv-bd": "#0f4a6b",
    "--jv-trk": "#0e3550", "--jv-hv": "#0a3650", "--jv-pop": "#031421", "--jv-off": "#2a4a63", "--jv-card": "rgba(6,30,48,.55)", "--jv-cardh": "rgba(10,54,80,.7)", "--jv-scan": "rgba(41,211,255,.035)" },
  claro: { "--jv-fundo": "radial-gradient(ellipse at top, #ffffff 0%, #eaf4fa 55%, #dcebf4 100%)", "--jv-t0": "#06243a", "--jv-t": "#0b3550", "--jv-t2": "#0a5f86",
    "--jv-t3": "#2a5a78", "--jv-t4": "#0b7ea6", "--jv-t5": "#4b7a96", "--jv-t6": "#6d8ea3", "--jv-ac": "#0b84a5", "--jv-ac2": "#3fb0d0", "--jv-bd": "#b9d6e6",
    "--jv-trk": "#d7e7f0", "--jv-hv": "#dff0f8", "--jv-pop": "#ffffff", "--jv-off": "#b6c8d4", "--jv-card": "rgba(255,255,255,.85)", "--jv-cardh": "rgba(223,240,248,.95)", "--jv-scan": "rgba(11,132,165,.03)" },
};
// indicadores que podem aparecer no quadro de cada PI (Jarvis → INDICADORES)
const INDICADORES_JV = [["avanco", "AVANÇO"], ["ritmo", "RITMO"], ["ontem", "ONTEM"], ["material", "MATERIAL"], ["horas", "HORAS"], ["atrasadas", "ETAPAS ATRASADAS"]];
// largura de cada medidor (% do quadro) conforme a quantidade mostrada: menos indicadores = medidores maiores
const LARGURA_MEDIDOR = { 1: 36, 2: 32, 3: 28, 4: 23, 5: 19, 6: 16 };
// bordas e cantos que redimensionam o quadro do PI no Jarvis: [lado x, lado y, posição]
const ALCAS_JV = [
  [0, -1, { top: -4, left: 10, right: 10, height: 8, cursor: "ns-resize" }], [0, 1, { bottom: -4, left: 10, right: 10, height: 8, cursor: "ns-resize" }],
  [-1, 0, { left: -4, top: 10, bottom: 10, width: 8, cursor: "ew-resize" }], [1, 0, { right: -4, top: 10, bottom: 10, width: 8, cursor: "ew-resize" }],
  [-1, -1, { left: -4, top: -4, width: 14, height: 14, cursor: "nwse-resize" }], [1, 1, { right: -4, bottom: -4, width: 18, height: 18, cursor: "nwse-resize" }],
  [1, -1, { right: -4, top: -4, width: 14, height: 14, cursor: "nesw-resize" }], [-1, 1, { left: -4, bottom: -4, width: 14, height: 14, cursor: "nesw-resize" }],
];
const ehAbertoPi = (p) => statusDoPi(p) === "ativo";

function useRelogio() {
  const [agora, setAgora] = useState(() => new Date());
  useEffect(() => { const t = setInterval(() => setAgora(new Date()), 1000); return () => clearInterval(t); }, []);
  return agora;
}
// um relógio de animação para todos os medidores (sobem juntos até o valor)
function useAnimacaoJarvis(chave) {
  const [t, setT] = useState(0);
  useEffect(() => {
    if (window.matchMedia?.("(prefers-reduced-motion: reduce)").matches) { setT(1); return; }
    let raf, ini = null; setT(0);
    const passo = (a) => { if (ini === null) ini = a; const p = Math.min(1, (a - ini) / 1400); setT(1 - Math.pow(1 - p, 3)); if (p < 1) raf = requestAnimationFrame(passo); };
    raf = requestAnimationFrame(passo);
    return () => cancelAnimationFrame(raf);
  }, [chave]);
  return t;
}
// ---- inicialização (opção C): reator no centro + log de sistemas em paralelo; no fim os painéis "voam" para o lugar.
// Um único canvas (GPU), ~2,8s, os dados carregam em paralelo. Pular: clique / Esc. "Não mostrar hoje" guarda no navegador.
// logo da Contric: letras escuras no visual claro, brancas no escuro
const LogoContric = ({ tema, className = "", style }) => <img src={tema === "claro" ? "/logo.png" : "/logo-claro.png"} alt="Contric" draggable={false} className={className} style={style} />;
function JarvisBoot({ onFim, tema }) {
  const ref = useRef(null);
  const [naoHoje, setNaoHoje] = useState(false);
  const fimRef = useRef(onFim); fimRef.current = onFim;
  const naoHojeRef = useRef(false); naoHojeRef.current = naoHoje;
  useEffect(() => {
    const cv = ref.current; if (!cv) return;
    if (window.matchMedia?.("(prefers-reduced-motion: reduce)").matches) { fimRef.current(false); return; }
    const d = window.devicePixelRatio || 1, w = window.innerWidth, h = window.innerHeight;
    cv.width = w * d; cv.height = h * d; const x = cv.getContext("2d"); x.scale(d, d);
    const C = tema === "claro" ? "#0b84a5" : "#29d3ff", C2 = tema === "claro" ? "#3fb0d0" : "#1f8fbf", A = "#ffb547", OK = "#3ee08f";
    const L = ["> NÚCLEO SGO", "> AUTENTICANDO OPERADOR", "> CARREGANDO PIs", "> SINCRONIZANDO CRONOGRAMAS", "> RECURSOS E ALOCAÇÕES", "> ORÇAMENTO × REALIZADO", "> VARREDURA DE ALERTAS", "> HUD PRONTO"];
    const DUR = 2800, t0 = performance.now(); let raf;
    const ease = (k, t) => Math.max(0, Math.min(1, (t - k) / 0.35));
    const passo = (n) => {
      const t = Math.min(1, (n - t0) / DUR), s = (n - t0) / 1000;
      x.clearRect(0, 0, w, h);
      const cx = w * 0.58, cy = h / 2, R = Math.min(w, h) * 0.22;
      // reator
      x.lineCap = "round";
      [[1, 0], [0.8, 0.08], [0.6, 0.16], [0.4, 0.24]].forEach(([f, k], i) => {
        const p = ease(k, Math.min(1, t * 1.2)); x.globalAlpha = p; x.strokeStyle = i % 2 ? C2 : C; x.lineWidth = i === 0 ? 3 : 2;
        x.shadowColor = C; x.shadowBlur = 12;
        const a = s * (i % 2 ? -1.8 : 2.4) + i; x.beginPath(); x.arc(cx, cy, R * f, a, a + Math.PI * 2 * p * 0.82); x.stroke();
        for (let j = 0; j < 12; j++) { const b = a + (j / 12) * Math.PI * 2; x.beginPath(); x.moveTo(cx + Math.cos(b) * R * f * 1.04, cy + Math.sin(b) * R * f * 1.04); x.lineTo(cx + Math.cos(b) * R * f * 1.09, cy + Math.sin(b) * R * f * 1.09); x.stroke(); }
      });
      const pul = 0.75 + Math.sin(s * 9) * 0.25; x.globalAlpha = Math.min(1, t * 2);
      const g = x.createRadialGradient(cx, cy, 0, cx, cy, R * 0.3); g.addColorStop(0, "#ffffff"); g.addColorStop(0.35, C); g.addColorStop(1, "rgba(0,0,0,0)");
      x.fillStyle = g; x.beginPath(); x.arc(cx, cy, R * 0.3 * pul, 0, 7); x.fill();
      x.shadowBlur = 0; x.globalAlpha = 1;
      x.font = "600 15px ui-monospace,monospace"; x.fillStyle = C; x.textAlign = "center";
      x.fillText(`J.A.R.V.I.S.  ${Math.round(t * 100)}%`, cx, cy + R * 1.25); x.textAlign = "left";
      // log
      x.font = "12px ui-monospace,monospace";
      const X = Math.max(16, w * 0.06), Y = h / 2 - L.length * 11;
      L.forEach((l, i) => {
        const p = Math.min(1, t * 1.15) * L.length * 1.15 - i; if (p <= 0) return;
        x.globalAlpha = Math.min(1, p); x.fillStyle = C; x.fillText(l.slice(0, Math.ceil(l.length * Math.min(1, p))), X, Y + i * 22);
        if (p > 1) { x.fillStyle = l.includes("ALERTAS") ? A : OK; x.fillText(l.includes("ALERTAS") ? "[ ! ]" : "[ OK ]", X + 250, Y + i * 22); }
      });
      // varredura
      x.globalAlpha = 0.1; x.fillStyle = C; x.fillRect(0, ((t * 3) % 1) * h, w, 10); x.globalAlpha = 1;
      // painéis voando para as posições
      if (t > 0.78) {
        const p = (t - 0.78) / 0.22, q = 1 - Math.pow(1 - p, 3); x.globalAlpha = q; x.strokeStyle = C; x.lineWidth = 1.5;
        const bw = w / 5 - 14, bh = 70;
        for (let r = 0; r < 3; r++) for (let c = 0; c < 5; c++) { const tx = 8 + c * (bw + 12), ty = 110 + r * (bh + 10); x.strokeRect(cx + (tx - cx) * q - (bw * q) / 2 + (bw * q) / 2, cy + (ty - cy) * q, bw * q, bh * q); }
        x.globalAlpha = 1;
      }
      if (t < 1) raf = requestAnimationFrame(passo); else fimRef.current(naoHojeRef.current);
    };
    raf = requestAnimationFrame(passo);
    return () => cancelAnimationFrame(raf);
  }, [tema]);
  useEffect(() => { const k = (e) => (e.key === "Escape" || e.key === " ") && fimRef.current(naoHojeRef.current); document.addEventListener("keydown", k); return () => document.removeEventListener("keydown", k); }, []);
  return (
    <div className="fixed inset-0 z-[80]" style={{ background: "var(--jv-fundo)" }} onClick={() => fimRef.current(naoHojeRef.current)}>
      <canvas ref={ref} className="absolute inset-0 w-full h-full" aria-label="Inicializando o Jarvis" />
      <LogoContric tema={tema} className="absolute top-5 right-5 h-auto pointer-events-none" style={{ width: "min(5cm, 38vw)" }} />
      <div className="absolute bottom-5 right-5 flex items-center gap-3 text-[10px] tracking-widest text-[color:var(--jv-t4)]" onClick={(e) => e.stopPropagation()}>
        <label className="flex items-center gap-1.5 cursor-pointer"><input type="checkbox" checked={naoHoje} onChange={(e) => setNaoHoje(e.target.checked)} className="accent-[color:var(--jv-ac)]" /> NÃO MOSTRAR DE NOVO HOJE</label>
        <button onClick={() => fimRef.current(naoHoje)} className="border border-[color:var(--jv-ac)] px-3 py-1 text-[color:var(--jv-t0)]">PULAR ›</button>
      </div>
    </div>
  );
}

// ---- gráfico 2: radar de saúde (0–100, maior = melhor). Média do filtro + PI apontado pelo mouse
const EIXOS_RADAR = ["PRAZO", "RITMO", "CUSTO", "HORAS", "OCORR."];
const saudeDe = (c) => [c.fimAposPrazo ? 20 : c.finalizacao ? 100 : 60, c.ritmo === null ? 60 : Math.min(100, c.ritmo),
  c.material === null || c.avanco === null ? 80 : Math.max(0, 100 - Math.max(0, c.material - c.avanco) * 2),
  c.horas === null || c.avanco === null ? 80 : Math.max(0, 100 - Math.max(0, c.horas - c.avanco) * 2),
  Math.max(0, 100 - (c.naoLidosOc + c.ocAprov) * 20)];
function RadarSaude({ cartoes, foco, t, publico }) {
  const usa = publico ? [0, 1, 4] : [0, 1, 2, 3, 4]; // público: sem custo e horas
  const EIXOS = usa.map((i) => EIXOS_RADAR[i]), N = usa.length, saude = (c) => { const v = saudeDe(c); return usa.map((i) => v[i]); };
  const media = EIXOS.map((_, i) => (cartoes.length ? cartoes.reduce((s, c) => s + saude(c)[i], 0) / cartoes.length : 0));
  const cx = 110, cy = 78, R = 58, pt = (i, v) => { const a = -Math.PI / 2 + (i * 2 * Math.PI) / N; return [cx + Math.cos(a) * R * (v / 100) * t, cy + Math.sin(a) * R * (v / 100) * t]; };
  const poli = (vs) => vs.map((v, i) => pt(i, v).join(",")).join(" ");
  return (
    <svg viewBox="0 0 220 160" className="w-full h-[150px]" role="img" aria-label="Radar de saúde dos PIs">
      {[0.25, 0.5, 0.75, 1].map((k) => <polygon key={k} points={EIXOS.map((_, i) => { const a = -Math.PI / 2 + (i * 2 * Math.PI) / N; return `${cx + Math.cos(a) * R * k},${cy + Math.sin(a) * R * k}`; }).join(" ")} fill="none" style={{ stroke: "var(--jv-bd)" }} strokeWidth=".7" />)}
      {EIXOS.map((e, i) => { const a = -Math.PI / 2 + (i * 2 * Math.PI) / N; return <text key={e} x={cx + Math.cos(a) * (R + 12)} y={cy + Math.sin(a) * (R + 12) + 3} textAnchor="middle" fontSize="7.5" style={{ fill: "var(--jv-t5)" }}>{e}</text>; })}
      <polygon points={poli(media)} style={{ fill: "var(--jv-ac)", stroke: "var(--jv-ac)", filter: "drop-shadow(0 0 3px var(--jv-ac))" }} fillOpacity=".18" strokeWidth="1.4" />
      {foco && <polygon points={poli(saude(foco))} fill="#ffb547" fillOpacity=".15" stroke="#ffb547" strokeWidth="1.4" />}
      <text x="4" y="10" fontSize="7.5" style={{ fill: "var(--jv-t4)" }}>— MÉDIA DO FILTRO</text>
      {foco && <text x="4" y="20" fontSize="7.5" fill="#ffb547">— {foco.p.codigo}</text>}
    </svg>
  );
}
// ---- gráfico 3: tendência do avanço (fotos diárias das 7h) com projeção tracejada
function TendenciaAvanco({ fotos, cartoes, foco }) {
  const ids = foco ? [foco.p.id] : cartoes.map((c) => c.p.id);
  const dias = Object.keys(fotos).sort().slice(-30);
  const pts = dias.map((d) => { const vs = ids.map((id) => fotos[d]?.[id]).filter((v) => v !== null && v !== undefined); return vs.length ? vs.reduce((s, v) => s + Number(v), 0) / vs.length : null; });
  const atual = foco ? foco.avanco : (cartoes.length ? cartoes.reduce((s, c) => s + (c.avanco || 0), 0) / cartoes.length : null);
  const serie = [...pts, atual].map((v, i) => [i, v]).filter(([, v]) => v !== null);
  const W = 220, H = 150, n = dias.length + 1 + 10, X = (i) => 10 + (i / Math.max(1, n - 1)) * (W - 20), Y = (v) => H - 14 - (v / 100) * (H - 30);
  if (serie.length < 2) return <div className="h-[150px] flex items-center justify-center text-[10px] tracking-widest text-[color:var(--jv-t6)] text-center px-4">SEM HISTÓRICO SUFICIENTE · A FOTO DIÁRIA DO AVANÇO É TIRADA ÀS 7H</div>;
  const ult = serie[serie.length - 1], ant = serie[Math.max(0, serie.length - 8)];
  const incl = (ult[1] - ant[1]) / Math.max(1, ult[0] - ant[0]);
  const proj = Math.min(100, ult[1] + incl * 10);
  const linha = serie.map(([i, v]) => `${X(i)},${Y(v)}`).join(" ");
  return (
    <svg viewBox={`0 0 ${W} ${H}`} className="w-full h-[150px]" role="img" aria-label="Tendência do avanço">
      {[0, 50, 100].map((v) => <g key={v}><line x1="10" x2={W - 10} y1={Y(v)} y2={Y(v)} style={{ stroke: "var(--jv-bd)" }} strokeWidth=".5" /><text x={W - 10} y={Y(v) - 2} textAnchor="end" fontSize="7" style={{ fill: "var(--jv-t6)" }}>{v}%</text></g>)}
      <polygon points={`${X(serie[0][0])},${Y(0)} ${linha} ${X(ult[0])},${Y(0)}`} style={{ fill: "var(--jv-ac)" }} fillOpacity=".12" />
      <polyline points={linha} fill="none" style={{ stroke: "var(--jv-ac)", filter: "drop-shadow(0 0 2px var(--jv-ac))" }} strokeWidth="1.6" />
      <line x1={X(ult[0])} y1={Y(ult[1])} x2={X(ult[0] + 10)} y2={Y(proj)} stroke="#ffb547" strokeWidth="1.3" strokeDasharray="3 3" />
      <text x="4" y="10" fontSize="7.5" style={{ fill: "var(--jv-t4)" }}>{foco ? foco.p.codigo : "MÉDIA DO FILTRO"} · {Math.round(ult[1])}% · PROJEÇÃO 10D {Math.round(proj)}%</text>
    </svg>
  );
}

function MiniMedidor({ rotulo, valor, valor2, max = 100, cor, sufixo = "%", perigo, t, dica }) {
  const vazio = valor === null || valor === undefined;
  const f = vazio ? 0 : Math.max(0, Math.min(1, (valor * t) / max));
  const f2 = valor2 === null || valor2 === undefined ? null : Math.max(0, Math.min(1, (valor2 * t) / max));
  const L = Math.PI * 15, L2 = Math.PI * 11;
  const c = vazio ? JV.off : cor;
  return (
    <div className={`text-center py-0.5 ${perigo ? "jv-pisca" : ""}`} title={dica}>
      <svg viewBox="0 0 40 23" className="w-full block">
        <path d="M5 20 A15 15 0 0 1 35 20" fill="none" style={{ stroke: "var(--jv-trk)" }} strokeWidth="3.5" strokeLinecap="round" />
        <path d="M5 20 A15 15 0 0 1 35 20" fill="none" strokeWidth="3.5" strokeLinecap="round" strokeDasharray={`${L * f} ${L}`} style={{ stroke: c, filter: `drop-shadow(0 0 2px ${c})` }} />
        {f2 !== null && <path d="M9 20 A11 11 0 0 1 31 20" fill="none" strokeWidth="1.6" strokeLinecap="round" strokeDasharray={`${L2 * f2} ${L2}`} style={{ stroke: "#ffb547" }} />}
      </svg>
      <div className="jv-g1 font-semibold leading-none -mt-[.92em] tabular-nums" style={{ color: c }}>{vazio ? "—" : `${Math.round(valor * t)}${sufixo}`}</div>
      <div className="jv-g2 tracking-wide text-[color:var(--jv-t5)] mt-0.5 leading-none">{rotulo}</div>
    </div>
  );
}

function Jarvis(props) {
  const { usuario } = props;
  const { dados: categorias } = useTabela("categorias_orcamento");
  const { dados: orc } = useTabela("orcamento_pi_item");
  const { dados: apont } = useTabela("apontamentos_horas", { select: "id,pi_id,status,entrada,saida,horas_totais,horas_normais,horas_extras,categoria_normal_id,categoria_extra_id" });
  const { dados: rdos } = useTabela("rdos", { select: "id,pi_id,status,pdf_path,data,created_at" });
  const { dados: ocs } = useTabela("ocorrencias", { select: "id,pi_id,status,pdf_path,rdo_id,created_at" });
  const { dados: solic } = useTabela("solicitacoes_alteracao_cronograma", { select: "id,etapa_id,status" });
  const { dados: lidos } = useTabela("documentos_lidos", { select: "caminho", filtro: [["usuario_id", usuario?.id]] });
  const { dados: cfgFoto } = useTabela("configuracoes", { filtro: [["chave", "avanco_diario"]] });
  return <JarvisTela {...props} categorias={categorias} orc={orc} apont={apont} rdos={rdos} ocs={ocs} solic={solic} lidos={lidos} fotos={cfgFoto[0]?.valor || SEM_FOTOS} />;
}
const VAZIO = [], SEM_FOTOS = {};
const INDICADORES_PUBLICOS = INDICADORES_JV.filter(([k]) => k !== "material" && k !== "horas");

// ---- Jarvis público: busca os dados liberados pelo servidor e atualiza sozinho ----
const USUARIO_PUBLICO = { id: "publico" };
const naoFaz = () => {};
function JarvisPublico({ codigo }) {
  const [dados, setDados] = useState(null);
  const [estado, setEstado] = useState("carregando"); // carregando | ok | indisponivel | falha
  const [tentativa, setTentativa] = useState(0);
  useEffect(() => {
    let vivo = true, ocupado = false;
    const buscar = async () => {
      if (ocupado) return; ocupado = true;
      try {
        const r = await fetch("/api/configuracoes", { headers: { "x-jarvis-codigo": codigo }, cache: "no-store" });
        const j = await r.json().catch(() => null);
        if (!vivo) return;
        if (r.status === 404) { setDados(null); setEstado("indisponivel"); } // desabilitado: some da tela
        else if (r.ok && j) { PRAZOS.medicoes = j.prazoMedicoes; setDados(j); setEstado("ok"); }
        else setEstado("falha");
      } catch { if (vivo) setEstado("falha"); } finally { ocupado = false; }
    };
    buscar();
    const relogio = setInterval(() => { if (document.visibilityState === "visible") buscar(); }, 120000);
    const aoVoltar = () => { if (document.visibilityState === "visible") buscar(); };
    document.addEventListener("visibilitychange", aoVoltar);
    return () => { vivo = false; clearInterval(relogio); document.removeEventListener("visibilitychange", aoVoltar); };
  }, [codigo, tentativa]);
  if (dados) return <JarvisTela pis={dados.pis} etapasBrutas={dados.etapas} usuario={USUARIO_PUBLICO} onFechar={naoFaz} publico={dados} desatualizado={estado === "falha"}
    categorias={VAZIO} orc={VAZIO} apont={VAZIO} rdos={VAZIO} ocs={VAZIO} solic={VAZIO} lidos={VAZIO} fotos={dados.fotos} />;
  return (
    <div className="fixed inset-0 flex items-center justify-center p-6 font-mono text-center text-[color:var(--jv-t)]" style={{ background: "var(--jv-fundo)", ...TEMAS_JV.claro }}>
      <div>
        <div className="text-[15px] tracking-[0.35em] text-[color:var(--jv-t0)]">J.A.R.V.I.S.</div>
        <div className="mt-3 text-[12px] tracking-widest text-[color:var(--jv-t2)]" role="status">
          {estado === "carregando" ? "CARREGANDO..." : estado === "indisponivel" ? "ESTE LINK NÃO ESTÁ DISPONÍVEL · PEÇA UM NOVO À CONTRIC" : "NÃO FOI POSSÍVEL CARREGAR AGORA"}
        </div>
        {estado === "falha" && <button onClick={() => { setEstado("carregando"); setTentativa((n) => n + 1); }} className="mt-4 border border-[color:var(--jv-ac)] px-4 py-1.5 text-[11px] tracking-wider text-[color:var(--jv-t0)]">TENTAR DE NOVO</button>}
      </div>
    </div>
  );
}

// ---- detalhe do PI no Jarvis público: Gantt + etapas em atraso e atrasando ----
// em atraso = passou do término sem concluir; atrasando = dentro do prazo, mas mais de 10 pontos abaixo do
// previsto para hoje (mesma regra do quadro de ritmo da página Cronograma)
function etapasEmRisco(etapas) {
  const porId = new Map(etapas.map((e) => [e.id, e]));
  const caminho = (e) => { const n = []; for (let p = porId.get(e.parent_etapa_id), k = 0; p && k < 5; p = porId.get(p.parent_etapa_id), k++) n.unshift(p.nome); return n.join(" › "); };
  const atraso = [], atrasando = [];
  etapas.filter((e) => !e.calculada && e.status !== "concluida" && e.data_prevista_fim).forEach((e) => {
    const falta = diasAte(e.data_prevista_fim), feito = Math.round(Math.min(100, Number(e.percentual) || 0));
    if (falta === null) return;
    if (falta < 0) { atraso.push({ e, caminho: caminho(e), feito, previsto: 100, dias: -falta }); return; }
    if (!e.data_prevista_inicio || diasAte(e.data_prevista_inicio) > 0) return;
    const ini = new Date(`${e.data_prevista_inicio}T00:00:00`).getTime(), fim = new Date(`${e.data_prevista_fim}T00:00:00`).getTime() + 86400000;
    const previsto = Math.max(0, Math.min(100, Math.round(((Date.now() - ini) / (fim - ini)) * 100)));
    if (feito - previsto < -10) atrasando.push({ e, caminho: caminho(e), feito, previsto, dias: falta });
  });
  return { atraso: atraso.sort((a, b) => b.dias - a.dias), atrasando: atrasando.sort((a, b) => (a.feito - a.previsto) - (b.feito - b.previsto)) };
}
function DetalhePublico({ cartao, pis, etapas, deps, tema, onFechar }) {
  const { p } = cartao;
  const obras = pis.filter((x) => x.pi_pai_id === p.id);
  const lista = obras.length ? obras : [p];
  const ids = new Set(lista.map((x) => x.id));
  const ets = etapas.filter((e) => ids.has(e.pi_id));
  const { atraso, atrasando } = etapasEmRisco(ets);
  const [estreito, setEstreito] = useState(false);
  const fecharRef = useRef(null);
  useEffect(() => {
    const medir = () => setEstreito(window.innerWidth < 760); medir();
    const esc = (e) => e.key === "Escape" && onFechar();
    window.addEventListener("resize", medir); document.addEventListener("keydown", esc); fecharRef.current?.focus();
    const antes = document.activeElement;
    return () => { window.removeEventListener("resize", medir); document.removeEventListener("keydown", esc); if (antes?.isConnected) antes.blur?.(); };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  const codigoDe = (id) => pis.find((x) => x.id === id)?.codigo;
  const grupo = (titulo, itens, cor, texto, vazio) => (
    <section className="jv-c p-3 min-w-0">
      <h3 className="text-[11px] tracking-widest font-bold" style={{ color: itens.length ? cor : JV.bom }}>{titulo} ({itens.length})</h3>
      {itens.length === 0 && <div className="mt-2 text-[12px] text-[color:var(--jv-t5)]">{vazio}</div>}
      <ul className="mt-1 divide-y divide-[color:var(--jv-bd)]">
        {itens.map((i) => (
          <li key={i.e.id} className="py-2 flex items-start gap-3">
            <div className="min-w-0 flex-1">
              {(obras.length > 0 || i.caminho) && <div className="text-[10px] text-[color:var(--jv-t5)] break-words">{[obras.length > 0 && codigoDe(i.e.pi_id), i.caminho].filter(Boolean).join(" › ")}</div>}
              <div className="text-[13px] font-semibold text-[color:var(--jv-t0)] break-words">{i.e.nome}</div>
              <div className="text-[11px] text-[color:var(--jv-t3)]">{formatarData(i.e.data_prevista_inicio)} → {formatarData(i.e.data_prevista_fim)}{textoHorario(i.e)}</div>
            </div>
            <div className="shrink-0 text-right">
              <div className="text-[12px] font-bold" style={{ color: cor }}>{texto(i)}</div>
              <div className="text-[11px] text-[color:var(--jv-t3)]">feito {i.feito}% · previsto {i.previsto}%</div>
            </div>
          </li>
        ))}
      </ul>
    </section>
  );
  return (
    <div className="fixed inset-0 z-[75] overflow-y-auto font-mono text-[color:var(--jv-t)] p-3 md:p-5" role="dialog" aria-modal="true" aria-label={`Cronograma do PI ${p.codigo}`} style={{ background: "var(--jv-fundo)", ...TEMAS_JV[tema] }}>
      <div className="max-w-[1900px] mx-auto flex flex-col gap-3">
        <div className="flex items-start gap-3">
          <div className="min-w-0 flex-1 font-bold">
            <div className="text-[18px] text-[color:var(--jv-t0)] break-words"><span className="text-[color:var(--jv-ac)]">{p.codigo}</span> {p.cliente}</div>
            <div className="text-[13px] text-[color:var(--jv-t3)] break-words">{p.projeto}</div>
            <div className="mt-1 text-[11px] font-normal text-[color:var(--jv-t2)]">AVANÇO {cartao.avanco ?? "—"}% · PREVISTO HOJE {cartao.plan === null ? "—" : `${cartao.plan}%`} · PRAZO {formatarData(cartao.prazo)} · FIM PREVISTO {formatarData(cartao.finalizacao)}</div>
          </div>
          <LogoContric tema={tema} className="hidden sm:block h-11 w-auto shrink-0 order-last" />
          <button ref={fecharRef} onClick={onFechar} className="shrink-0 border border-[color:var(--jv-ac)] px-3 py-1.5 text-[11px] tracking-wider text-[color:var(--jv-t0)] hover:bg-[color:var(--jv-hv)]">‹ VOLTAR</button>
        </div>
        {ets.length > 0
          ? <div className="font-body text-textmain"><GanttDesenho pis={lista} todosPis={pis} etapas={ets} deps={deps} compacto={estreito} altura="max(280px, 58dvh)" /></div>
          : <div className="jv-c p-8 text-center text-[12px] tracking-widest text-[color:var(--jv-t4)]">CRONOGRAMA AINDA SEM ETAPAS</div>}
        {ets.length > 0 && <div className="grid grid-cols-1 lg:grid-cols-2 gap-3 items-start">
          {grupo("ETAPAS EM ATRASO", atraso, tema === "claro" ? "#c81e2e" : "#ff6b78", (i) => `${i.dias} dia${i.dias > 1 ? "s" : ""} de atraso`, "Nenhuma etapa passou do término previsto.")}
          {grupo("ETAPAS ATRASANDO", atrasando, tema === "claro" ? "#a35a00" : "#ffb547", (i) => (i.dias === 0 ? "termina hoje" : `termina em ${i.dias} dia${i.dias > 1 ? "s" : ""}`), "Nenhuma etapa em andamento está abaixo do ritmo.")}
        </div>}
      </div>
    </div>
  );
}

// ---- botão do Master: habilitar/desabilitar o link público ----
// montarVista: devolve a configuração atual da tela, gravada no servidor só ao gerar um link
function BotaoLinkPublico({ montarVista }) {
  const [aberto, setAberto] = useState(false);
  const [cfg, setCfg] = useState(null); // { ativo, codigo }
  const [erro, setErro] = useState("");
  const [ocupado, setOcupado] = useState(false);
  const [copiado, setCopiado] = useState(false);
  const [confirmar, setConfirmar] = useState(false);
  const chamar = async (op) => {
    setOcupado(true); setErro(""); setCopiado(false); setConfirmar(false);
    const { ok, json } = await chamarApi("/api/configuracoes", { acao: "jarvis_publico", op, ...(op === "ativar" || op === "novo" ? { vista: montarVista() } : {}) });
    if (ok) setCfg(json); else setErro(json.error || "Não foi possível concluir.");
    setOcupado(false);
  };
  useEffect(() => { chamar("ver"); }, []);
  const link = cfg?.codigo ? `${window.location.origin}/jarvis/${cfg.codigo}` : "";
  const copiar = async () => { try { await navigator.clipboard.writeText(link); setCopiado(true); } catch { setErro("Selecione o link e copie com Ctrl+C."); } };
  const bt = "border border-[color:var(--jv-bd)] px-2 py-1.5 hover:border-[color:var(--jv-ac)] disabled:opacity-40";
  return (
    <div className="relative">
      <button onClick={() => setAberto((v) => !v)} aria-expanded={aberto} title="Visualização pública do Jarvis (somente Master)"
        className="jv-k border border-[color:var(--jv-bd)] px-3 py-1 text-[10px] tracking-wider text-[color:var(--jv-t2)] hover:bg-[color:var(--jv-hv)]">
        LINK PÚBLICO: <b style={{ color: cfg?.ativo ? JV.bom : "var(--jv-t5)" }}>{cfg ? (cfg.ativo ? "HABILITADO" : "DESABILITADO") : erro ? "?" : "..."}</b> ▾
      </button>
      {aberto && (
        <div className="absolute right-0 max-sm:right-auto max-sm:left-0 top-full mt-1 z-20 w-[min(400px,88vw)] border border-[color:var(--jv-ac)] bg-[color:var(--jv-pop)] p-3 text-[11px] text-[color:var(--jv-t2)] shadow-[0_0_24px_rgba(41,211,255,.25)]">
          <div className="leading-relaxed">Quem tiver o link vê este painel <b>sem usuário e senha</b>, do jeito que a sua tela estava quando o link foi gerado: mesmos PIs, indicadores, ordem, tamanhos e visual. O que você mudar depois não altera o link. Valores, material, horas e nomes de responsáveis não aparecem.</div>
          {cfg?.gravado && <div className="mt-2 text-[color:var(--jv-t5)]">LINK GERADO COM {cfg.gravado.pis} PI(s){cfg.gravado.por ? ` · ${cfg.gravado.por}` : ""} · {new Date(cfg.gravado.em).toLocaleString("pt-BR", { dateStyle: "short", timeStyle: "short" })}</div>}
          {erro && <div className="mt-2" style={{ color: "#ff6b78" }} role="alert">{erro}</div>}
          {link && <div className="flex gap-1.5 mt-2">
            <input readOnly value={link} onFocus={(e) => e.target.select()} aria-label="Link público" className="flex-1 min-w-0 bg-transparent border border-[color:var(--jv-bd)] px-2 py-1.5 text-[color:var(--jv-t0)] outline-none" />
            <button onClick={copiar} className={bt}>{copiado ? "COPIADO ✓" : "COPIAR"}</button>
          </div>}
          <div className="flex flex-wrap gap-1.5 mt-2">
            <button onClick={() => chamar(cfg?.ativo ? "desativar" : "ativar")} disabled={ocupado || !cfg} className={`${bt} flex-1 !border-[color:var(--jv-ac)] text-[color:var(--jv-t0)]`}>{ocupado ? "AGUARDE..." : cfg?.ativo ? "DESABILITAR" : "HABILITAR"}</button>
            {cfg?.ativo && !confirmar && <button onClick={() => setConfirmar(true)} disabled={ocupado} className={bt}>GERAR OUTRO LINK</button>}
          </div>
          {confirmar && <div className="mt-2 border border-[#ffb547] p-2">
            O link atual para de funcionar para todos, e o novo mostra a sua tela como está agora. Gerar?
            <div className="flex gap-1.5 mt-1.5"><button onClick={() => chamar("novo")} className={bt}>SIM, GERAR</button><button onClick={() => setConfirmar(false)} className={bt}>CANCELAR</button></div>
          </div>}
        </div>
      )}
    </div>
  );
}

function JarvisTela({ pis, etapasBrutas, usuario, onFechar, publico = null, desatualizado = false, categorias, orc, apont, rdos, ocs, solic, lidos, fotos }) {
  const agora = useRelogio();
  const verValores = !publico && (pode(usuario, "dashboard.valores") || pode(usuario, "relatorio.ver"));
  const verHoras = !publico && (verValores || pode(usuario, "financeiro.horas"));
  const LISTA_IND = publico ? INDICADORES_PUBLICOS : INDICADORES_JV, TODOS_IND = LISTA_IND.map(([k]) => k);
  const vista = publico?.vista; // público: configuração gravada no link; o visitante não altera
  const [detalheId, setDetalheId] = useState(null); // público: PI aberto (Gantt + atrasos)

  // ---- seleção de PIs (guardada por usuário neste navegador) ----
  const chave = `contric:jarvis:${usuario?.id}`;
  const [sel, setSel] = useState(null); // null = todos os abertos
  useEffect(() => { try { const s = JSON.parse(localStorage.getItem(chave) || "null"); if (Array.isArray(s)) setSel(s); } catch { /* sem armazenamento */ } }, [chave]);
  const salvarSel = (s) => { setSel(s); try { if (s === null) localStorage.removeItem(chave); else localStorage.setItem(chave, JSON.stringify(s)); } catch { /* ignora */ } };
  const [filtroAberto, setFiltroAberto] = useState(false);
  const [buscaF, setBuscaF] = useState("");
  const [pagina, setPagina] = useState(0);
  // quantos PIs por tela e tema (claro/escuro), guardados por usuário neste navegador
  const [porTela, setPorTela] = useState(vista?.porTela || 40);
  // inicialização (não mostra de novo no mesmo dia se o usuário pediu), filtros rápidos, ordem manual (arrastar) e gráficos
  const [boot, setBoot] = useState(() => { try { return localStorage.getItem(`contric:jarvis:${usuario?.id}:bootDia`) !== new Date().toLocaleDateString("sv-SE"); } catch { return true; } });
  const fimBoot = (naoHoje) => { if (naoHoje) { try { localStorage.setItem(`${chave}:bootDia`, new Date().toLocaleDateString("sv-SE")); } catch { /* ignora */ } } setBoot(false); };
  const [rapidos, setRapidos] = useState([]); // noRitmo | foraRitmo | atrasadas | ocNaoLidas
  const alternarRapido = (k) => { setRapidos((r) => (r.includes(k) ? r.filter((x) => x !== k) : [...r.filter((x) => !(k === "noRitmo" && x === "foraRitmo") && !(k === "foraRitmo" && x === "noRitmo")), k])); setPagina(0); };
  const [ordem, setOrdem] = useState(vista?.ordem || []);
  const [arrastando, setArrastando] = useState(null);
  // tamanho dos quadros ajustado à mão: { [id do PI]: { w: colunas de 12, h: altura mínima em px } }
  const [tamanhos, setTamanhos] = useState(vista?.tamanhos || {});
  const tamanhosRef = useRef(tamanhos); tamanhosRef.current = tamanhos;
  const gradeRef = useRef(null);
  const redimRef = useRef({ ativo: false, fim: 0 }); // evita arrastar/abrir o PI ao soltar a borda
  // indicadores mostrados nos quadros (valem para todos os PIs)
  const [indicadores, setIndicadores] = useState(vista?.indicadores || TODOS_IND);
  const [indAberto, setIndAberto] = useState(false);
  const salvarInd = (l) => { setIndicadores(l); try { localStorage.setItem(`${chave}:indicadores`, JSON.stringify(l)); } catch { /* ignora */ } };
  const mostra = (k) => indicadores.includes(k);
  const larguraMed = LARGURA_MEDIDOR[indicadores.length] || 16;
  const [foco, setFoco] = useState(null);
  const [verGraficos, setVerGraficos] = useState(vista?.graficos || false); // padrão: sem gráficos e visual claro (cada um pode mudar)
  const [tema, setTema] = useState(vista?.tema || "claro");
  useEffect(() => {
    if (publico) return;
    try {
      const n = Number(localStorage.getItem(`${chave}:porTela`)); if (OPCOES_POR_TELA.includes(n)) setPorTela(n);
      const tm = localStorage.getItem(`${chave}:tema`); if (tm === "claro" || tm === "escuro") setTema(tm);
      const od = JSON.parse(localStorage.getItem(`${chave}:ordem`) || "[]"); if (Array.isArray(od)) setOrdem(od);
      const ind = JSON.parse(localStorage.getItem(`${chave}:indicadores`) || "null"); if (Array.isArray(ind)) setIndicadores(TODOS_IND.filter((k) => ind.includes(k)));
      const tq = JSON.parse(localStorage.getItem(`${chave}:tamanhos`) || "{}"); if (tq && typeof tq === "object" && !Array.isArray(tq)) setTamanhos(tq);
      if (localStorage.getItem(`${chave}:graficos`) === "1") setVerGraficos(true);
    } catch { /* sem armazenamento */ }
  }, [chave]);
  useEffect(() => { if (boot) return; const esc = (e) => e.key === "Escape" && (filtroAberto || indAberto ? (setFiltroAberto(false), setIndAberto(false)) : onFechar()); document.addEventListener("keydown", esc); return () => document.removeEventListener("keydown", esc); }, [filtroAberto, indAberto, onFechar, boot]);

  // contrato: só o PI Pai (consolidado das obras)
  const visiveis = new Set(pis.map((p) => p.id));
  const principais = pis.filter((p) => !(p.pi_pai_id && visiveis.has(p.pi_pai_id))).sort((a, b) => String(a.codigo).localeCompare(String(b.codigo), "pt-BR", { numeric: true }));
  const candidatos = publico ? principais : sel === null ? principais.filter(ehAbertoPi) : principais.filter((p) => sel.includes(p.id));

  // ---- indicadores de cada PI ----
  const etapas = useMemo(() => consolidarMacros(etapasBrutas), [etapasBrutas]);
  const lidosSet = useMemo(() => new Set(lidos.map((l) => l.caminho)), [lidos]);
  const hojeIso = new Date().toLocaleDateString("sv-SE");
  const diaFoto = Object.keys(fotos).filter((d) => d <= hojeIso).sort().pop(); // foto das 7h = fim do dia anterior
  const grupoCat = useMemo(() => Object.fromEntries(categorias.map((c) => [c.id, c.grupo])), [categorias]);
  const recente = (iso) => iso && Date.now() - new Date(iso).getTime() < 30 * 86400000;

  const cartoes = useMemo(() => candidatos.map((p) => {
    const filhos = pis.filter((x) => x.pi_pai_id === p.id).map((x) => x.id);
    const ids = filhos.length ? filhos : [p.id];
    const doPi = (l) => l.filter((x) => ids.includes(x.pi_id));
    const ets = doPi(etapas);
    const macros = ets.filter((e) => !e.parent_etapa_id);
    const pct = (e) => (e.status === "concluida" ? 100 : Math.min(100, Number(e.percentual) || 0));
    const avanco = avancoPonderado(ets);
    // ritmo: avanço real ÷ previsto para hoje
    const hoje = new Date(); hoje.setHours(12, 0, 0, 0);
    const comDatas = macros.filter((e) => e.data_prevista_inicio && e.data_prevista_fim);
    const planP = previstoPonderado(ets); const plan = planP === null ? null : planP;
    const ritmo = plan !== null && plan >= 0.5 && avanco !== null ? Math.round((avanco / plan) * 100) : null;
    // consumo (realizado ÷ orçado) — horas somam os lançamentos
    const itens = doPi(orc);
    const somaG = (g, campo) => itens.filter((i) => grupoCat[i.categoria_id] === g).reduce((s, i) => s + (Number(i[campo]) || 0), 0);
    const apontado = doPi(apont).filter((a) => a.status !== "rejeitado").reduce((s, a) => {
      const h = horasDoLancamento(a);
      return s + (grupoCat[a.categoria_normal_id] === "moi_horas" ? h.normais : 0) + (grupoCat[a.categoria_extra_id] === "moi_horas" ? h.extras : 0);
    }, 0);
    const orcM = somaG("compra_reais", "valor_orcado"), orcH = somaG("moi_horas", "valor_orcado");
    const material = orcM ? Math.round((somaG("compra_reais", "valor_realizado") / orcM) * 100) : null;
    const horas = orcH ? Math.round(((somaG("moi_horas", "valor_realizado") + apontado) / orcH) * 100) : null;
    const atrasadas = ets.filter((e) => !e.calculada && e.status !== "concluida" && (diasAte(e.data_prevista_fim) ?? 0) < 0).length;
    const finalizacao = ets.map((e) => e.data_prevista_fim).filter(Boolean).sort().pop() || null;
    const prazo = p.prazo || null;
    const fimAposPrazo = !!(finalizacao && prazo && finalizacao > prazo);
    const meds = ets.filter((e) => e.medicao && e.status !== "concluida" && e.data_prevista_fim);
    const med20 = meds.filter((e) => diasAte(e.data_prevista_fim) <= PRAZOS.medicoes);
    const medVencida = meds.some((e) => diasAte(e.data_prevista_fim) < 0);
    const idsEt = new Set(ets.map((e) => e.id));
    const rd = doPi(rdos), oc = doPi(ocs).filter((o) => !o.rdo_id);
    const cont = (k) => ids.reduce((s, id) => s + (publico?.contagens[id]?.[k] || 0), 0); // público: só as contagens do servidor
    const pend = publico ? cont("pend") : rd.filter((r) => r.status === "pendente").length + doPi(apont).filter((a) => a.status === "pendente" && !(a.entrada && !a.saida)).length
      + oc.filter((o) => o.status === "pendente").length + solic.filter((s) => idsEt.has(s.etapa_id) && String(s.status || "").startsWith("pendente")).length;
    // alerta (triângulo): RDO/ocorrência em aprovação ou com PDF não aberto por mim (últimos 30 dias)
    const rdoAprov = publico ? cont("rdoAprov") : rd.filter((r) => r.status === "pendente").length, ocAprov = publico ? cont("ocAprov") : oc.filter((o) => o.status === "pendente").length;
    const naoLidosOc = oc.filter((x) => x.pdf_path && !lidosSet.has(x.pdf_path) && recente(x.created_at) && x.status !== "rejeitada").length;
    const naoLidos = [...rd, ...oc].filter((x) => x.pdf_path && !lidosSet.has(x.pdf_path) && recente(x.created_at || x.data) && !["rejeitado", "rejeitada"].includes(x.status)).length;
    const ontemV = diaFoto ? fotos[diaFoto]?.[p.id] ?? null : null;
    const perigo = { ritmo: ritmo !== null && ritmo < 80, material: material !== null && avanco !== null && material > avanco,
      horas: horas !== null && avanco !== null && horas > avanco, atrasadas: atrasadas > 0, fim: fimAposPrazo, pend: pend > 0, med: medVencida };
    const qtdPerigo = Object.values(perigo).filter(Boolean).length;
    return { p, obras: filhos.length, avanco, ritmo, plan: plan === null ? null : Math.round(plan), ontem: ontemV, material, horas, atrasadas, prazo, finalizacao, fimAposPrazo,
      med20: med20.length, medValor: med20.reduce((s, e) => s + Number(e.medicao_valor || 0), 0), pend, perigo, qtdPerigo, rdoAprov, ocAprov, naoLidos, naoLidosOc };
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }).sort((a, b) => b.qtdPerigo - a.qtdPerigo || String(a.p.codigo).localeCompare(String(b.p.codigo), "pt-BR", { numeric: true })), [candidatos.map((p) => p.id).join(","), etapas, orc, apont, rdos, ocs, solic, lidosSet, categorias, diaFoto]);

  // ordem manual (arrastar e soltar), guardada por usuário; PIs novos entram no fim pela ordem automática
  const ordenados = useMemo(() => {
    if (!ordem.length) return cartoes;
    const pos = new Map(ordem.map((id, i) => [id, i]));
    return [...cartoes].sort((a, b) => (pos.has(a.p.id) ? pos.get(a.p.id) : 1e6 + cartoes.indexOf(a)) - (pos.has(b.p.id) ? pos.get(b.p.id) : 1e6 + cartoes.indexOf(b)));
  }, [cartoes, ordem]);
  const FILTROS_RAPIDOS = [
    ["noRitmo", "NO RITMO", (c) => c.ritmo !== null && c.ritmo >= 95],
    ["foraRitmo", "FORA DO RITMO", (c) => c.ritmo !== null && c.ritmo < 95],
    ["atrasadas", "ETAPAS ATRASADAS", (c) => c.atrasadas > 0],
    ...(publico ? [] : [["ocNaoLidas", "OCORRÊNCIAS NÃO LIDAS", (c) => c.naoLidosOc > 0]]),
  ];
  const filtrados = ordenados.filter((c) => rapidos.every((k) => FILTROS_RAPIDOS.find((f) => f[0] === k)[2](c)));
  const soltar = (alvoId) => {
    if (!arrastando || arrastando === alvoId) return;
    const ids = ordenados.map((c) => c.p.id).filter((id) => id !== arrastando);
    ids.splice(ids.indexOf(alvoId), 0, arrastando);
    setOrdem(ids); setArrastando(null);
    try { localStorage.setItem(`${chave}:ordem`, JSON.stringify(ids)); } catch { /* ignora */ }
  };
  // puxar uma borda ou canto do quadro (dx/dy: -1, 0 ou 1 = lado puxado); a largura encaixa em 12 colunas
  const iniciarRedim = (e, id, dx, dy) => {
    if (e.button !== 0) return;
    e.preventDefault(); e.stopPropagation();
    const alca = e.currentTarget, r = alca.parentElement.getBoundingClientRect();
    const coluna = (gradeRef.current.clientWidth + 8) / 12, x0 = e.clientX, y0 = e.clientY;
    redimRef.current.ativo = true;
    try { alca.setPointerCapture(e.pointerId); } catch { /* segue sem captura */ }
    const mover = (ev) => setTamanhos((s) => {
      const n = { ...(s[id] || {}) };
      if (dx) n.w = Math.max(2, Math.min(12, Math.round((r.width + 8 + (ev.clientX - x0) * dx) / coluna)));
      if (dy) n.h = Math.max(80, Math.min(900, Math.round((r.height + (ev.clientY - y0) * dy) / 10) * 10));
      return { ...s, [id]: n };
    });
    const soltarAlca = () => {
      window.removeEventListener("pointermove", mover); window.removeEventListener("pointerup", soltarAlca); window.removeEventListener("pointercancel", soltarAlca);
      redimRef.current = { ativo: false, fim: Date.now() };
      setTimeout(() => { try { localStorage.setItem(`${chave}:tamanhos`, JSON.stringify(tamanhosRef.current)); } catch { /* ignora */ } }, 50);
    };
    window.addEventListener("pointermove", mover); window.addEventListener("pointerup", soltarAlca); window.addEventListener("pointercancel", soltarAlca);
  };
  // volta tamanhos e ordem ao padrão (4 por linha, alertas primeiro)
  const restaurarLayout = () => { setOrdem([]); setTamanhos({}); try { localStorage.removeItem(`${chave}:ordem`); localStorage.removeItem(`${chave}:tamanhos`); } catch { /* ignora */ } };
  const paginas = Math.max(1, Math.ceil(filtrados.length / porTela));
  const pag = Math.min(pagina, paginas - 1);
  const daPagina = filtrados.slice(pag * porTela, pag * porTela + porTela);
  const ticker = cartoes.flatMap((c) => [c.perigo.atrasadas && `${c.p.codigo} · ${c.atrasadas} ETAPA(S) ATRASADA(S)`, c.perigo.ritmo && `${c.p.codigo} · RITMO ${c.ritmo}%`,
    c.perigo.fim && `${c.p.codigo} · FIM PREVISTO APÓS O PRAZO`, c.perigo.med && `${c.p.codigo} · MEDIÇÃO VENCIDA`, c.naoLidosOc && `${c.p.codigo} · ${c.naoLidosOc} OCORRÊNCIA(S) NÃO LIDA(S)`,
    c.perigo.material && `${c.p.codigo} · MATERIAL ${c.material}% > AVANÇO`, c.perigo.horas && `${c.p.codigo} · HORAS ${c.horas}% > AVANÇO`].filter(Boolean));
  const t = useAnimacaoJarvis(`${pag}|${daPagina.map((c) => c.p.id).join(",")}|${etapasBrutas.length}|${orc.length}`);
  const detalhe = detalheId ? cartoes.find((c) => c.p.id === detalheId) : null;
  const totalAlertas = cartoes.filter((c) => c.qtdPerigo > 0).length;
  const ritmos = cartoes.map((c) => c.ritmo).filter((r) => r !== null);
  const ritmoMedio = ritmos.length ? Math.round(ritmos.reduce((s, r) => s + r, 0) / ritmos.length) : null;
  const dataBR = (iso) => (iso ? iso.slice(2, 10).split("-").reverse().join("/") : "—");
  const termoF = buscaF.trim().toLowerCase();
  const listaFiltro = principais.filter((p) => !termoF || [p.codigo, p.cliente, p.projeto].some((c) => (c || "").toLowerCase().includes(termoF)));
  const marcado = (id) => (sel === null ? ehAbertoPi(principais.find((p) => p.id === id) || {}) : sel.includes(id));
  const alternar = (id) => { const base = sel === null ? principais.filter(ehAbertoPi).map((p) => p.id) : sel; salvarSel(base.includes(id) ? base.filter((x) => x !== id) : [...base, id]); setPagina(0); };

  return (
    <div className="fixed inset-0 z-[70] overflow-y-auto text-[color:var(--jv-t)] font-mono jarvis"
      style={{ background: "var(--jv-fundo)", ...TEMAS_JV[tema] }}>
      {boot && <JarvisBoot tema={tema} onFim={fimBoot} />}
      <style>{`
        .jarvis{background-image:repeating-linear-gradient(0deg,var(--jv-scan) 0 1px,transparent 1px 3px)}
        .jv-hex{position:fixed;inset:0;pointer-events:none;opacity:.07;background-image:url("data:image/svg+xml,%3Csvg xmlns=%27http://www.w3.org/2000/svg%27 width=%2756%27 height=%2798%27%3E%3Cpath d=%27M28 0L56 16v33L28 65 0 49V16zM28 65v33%27 fill=%27none%27 stroke=%27%2329d3ff%27 stroke-width=%271%27/%3E%3C/svg%3E")}
        .jv-tk{display:inline-block;white-space:nowrap;padding-left:100%;animation:jvtk linear infinite}
        @keyframes jvtk{to{transform:translateX(-100%)}}
        .jv-arr{opacity:.35;outline:1px dashed var(--jv-ac)}.jv-alvo{box-shadow:inset 3px 0 0 var(--jv-ac)}
        .jv-c{position:relative;border:1px solid var(--jv-bd);background:var(--jv-card)}
        .jv-c:before,.jv-c:after{content:"";position:absolute;width:9px;height:9px;border-color:var(--jv-ac);border-style:solid}
        .jv-c:before{top:-1px;left:-1px;border-width:1px 0 0 1px}.jv-c:after{bottom:-1px;right:-1px;border-width:0 1px 1px 0}
        .jv-grade{display:grid;gap:8px;grid-template-columns:minmax(0,1fr)}
        .jv-q{container-type:inline-size;min-width:0;display:flex}
        .jv-f1{font-size:clamp(14px,4.3cqw,32px)}.jv-f2{font-size:clamp(12px,3.5cqw,26px)}.jv-g1{font-size:clamp(10px,var(--gn),60px)}.jv-g2{font-size:clamp(8px,var(--gr),24px)}.jv-f4{font-size:clamp(9.5px,2.7cqw,20px)}.jv-f5{font-size:clamp(8px,2.3cqw,17px)}
        .jv-ok{border-color:transparent;border-radius:8px}.jv-ok:before,.jv-ok:after{display:none}
        .jv-aro{position:absolute;inset:-1px;border:clamp(4px,1.4cqw,9px) solid #3ee08f;border-radius:8px;filter:drop-shadow(0 0 3px #3ee08f);pointer-events:none}
        .jv-h{display:none;position:absolute;z-index:3;touch-action:none}
        @media (min-width:640px){.jv-grade{grid-template-columns:repeat(2,minmax(0,1fr))}}
        @media (min-width:1024px){.jv-grade{grid-template-columns:repeat(12,minmax(0,1fr))}.jv-q{grid-column:span var(--w);min-height:var(--h)}.jv-h{display:block}}
        .jv-q:hover .jv-canto{border-color:var(--jv-ac)}
        .jv-pisca{animation:jvp 1s steps(2,start) infinite}
        @keyframes jvp{50%{background:rgba(255,40,60,.28);box-shadow:inset 0 0 0 1px #ff4d5e}}
        .jv-gira{transform-origin:26px 26px;animation:jvg 8s linear infinite}.jv-gira2{transform-origin:26px 26px;animation:jvg 5s linear infinite reverse}
        @keyframes jvg{to{transform:rotate(360deg)}}
        .jv-k{clip-path:polygon(7px 0,100% 0,calc(100% - 7px) 100%,0 100%)}
        @media (prefers-reduced-motion: reduce){.jv-pisca,.jv-gira,.jv-gira2,.jv-tk{animation:none}}
      `}</style>
      <div className="jv-hex" aria-hidden="true" />
      <div className="max-w-[1900px] mx-auto p-3 md:p-5">
        {/* cabeçalho HUD */}
        <div className="flex flex-wrap items-center gap-3 mb-3">
          <svg viewBox="0 0 52 52" className="w-12 h-12 shrink-0" aria-hidden="true">
            <circle cx="26" cy="26" r="24" fill="none" style={{ stroke: "var(--jv-bd)" }} strokeWidth="1" />
            <g className="jv-gira"><circle cx="26" cy="26" r="20" fill="none" style={{ stroke: "var(--jv-ac)" }} strokeWidth="2" strokeDasharray="18 8" /></g>
            <g className="jv-gira2"><circle cx="26" cy="26" r="14" fill="none" style={{ stroke: "var(--jv-ac2)" }} strokeWidth="1.5" strokeDasharray="4 4" /></g>
            <circle cx="26" cy="26" r="6" opacity=".85" style={{ fill: "var(--jv-ac)", filter: "drop-shadow(0 0 6px var(--jv-ac))" }} />
          </svg>
          <div className="min-w-0 max-sm:order-1 max-sm:basis-full">
            <div className="text-[15px] tracking-[0.35em] text-[color:var(--jv-t0)]">J.A.R.V.I.S.</div>
            <div className="text-[10px] tracking-[0.2em] text-[color:var(--jv-t4)]">COCKPIT DE OBRAS · {agora.toLocaleDateString("pt-BR")} {agora.toLocaleTimeString("pt-BR")}</div>
          </div>
          <LogoContric tema={tema} className="h-11 w-auto shrink-0 ml-auto xl:ml-0 xl:order-last" />
          <div className="flex flex-wrap gap-1.5 max-sm:order-2 basis-full xl:basis-auto xl:ml-auto">
            <div className="jv-k border border-[color:var(--jv-bd)] px-3 py-1 text-[10px] tracking-wider text-[color:var(--jv-t2)]">PIs <b className="text-[13px] text-[color:var(--jv-t0)] font-semibold">{Math.round(filtrados.length * Math.min(1, t * 1.5))}</b></div>
            <div className={`jv-k border border-[color:var(--jv-bd)] px-3 py-1 text-[10px] tracking-wider text-[color:var(--jv-t2)] ${totalAlertas ? "jv-pisca" : ""}`}>EM ALERTA <b className="text-[13px] font-semibold" style={{ color: totalAlertas ? JV.ru : JV.bom }}>{totalAlertas}</b></div>
            <div className="jv-k border border-[color:var(--jv-bd)] px-3 py-1 text-[10px] tracking-wider text-[color:var(--jv-t2)]">RITMO MÉDIO <b className="text-[13px] text-[color:var(--jv-t0)] font-semibold">{ritmoMedio === null ? "—" : `${ritmoMedio}%`}</b></div>
            {!publico && <button onClick={() => { const n = tema === "escuro" ? "claro" : "escuro"; setTema(n); try { localStorage.setItem(`${chave}:tema`, n); } catch { /* ignora */ } }}
              className="jv-k border border-[color:var(--jv-bd)] px-3 py-1 text-[10px] tracking-wider text-[color:var(--jv-t2)] hover:bg-[color:var(--jv-hv)]" title="Alternar visual claro / escuro">
              {tema === "escuro" ? "☀ VISUAL CLARO" : "☾ VISUAL ESCURO"}
            </button>}
            {publico
              ? <div className="jv-k border border-[color:var(--jv-bd)] px-3 py-1 text-[10px] tracking-wider" style={{ color: desatualizado ? "#ffb547" : "var(--jv-t2)" }}>{desatualizado ? "SEM CONEXÃO · DADOS DE" : "ATUALIZADO"} {new Date(publico.atualizado).toLocaleTimeString("pt-BR", { hour: "2-digit", minute: "2-digit" })}</div>
              : <>
                {usuario?.perfil === "master" && <BotaoLinkPublico montarVista={() => ({ pis: filtrados.map((c) => c.p.id), ordem, tamanhos, indicadores, porTela, tema, graficos: verGraficos })} />}
                <button onClick={onFechar} className="jv-k border border-[color:var(--jv-ac)] px-3 py-1 text-[10px] tracking-wider text-[color:var(--jv-t0)] hover:bg-[color:var(--jv-hv)]">DESATIVAR ✕</button>
              </>}
          </div>
        </div>
        {/* filtro + paginação */}
        <div className="flex flex-wrap items-center gap-2 mb-3 text-[10px] tracking-wider text-[color:var(--jv-t4)]">
          {!publico && <><div className="relative">
            <button onClick={() => { setFiltroAberto((v) => !v); setIndAberto(false); }} className="border border-[color:var(--jv-bd)] px-2.5 py-1 hover:border-[color:var(--jv-ac)] text-[color:var(--jv-t2)]">
              FILTRO: {sel === null ? `ABERTOS (${cartoes.length})` : `${cartoes.length} PI(s) SELECIONADO(S)`} ▾
            </button>
            {filtroAberto && (
              <div className="absolute left-0 top-full mt-1 z-10 w-[min(360px,90vw)] border border-[color:var(--jv-ac)] bg-[color:var(--jv-pop)] p-2 shadow-[0_0_24px_rgba(41,211,255,.25)]">
                <input value={buscaF} onChange={(e) => setBuscaF(e.target.value)} autoFocus placeholder="BUSCAR Nº, CLIENTE OU PROJETO" className="w-full bg-transparent border border-[color:var(--jv-bd)] px-2 py-1.5 text-[11px] text-[color:var(--jv-t0)] placeholder:text-[color:var(--jv-t6)] outline-none focus:border-[color:var(--jv-ac)]" />
                <div className="flex gap-1.5 my-2">
                  <button onClick={() => { salvarSel(null); setPagina(0); }} className="border border-[color:var(--jv-bd)] px-2 py-0.5 hover:border-[color:var(--jv-ac)]">ABERTOS</button>
                  <button onClick={() => { salvarSel(principais.map((p) => p.id)); setPagina(0); }} className="border border-[color:var(--jv-bd)] px-2 py-0.5 hover:border-[color:var(--jv-ac)]">TODOS</button>
                  <button onClick={() => { salvarSel([]); setPagina(0); }} className="border border-[color:var(--jv-bd)] px-2 py-0.5 hover:border-[color:var(--jv-ac)]">NENHUM</button>
                </div>
                <div className="max-h-[50vh] overflow-y-auto rolagem-fina">
                  {listaFiltro.map((p) => (
                    <label key={p.id} className="flex items-center gap-2 px-1 py-1 text-[11px] cursor-pointer hover:bg-[color:var(--jv-hv)]">
                      <input type="checkbox" checked={marcado(p.id)} onChange={() => alternar(p.id)} className="accent-[color:var(--jv-ac)]" />
                      <span className="text-[color:var(--jv-ac)]">{p.codigo}</span>
                      <span className="truncate text-[color:var(--jv-t3)]">{p.cliente}</span>
                      <span className="ml-auto text-[9px] text-[color:var(--jv-t5)]">{rotuloStatusPi(p).toUpperCase()}</span>
                    </label>
                  ))}
                </div>
                <button onClick={() => setFiltroAberto(false)} className="w-full mt-2 border border-[color:var(--jv-ac)] py-1 text-[color:var(--jv-t0)] hover:bg-[color:var(--jv-hv)]">APLICAR</button>
              </div>
            )}
          </div>
          <div className="relative">
            <button onClick={() => { setIndAberto((v) => !v); setFiltroAberto(false); }} aria-expanded={indAberto} title="Escolher o que aparece nos quadros dos PIs"
              className="border border-[color:var(--jv-bd)] px-2.5 py-1 hover:border-[color:var(--jv-ac)] text-[color:var(--jv-t2)]">INDICADORES: {indicadores.length === TODOS_IND.length ? "TODOS" : `${indicadores.length} DE ${TODOS_IND.length}`} ▾</button>
            {indAberto && (
              <div className="absolute left-0 top-full mt-1 z-10 w-[230px] border border-[color:var(--jv-ac)] bg-[color:var(--jv-pop)] p-2 shadow-[0_0_24px_rgba(41,211,255,.25)]">
                <div className="mb-1 text-[color:var(--jv-t5)]">VALE PARA TODOS OS PIs</div>
                {LISTA_IND.map(([k, l]) => (
                  <label key={k} className="flex items-center gap-2 px-1 py-1 text-[11px] cursor-pointer text-[color:var(--jv-t0)] hover:bg-[color:var(--jv-hv)]">
                    <input type="checkbox" checked={mostra(k)} onChange={() => salvarInd(TODOS_IND.filter((x) => (x === k ? !mostra(k) : mostra(x))))} className="accent-[color:var(--jv-ac)]" />{l}
                  </label>
                ))}
                <div className="flex gap-1.5 mt-2">
                  <button onClick={() => salvarInd(TODOS_IND)} className="flex-1 border border-[color:var(--jv-bd)] py-1 hover:border-[color:var(--jv-ac)]">TODOS</button>
                  <button onClick={() => setIndAberto(false)} className="flex-1 border border-[color:var(--jv-ac)] py-1 text-[color:var(--jv-t0)] hover:bg-[color:var(--jv-hv)]">FECHAR</button>
                </div>
              </div>
            )}
          </div></>}
          {FILTROS_RAPIDOS.map(([k, l, fn]) => (
            <button key={k} onClick={() => alternarRapido(k)} aria-pressed={rapidos.includes(k)}
              className={`border px-2 py-1 ${rapidos.includes(k) ? "border-[color:var(--jv-ac)] bg-[color:var(--jv-hv)] text-[color:var(--jv-t0)]" : "border-[color:var(--jv-bd)] text-[color:var(--jv-t2)] hover:border-[color:var(--jv-ac)]"}`}>
              {l} ({ordenados.filter(fn).length})
            </button>
          ))}
          {!publico && <><button onClick={restaurarLayout} className="border border-[color:var(--jv-bd)] px-2 py-1 hover:border-[color:var(--jv-ac)]" title="Voltar ao padrão: 4 PIs por linha, tamanho igual e ordem automática (alertas primeiro)">↺ RESTAURAR LAYOUT</button>
          <button onClick={() => { const v = !verGraficos; setVerGraficos(v); try { localStorage.setItem(`${chave}:graficos`, v ? "1" : "0"); } catch { /* ignora */ } }} className="border border-[color:var(--jv-bd)] px-2 py-1 hover:border-[color:var(--jv-ac)]">{verGraficos ? "▴ OCULTAR GRÁFICOS" : "▾ GRÁFICOS"}</button></>}
          <span className="hidden 2xl:inline"><span style={{color:"#ff4d5e"}}>●</span> EM ALERTA</span><span className="hidden 2xl:inline text-[#ffb547]">▲ NÃO LIDO / EM APROVAÇÃO</span>
          <div className="flex items-center gap-1 ml-auto">
            <span>PÁG</span>
            <button onClick={() => setPagina(Math.max(0, pag - 1))} disabled={pag === 0} className="border border-[color:var(--jv-bd)] px-2 py-0.5 disabled:opacity-30">‹</button>
            {Array.from({ length: paginas }, (_, i) => (
              <button key={i} onClick={() => setPagina(i)} className={`border px-2 py-0.5 ${i === pag ? "border-[color:var(--jv-ac)] bg-[color:var(--jv-hv)] text-[color:var(--jv-t0)]" : "border-[color:var(--jv-bd)]"}`}>{i + 1}</button>
            ))}
            <button onClick={() => setPagina(Math.min(paginas - 1, pag + 1))} disabled={pag >= paginas - 1} className="border border-[color:var(--jv-bd)] px-2 py-0.5 disabled:opacity-30">›</button>
            {!publico && <label className="ml-2 flex items-center gap-1">POR TELA
              <select value={porTela} onChange={(e) => { const n = Number(e.target.value); setPorTela(n); setPagina(0); try { localStorage.setItem(`${chave}:porTela`, String(n)); } catch { /* ignora */ } }}
                className="bg-[color:var(--jv-pop)] border border-[color:var(--jv-bd)] px-1 py-0.5 text-[color:var(--jv-t0)] outline-none focus:border-[color:var(--jv-ac)]" aria-label="PIs por tela">
                {OPCOES_POR_TELA.map((n) => <option key={n} value={n}>{n}</option>)}
              </select>
            </label>}
          </div>
        </div>

        {verGraficos && cartoes.length > 0 && (
          <div className="grid grid-cols-1 md:grid-cols-2 gap-2 mb-3">
            <div className="jv-c px-2 pt-1"><div className="text-[9px] tracking-widest text-[color:var(--jv-t4)]">RADAR DE SAÚDE {foco ? `· ${foco.p.codigo}` : "· PASSE O MOUSE NUM PI"}</div><RadarSaude cartoes={filtrados} foco={foco} t={t} publico={!!publico} /></div>
            <div className="jv-c px-2 pt-1"><div className="text-[9px] tracking-widest text-[color:var(--jv-t4)]">TENDÊNCIA DO AVANÇO (30 DIAS)</div><TendenciaAvanco fotos={fotos} cartoes={filtrados} foco={foco} /></div>
          </div>
        )}
        {cartoes.length > 0 && filtrados.length === 0 && <div className="jv-c p-6 text-center text-[11px] tracking-widest text-[color:var(--jv-t4)]">NENHUM PI NOS FILTROS SELECIONADOS</div>}
        {cartoes.length === 0 && <div className="jv-c p-8 text-center text-[12px] tracking-widest text-[color:var(--jv-t4)]">{publico ? "NENHUM PI PARA MOSTRAR" : "NENHUM PI NO FILTRO · ABRA O FILTRO E SELECIONE AS OBRAS"}</div>}
        <div ref={gradeRef} className="jv-grade">
          {daPagina.map((c) => {
            const Quadro = publico ? "div" : Link;
            const abrir = () => setDetalheId(c.p.id);
            const triangulo = c.rdoAprov + c.ocAprov + c.naoLidos > 0;
            const dicaTri = [c.rdoAprov && `${c.rdoAprov} RDO em aprovação`, c.ocAprov && `${c.ocAprov} ocorrência(s) em aprovação`, c.naoLidos && `${c.naoLidos} RDO/ocorrência não lido(s) (30 dias)`].filter(Boolean).join(" · ");
            const concluido = c.avanco >= 100 || statusDoPi(c.p) === "concluido";
            const tam = tamanhos[c.p.id] || {};
            return (
              <Quadro key={c.p.id} {...(publico ? { role: "button", tabIndex: 0, onKeyDown: (e) => { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); abrir(); } } } : { href: `/pi?id=${c.p.id}` })} draggable={!publico} style={{ "--w": tam.w || 3, "--h": tam.h ? `${tam.h}px` : "0px" }}
                onClick={(e) => { if (redimRef.current.ativo || Date.now() - redimRef.current.fim < 300) { e.preventDefault(); return; } if (publico) abrir(); else onFechar(); }}
                onDragStart={(e) => { if (redimRef.current.ativo) { e.preventDefault(); return; } setArrastando(c.p.id); e.dataTransfer.effectAllowed = "move"; try { e.dataTransfer.setData("text/plain", c.p.id); } catch { /* ignora */ } }}
                onDragEnd={() => setArrastando(null)} onDragOver={(e) => { if (arrastando) e.preventDefault(); }} onDrop={(e) => { e.preventDefault(); soltar(c.p.id); }}
                onMouseEnter={() => setFoco(c)} onMouseLeave={() => setFoco(null)} title={publico ? "Clique para abrir o cronograma" : "Arraste para reorganizar · puxe as bordas para redimensionar · clique para abrir"}
                className={`jv-c jv-q ${concluido ? "jv-ok" : ""} hover:bg-[color:var(--jv-cardh)] transition-colors ${publico ? "cursor-pointer" : "cursor-grab active:cursor-grabbing"} ${arrastando === c.p.id ? "jv-arr" : ""} ${arrastando && arrastando !== c.p.id ? "jv-alvo" : ""}`}>
                {concluido && <span className="jv-aro" role="img" aria-label="PI concluído ou com avanço de 100%" />}
                <div className="flex-1 min-w-0 flex flex-col justify-between gap-1" style={{ padding: concluido ? "calc(clamp(4px, 1.4cqw, 9px) + 5px)" : "6px 8px" }}>
                <div className="font-bold leading-tight">
                <div className="flex items-start gap-1.5 min-w-0 jv-f1">
                  <span className="w-[.45em] h-[.45em] mt-[.4em] rounded-full shrink-0" style={{ background: c.qtdPerigo ? JV.ru : JV.bom, boxShadow: `0 0 6px ${c.qtdPerigo ? JV.ru : JV.bom}` }} />
                  <span className="text-[color:var(--jv-ac)] shrink-0">{c.p.codigo}</span>
                  <span className="ml-auto min-w-0 text-right break-words text-[color:var(--jv-t0)]">{c.p.cliente || "—"}</span>
                  {triangulo && (
                    <span className="shrink-0 jv-pisca rounded px-0.5" title={dicaTri} role="img" aria-label={dicaTri}>
                      <svg viewBox="0 0 24 24" className="w-[1.15em] h-[1.15em]" aria-hidden="true"><path d="M12 3 L22 20 H2 Z" fill="#ffb547" stroke="#ffb547" strokeWidth="1.5" strokeLinejoin="round" style={{ filter: "drop-shadow(0 0 4px #ffb547)" }} /><rect x="11" y="9" width="2" height="6" fill="#020b14" /><rect x="11" y="16.5" width="2" height="2" fill="#020b14" /></svg>
                    </span>
                  )}
                </div>
                <div className="jv-f2 mt-0.5 break-words text-[color:var(--jv-t0)]">{[c.p.projeto, c.obras && `${c.obras} OBRAS`].filter(Boolean).join(" · ") || "—"}</div>
                </div>
                {indicadores.length > 0 && <div className="grid gap-0.5 justify-around" style={{ gridTemplateColumns: `repeat(${indicadores.length}, minmax(0, ${larguraMed}cqw))`, "--gn": `${larguraMed * 0.195}cqw`, "--gr": `${Math.min(3.2, larguraMed * 0.14)}cqw` }}>
                  {mostra("avanco") && <MiniMedidor rotulo="AVANÇO" valor={c.avanco} valor2={c.plan} cor={JV.ok} t={t} dica={`Avanço físico real (arco externo)${c.plan !== null ? ` × previsto para hoje ${c.plan}% (arco interno âmbar)` : ""}`} />}
                  {mostra("ritmo") && <MiniMedidor rotulo="RITMO" valor={c.ritmo} max={150} t={t} perigo={c.perigo.ritmo}
                    cor={c.ritmo === null ? JV.off : c.ritmo >= 95 ? JV.bom : c.ritmo >= 80 ? JV.at : JV.ru} dica={c.plan === null ? "Cronograma sem datas" : `Previsto hoje ${c.plan}%`} />}
                  {mostra("ontem") && <MiniMedidor rotulo="ONTEM" valor={c.ontem} cor={JV.ok} t={t}
                    dica={c.ontem === null ? "A foto diária do avanço começa no próximo dia (rotina das 7h)" : `Avanço no fim do dia anterior · variação ${(c.avanco ?? 0) - c.ontem >= 0 ? "+" : ""}${(c.avanco ?? 0) - c.ontem} pts`} />}
                  {mostra("material") && <MiniMedidor rotulo={indicadores.length <= 5 ? "MATERIAL" : "MATER."} valor={verValores ? c.material : null} t={t} perigo={verValores && c.perigo.material}
                    cor={c.material !== null && c.avanco !== null && c.material > c.avanco ? JV.ru : JV.bom} dica={verValores ? "Consumo de material (realizado ÷ orçado)" : "Sem permissão para valores"} />}
                  {mostra("horas") && <MiniMedidor rotulo="HORAS" valor={verHoras ? c.horas : null} t={t} perigo={verHoras && c.perigo.horas}
                    cor={c.horas !== null && c.avanco !== null && c.horas > c.avanco ? JV.ru : JV.bom} dica="Consumo de horas (realizado ÷ orçado)" />}
                  {mostra("atrasadas") && <MiniMedidor rotulo={indicadores.length <= 3 ? "ETAPAS ATRAS." : "ATRAS."} valor={c.atrasadas} max={Math.max(5, c.atrasadas)} sufixo="" t={t} perigo={c.perigo.atrasadas} cor={c.atrasadas ? JV.ru : JV.bom} dica="Etapas atrasadas" />}
                </div>}
                <div className="grid grid-cols-4 gap-0.5 jv-f5 tracking-wide text-[color:var(--jv-t5)] leading-tight">
                  <div className="px-0.5">PRAZO<span className="block jv-f4 text-[color:var(--jv-t0)]">{dataBR(c.prazo)}</span></div>
                  <div className={`px-0.5 ${c.perigo.fim ? "jv-pisca" : ""}`}>FIM PREV<span className="block jv-f4" style={{ color: c.perigo.fim ? "#ff6b78" : "var(--jv-t0)" }}>{dataBR(c.finalizacao)}</span></div>
                  <div className={`px-0.5 ${c.perigo.med ? "jv-pisca" : ""}`} title={verValores && c.medValor ? `R$ ${c.medValor.toLocaleString("pt-BR")}` : undefined}>MED {PRAZOS.medicoes}D<span className="block jv-f4 text-[color:var(--jv-t0)]">{c.med20}</span></div>
                  <div className={`px-0.5 ${c.perigo.pend ? "jv-pisca" : ""}`}>PEND<span className="block jv-f4" style={{ color: c.pend ? "#ff6b78" : "var(--jv-t0)" }}>{c.pend}</span></div>
                </div>
                </div>
                {!publico && ALCAS_JV.map(([dx, dy, estilo]) => (
                  <span key={`${dx}${dy}`} aria-hidden="true" className="jv-h" style={estilo} onPointerDown={(e) => iniciarRedim(e, c.p.id, dx, dy)}>
                    {dx === 1 && dy === 1 && <span className="jv-canto absolute right-[3px] bottom-[3px] w-2 h-2 border-r-2 border-b-2 border-[color:var(--jv-bd)]" />}
                  </span>
                ))}
              </Quadro>
            );
          })}
        </div>
        <div className="mt-3 text-[9px] tracking-wider text-[color:var(--jv-t6)] mb-8">CLIQUE NUM PI PARA ABRIR{publico ? " O CRONOGRAMA E OS ATRASOS" : " · ARRASTE PARA REORGANIZAR · PUXE AS BORDAS PARA REDIMENSIONAR"} · CONTORNO VERDE = CONCLUÍDO{publico ? "" : " · ESC PARA SAIR"} · PISCANDO = FORA DO NORMAL (RITMO &lt; 80%, {publico ? "" : "CONSUMO ACIMA DO AVANÇO, "}ETAPA ATRASADA, FIM APÓS O PRAZO, MEDIÇÃO VENCIDA, PENDÊNCIA)</div>
      </div>
      {publico && detalhe && <DetalhePublico key={detalheId} cartao={detalhe} pis={pis} etapas={etapas} deps={publico.deps} tema={tema} onFechar={() => setDetalheId(null)} />}
      {ticker.length > 0 && !detalhe && (
        <div className="fixed bottom-0 inset-x-0 z-[71] overflow-hidden border-t border-[color:var(--jv-bd)] bg-[color:var(--jv-pop)] text-[10px] tracking-widest py-1" aria-label="Alertas">
          <span className="jv-tk" style={{ animationDuration: `${Math.max(25, ticker.length * 5)}s` }}>{ticker.map((x, i) => <span key={i} className="mr-10"><span style={{ color: "#ff4d5e" }}>▲</span> <span className="text-[color:var(--jv-t2)]">{x}</span></span>)}</span>
        </div>
      )}
    </div>
  );
}

// PIs ativos sem cronograma ou sem nenhuma etapa iniciada (avanço > 0%, em andamento ou concluída)
function PisNaoIniciados({ pis, etapas }) {
  const [filtro, setFiltro] = useState(""); // "" | sem | nada
  const iniciada = (e) => e.status === "concluida" || e.status === "em_andamento" || (Number(e.percentual) || 0) > 0;
  const lista = pis.map((pi) => {
    const doPi = etapas.filter((e) => e.pi_id === pi.id);
    if (doPi.some(iniciada)) return null;
    const inicio = doPi.map((e) => e.data_prevista_inicio).filter(Boolean).sort()[0] || null;
    const d = diasAte(inicio);
    return { pi, qtd: doPi.length, inicio, sem: doPi.length === 0, atrasado: d !== null && d < 0 };
  }).filter(Boolean)
    // sem cronograma primeiro, depois atrasados para iniciar, depois pela data de início
    .sort((a, b) => (b.sem - a.sem) || (b.atrasado - a.atrasado) || (a.inicio || "9999").localeCompare(b.inicio || "9999"));
  const visiveis = lista.filter((l) => !filtro || (filtro === "sem" ? l.sem : !l.sem));
  return (
    <section className="cartao p-4 md:p-5 h-full flex flex-col min-h-0">
      <div className="flex flex-wrap items-center justify-between gap-2 mb-3">
        <h2 className="titulo-quadro">PIs não iniciados <span className={`selo ml-1 ${lista.length ? "bg-amber/10 text-amber" : "bg-green/10 text-green"}`}>{lista.length}</span></h2>
        <div className="flex flex-wrap gap-1.5">
          {[["", "Todos"], ["sem", "Sem cronograma"], ["nada", "Nada iniciado"]].map(([v, l]) => (
            <button key={v} onClick={() => setFiltro(v)} className={`chip ${filtro === v ? "chip-ativo" : ""}`}>{l}</button>
          ))}
        </div>
      </div>
      {visiveis.length === 0 ? (
        <EstadoVazio icone="obra" titulo="Tudo em andamento" texto="Todos os PIs ativos têm cronograma com alguma etapa iniciada." />
      ) : (
        <div className="overflow-auto rolagem-fina flex-1 min-h-0">
          <table className="w-full text-sm min-w-[620px]">
            <thead className="sticky top-0 bg-white z-10">
              <tr className="text-left border-b border-line">
                <th className="py-2 pr-3 titulo-secao">PI</th>
                <th className="py-2 pr-3 titulo-secao">Cliente / projeto</th>
                <th className="py-2 pr-3 titulo-secao">Situação</th>
                <th className="py-2 pr-3 titulo-secao">1º início previsto</th>
                <th className="py-2 pr-3 titulo-secao text-right">Etapas</th>
                <th className="py-2 titulo-secao" />
              </tr>
            </thead>
            <tbody>
              {visiveis.map(({ pi, qtd, inicio, sem, atrasado }) => (
                <tr key={pi.id} className="border-b border-line/60 hover:bg-panel/60">
                  <td className="py-2 pr-3 font-mono font-semibold text-cyan whitespace-nowrap">{pi.codigo}</td>
                  <td className="py-2 pr-3 max-w-[280px]"><div className="truncate">{pi.cliente || "—"}{pi.projeto ? <span className="text-muted"> · {pi.projeto}</span> : ""}</div></td>
                  <td className="py-2 pr-3 whitespace-nowrap">
                    <span className={`selo ${sem ? "bg-red/10 text-red" : atrasado ? "bg-amber/10 text-amber" : "bg-panel text-muted"}`}>{sem ? "Sem cronograma" : atrasado ? "Atrasado p/ iniciar" : "Nada iniciado"}</span>
                  </td>
                  <td className={`py-2 pr-3 whitespace-nowrap tabular-nums ${atrasado ? "text-red" : ""}`}>{inicio ? formatarData(inicio) : "—"}</td>
                  <td className="py-2 pr-3 text-right tabular-nums">{qtd}</td>
                  <td className="py-2 text-right whitespace-nowrap">
                    <Link href={sem ? `/cronograma?pi=${pi.id}` : `/pi?id=${pi.id}`} className="text-cyan text-sm font-semibold hover:underline">{sem ? "Configurar →" : "Abrir PI →"}</Link>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </section>
  );
}

function Indicador({ titulo, valor, detalhe, icone, cor, href, destaque }) {
  return (
    <div className={`cartao p-4 h-full flex flex-col overflow-hidden ${destaque ? "ring-2 ring-amber/30" : ""}`}>
      <div className="flex items-start justify-between gap-2">
        <div className="text-xs md:text-sm font-medium text-muted leading-tight">{titulo}</div>
        <div className={`w-9 h-9 rounded-xl flex items-center justify-center shrink-0 ${cor}`}><Icone nome={icone} className="w-[18px] h-[18px]" /></div>
      </div>
      <div className="font-head font-bold text-3xl mt-1">{valor}</div>
      <div className="flex items-end justify-between gap-2 mt-auto">
        {detalhe && <div className="text-xs text-muteddim truncate">{detalhe}</div>}
        {href && <Link href={href} draggable={false} className="text-xs font-semibold text-cyan hover:underline shrink-0">Ver →</Link>}
      </div>
    </div>
  );
}
