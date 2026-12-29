"use client";

import { useState, useMemo, useRef, useEffect, useLayoutEffect, useCallback } from "react";
import { useTabela, registrarLog, chamarApi, gravarTolerante } from "../../lib/dados";
import { avisarAlocacao } from "../../lib/notificacoes";
import { useAuth, podeEditar, pode } from "../../lib/AuthContext";
import { supabase } from "../../lib/supabase";
import { hojeISO as todayISO, addDias, isoLocal } from "../../lib/datas";
import { avancoPonderado, LISTA_STATUS_ETAPA as STATUS, AREAS, STATUS_PI, COR_STATUS_PI, rotuloStatusPi, corStatusPi, STATUS_ETAPA, FERIADOS_EXTRAS, datasAlertaEtapa, consolidarMacros, dataPlausivel, textoHorario } from "../../lib/constantes";
import { useToast, traduzirErro } from "../../lib/Toast";
import PainelShell from "../../components/PainelShell";
import { AbasCronograma, SeletorPi } from "../../components/ui";
import { PainelSuspenso, CampoHora } from "../../components/ui";
import { Modal, Campo, EstadoVazio, Spinner, Aviso, Select } from "../../components/ui";
import Icone from "../../components/Icone";
import { JanelaPi, ModalAplicarModelo, GerenciarModelos } from "../../components/Editores";

// fecha um menu suspenso ao clicar fora dele ou apertar Esc
function useFecharAoClicarFora(aberto, fechar) {
  const ref = useRef(null);
  useEffect(() => {
    if (!aberto) return;
    const aoClicar = (e) => { if (ref.current && !ref.current.contains(e.target)) fechar(); };
    const aoTeclar = (e) => { if (e.key === "Escape") fechar(); };
    document.addEventListener("mousedown", aoClicar);
    document.addEventListener("touchstart", aoClicar);
    document.addEventListener("keydown", aoTeclar);
    return () => {
      document.removeEventListener("mousedown", aoClicar);
      document.removeEventListener("touchstart", aoClicar);
      document.removeEventListener("keydown", aoTeclar);
    };
  }, [aberto, fechar]);
  return ref;
}

// ---------- dias corridos / dias úteis / feriados ----------
function calcularPascoa(ano) {
  const a = ano % 19, b = Math.floor(ano / 100), c = ano % 100;
  const d = Math.floor(b / 4), e = b % 4, f = Math.floor((b + 8) / 25);
  const g = Math.floor((b - f + 1) / 3), h = (19 * a + b - d - g + 15) % 30;
  const i = Math.floor(c / 4), k = c % 4, l = (32 + 2 * e + 2 * i - h - k) % 7;
  const m = Math.floor((a + 11 * h + 22 * l) / 451);
  const mes = Math.floor((h + l - 7 * m + 114) / 31);
  const dia = ((h + l - 7 * m + 114) % 31) + 1;
  return new Date(ano, mes - 1, dia);
}
function addDiasDate(date, d) { const nd = new Date(date); nd.setDate(nd.getDate() + d); return nd; }
// data local (toISOString convertia para UTC e podia trocar o dia dos feriados)
function isoDeDate(d) { return isoLocal(d); }
function feriadosDoAno(ano) {
  const pascoa = calcularPascoa(ano);
  const nacionais = [
    [`${ano}-01-01`, "Confraternização Universal"], [`${ano}-04-21`, "Tiradentes"],
    [`${ano}-05-01`, "Dia do Trabalho"], [`${ano}-09-07`, "Independência do Brasil"],
    [`${ano}-10-12`, "Nossa Senhora Aparecida"], [`${ano}-11-02`, "Finados"],
    [`${ano}-11-15`, "Proclamação da República"], [`${ano}-11-20`, "Consciência Negra"],
    [`${ano}-12-25`, "Natal"],
    [isoDeDate(addDiasDate(pascoa, -47)), "Carnaval (segunda)"], [isoDeDate(addDiasDate(pascoa, -46)), "Carnaval (terça)"],
    [isoDeDate(addDiasDate(pascoa, -2)), "Sexta-feira Santa"], [isoDeDate(addDiasDate(pascoa, 60)), "Corpus Christi"],
  ];
  const sp = [[`${ano}-07-09`, "Revolução Constitucionalista (SP)"]];
  // feriados adicionais cadastrados em Configurações ("MM-DD" = todo ano; "AAAA-MM-DD" = só naquele ano)
  FERIADOS_EXTRAS.forEach((f) => {
    const d = String(f.data || "");
    if (/^\d{2}-\d{2}$/.test(d)) nacionais.push([`${ano}-${d}`, f.nome]);
    else if (d.startsWith(`${ano}-`)) nacionais.push([d, f.nome]);
  });
  return { nacionais, sp };
}
function calcularDiasEFeriados(dataInicioStr, dataFimStr) {
  if (!dataInicioStr || !dataFimStr) return null;
  const di = new Date(dataInicioStr + "T00:00:00");
  const df = new Date(dataFimStr + "T00:00:00");
  if (isNaN(di) || isNaN(df) || df < di) return null;
  // proteção: ano fora de 2000–2100 ou período > 20 anos não é calculado (antes travava a página)
  if (!dataPlausivel(dataInicioStr) || !dataPlausivel(dataFimStr) || df - di > 20 * 366 * 86400000) return null;
  const anos = new Set();
  for (let a = di.getFullYear(); a <= df.getFullYear(); a++) anos.add(a);
  const nacMap = new Map(), spMap = new Map();
  anos.forEach((a) => {
    const { nacionais, sp } = feriadosDoAno(a);
    nacionais.forEach(([data, nome]) => nacMap.set(data, nome));
    sp.forEach(([data, nome]) => spMap.set(data, nome));
  });
  let totalDias = 0, diasUteis = 0, feriadosNac = 0, feriadosSp = 0, fimDeSemana = 0;
  const feriados = []; // [data, nome, cai em fim de semana]
  const cur = new Date(di);
  while (cur <= df) {
    totalDias++;
    const iso = isoDeDate(cur);
    const diaSemana = cur.getDay();
    const ehNac = nacMap.has(iso), ehSp = spMap.has(iso);
    if (ehNac) feriadosNac++;
    if (ehSp) feriadosSp++;
    const fds = diaSemana === 0 || diaSemana === 6;
    if (fds) fimDeSemana++;
    if (ehNac || ehSp) feriados.push([iso, nacMap.get(iso) || spMap.get(iso), fds]);
    if (!fds && !ehNac && !ehSp) diasUteis++;
    cur.setDate(cur.getDate() + 1);
  }
  return { totalDias, diasUteis, feriadosNac, feriadosSp, fimDeSemana, feriados };
}
// macro calculada: soma dos dias corridos e úteis das sub-etapas
function SomaDiasSubs({ subs }) {
  const soma = subs.reduce((s, e) => { const i = calcularDiasEFeriados(e.data_prevista_inicio, e.data_prevista_fim); return i ? { total: s.total + i.totalDias, uteis: s.uteis + i.diasUteis } : s; }, { total: 0, uteis: 0 });
  return <div className="text-[11px] text-muteddim font-mono whitespace-nowrap" title="Soma dos dias das sub-etapas">Σ {soma.total}d · {soma.uteis}d úteis</div>;
}
function ResumoDiasPeriodo({ dataInicio, dataFim }) {
  const info = calcularDiasEFeriados(dataInicio, dataFim);
  if (!info) return null;
  return (
    <div className="text-[11px] text-muteddim font-mono whitespace-nowrap">
      {info.totalDias}d · {info.diasUteis}d úteis
      {info.feriadosNac > 0 && <> · {info.feriadosNac} fer. nac.</>}
      {info.feriadosSp > 0 && <> · {info.feriadosSp} fer. SP</>}
    </div>
  );
}

// ---------- datas digitadas e calendário de período ----------
const dataBR = (iso) => (iso ? String(iso).slice(0, 10).split("-").reverse().join("/") : "");
// "05/03/2026", "5/3/26", "05032026", "050326" ou "2026-03-05" → "2026-03-05"; "" = vazio; null = inválida
function lerDataDigitada(texto) {
  const s = String(texto || "").trim();
  if (!s) return "";
  let m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(s), d;
  if (m) d = [m[3], m[2], m[1]];
  else {
    m = /^(\d{1,2})[/.-](\d{1,2})[/.-](\d{4}|\d{2})$/.exec(s) || /^(\d{2})(\d{2})(\d{4}|\d{2})$/.exec(s);
    if (!m) return null;
    d = [m[1], m[2], m[3].length === 2 ? `20${m[3]}` : m[3]];
  }
  const iso = `${d[2]}-${d[1].padStart(2, "0")}-${d[0].padStart(2, "0")}`;
  // a volta pelo calendário recusa dias que não existem (31/02)
  return dataPlausivel(iso) && isoLocal(new Date(Number(d[2]), Number(d[1]) - 1, Number(d[0]))) === iso ? iso : null;
}
// Campo de data digitável: durante a digitação nada é conferido nem salvo; só ao sair do campo ou com Enter
function CampoData({ valor, onSalvar, disabled, rotulo, title, className = "", ruim = false }) {
  const [texto, setTexto] = useState(dataBR(valor));
  const [erro, setErro] = useState(false);
  const foco = useRef(false), sujo = useRef(false);
  const atual = useRef({}); atual.current = { texto, valor: valor || "", onSalvar };
  useEffect(() => { if (!foco.current) { setTexto(dataBR(valor)); setErro(false); sujo.current = false; } }, [valor]);
  // saiu da tela com uma data válida ainda não salva: salva
  useEffect(() => () => {
    if (!sujo.current) return;
    const { texto: tx, valor: v, onSalvar: salvar } = atual.current, iso = lerDataDigitada(tx);
    if (iso !== null && iso !== v) salvar(iso);
  }, []);
  const digitar = (novo) => {
    let v = novo.replace(/[^\d/.-]/g, "").replace(/\/{2,}/g, "/").slice(0, 10);
    if (novo.length > texto.length && /^(\d{2}|\d{1,2}\/\d{2})$/.test(v)) v += "/";
    sujo.current = true; setErro(false); setTexto(v);
  };
  const conferir = async () => {
    foco.current = false;
    if (!sujo.current) { setTexto(dataBR(valor)); return; }
    const iso = lerDataDigitada(texto);
    if (iso === null) { setErro(true); return; }
    sujo.current = false; setErro(false); setTexto(dataBR(iso));
    if (iso === (valor || "")) return;
    if ((await onSalvar(iso)) === false && !foco.current) setTexto(dataBR(atual.current.valor));
  };
  return (
    <input type="text" inputMode="numeric" autoComplete="off" placeholder="dd/mm/aaaa" value={texto} disabled={disabled} aria-label={rotulo} aria-invalid={erro}
      title={erro ? "Data inválida — não foi salva (dia/mês/ano, de 2000 a 2100)" : title}
      onFocus={(e) => { foco.current = true; e.target.select(); }} onChange={(e) => digitar(e.target.value)} onBlur={conferir}
      onKeyDown={(e) => { if (e.key === "Enter") e.currentTarget.blur(); }}
      className={`input ${className} ${erro ? "!border-red !text-red" : ruim ? "!border-red" : ""}`} />
  );
}
const MESES_CAL = ["Janeiro", "Fevereiro", "Março", "Abril", "Maio", "Junho", "Julho", "Agosto", "Setembro", "Outubro", "Novembro", "Dezembro"];
// Botão que abre o calendário: 1º clique = início, 2º clique = término, OK preenche os dois campos
function BotaoPeriodo({ inicio, fim, onEscolher, className = "" }) {
  const ref = useRef(null);
  const [aberto, setAberto] = useState(false);
  const fechar = useCallback(() => setAberto(false), []);
  const [doisMeses, setDoisMeses] = useState(true);
  return (
    <span ref={ref} className="inline-flex shrink-0">
      <button type="button" onClick={() => { setDoisMeses(window.innerWidth >= 640); setAberto((v) => !v); }} aria-expanded={aberto} aria-label="Escolher período no calendário" title="Escolher início e término no calendário"
        className={`btn btn-sm !px-2 border border-line bg-white text-cyan hover:border-cyan ${className}`}><Icone nome="calendario" className="w-4 h-4" /></button>
      <PainelSuspenso ancoraRef={ref} aberto={aberto} onFechar={fechar} largura={doisMeses ? 560 : 300} alturaMax={520} alturaMin={450}>
        <CalendarioPeriodo inicio={inicio} fim={fim} doisMeses={doisMeses} onFechar={fechar} onOk={(i, f) => { fechar(); onEscolher(i, f); }} />
      </PainelSuspenso>
    </span>
  );
}
function CalendarioPeriodo({ inicio, fim, doisMeses, onOk, onFechar }) {
  const ok0 = (v) => (dataPlausivel(v) ? String(v).slice(0, 10) : "");
  const [ini, setIni] = useState(ok0(inicio));
  const [ate, setAte] = useState(ok0(inicio) && ok0(fim) >= ok0(inicio) ? ok0(fim) : "");
  const [fase, setFase] = useState(0); // 0 = aberto agora, 1 = início clicado, 2 = período escolhido
  const [sobre, setSobre] = useState("");
  const [qtd, setQtd] = useState(() => String(calcularDiasEFeriados(ini, ate)?.totalDias ?? "")); // dias corridos, contando o do início
  const qtdRef = useRef(null);
  const digitarQtd = (texto) => {
    const v = texto.replace(/\D/g, "").slice(0, 4), n = Number(v);
    const f = n >= 1 ? addDias(ini, n - 1) : "";
    setQtd(v); setAte(dataPlausivel(f) ? f : ""); setFase(1); setSobre(""); // ainda dá para ajustar o término clicando
  };
  const [mes, setMes] = useState(() => { const b = ok0(inicio) || ok0(fim) || todayISO(); return new Date(Number(b.slice(0, 4)), Number(b.slice(5, 7)) - 1, 1); });
  // Esc fecha só o calendário, não a janela que estiver atrás dele
  useEffect(() => {
    const esc = (e) => { if (e.key === "Escape") { e.stopPropagation(); onFechar(); } };
    window.addEventListener("keydown", esc, true);
    return () => window.removeEventListener("keydown", esc, true);
  }, [onFechar]);
  // o 1º clique é sempre o início, mesmo que a etapa já tenha datas
  const clicar = (d) => { if (fase !== 1 || d < ini) { setIni(d); setAte(""); setQtd(""); setFase(1); if (doisMeses) setTimeout(() => qtdRef.current?.focus(), 0); } else { setAte(d); setQtd(String(calcularDiasEFeriados(ini, d)?.totalDias ?? "")); setFase(2); } setSobre(""); };
  const fimVisto = ate || (ini && sobre > ini ? sobre : ini); // antes do 2º clique, mostra a prévia até o dia sob o mouse
  const info = ini ? calcularDiasEFeriados(ini, fimVisto) : null;
  const hoje = todayISO();
  const andar = (n) => setMes((m) => { const x = new Date(m.getFullYear(), m.getMonth() + n, 1); return x.getFullYear() < 2000 || x.getFullYear() > 2100 ? m : x; });
  const desenharMes = (base) => {
    const ano = base.getFullYear(), m = base.getMonth(), { nacionais, sp } = feriadosDoAno(ano), fer = new Map([...sp, ...nacionais]);
    const qtd = new Date(ano, m + 1, 0).getDate();
    return (
      <div key={`${ano}-${m}`} className="flex-1 min-w-0">
        <div className="text-center text-sm font-semibold h-8 flex items-center justify-center">{MESES_CAL[m]} {ano}</div>
        <div className="grid grid-cols-7 text-center text-[11px] text-muteddim mb-1">{["D", "S", "T", "Q", "Q", "S", "S"].map((l, i) => <span key={i}>{l}</span>)}</div>
        <div className="grid grid-cols-7 gap-y-0.5">
          {Array.from({ length: base.getDay() }, (_, i) => <span key={`v${i}`} />)}
          {Array.from({ length: qtd }, (_, i) => {
            const iso = isoLocal(new Date(ano, m, i + 1)), w = (base.getDay() + i) % 7;
            const ponta = iso === ini || iso === ate, dentro = ini && iso > ini && iso < fimVisto, previa = !ate && iso === fimVisto && iso !== ini, nomeFer = fer.get(iso);
            return (
              <button key={iso} type="button" onClick={() => clicar(iso)} onMouseEnter={() => fase === 1 && setSobre(iso)} title={nomeFer} aria-pressed={ponta || !!dentro} aria-label={`${dataBR(iso)}${nomeFer ? `, ${nomeFer}` : ""}`}
                className={`h-8 text-sm relative ${iso === ini && fimVisto > ini ? "rounded-l-lg" : iso === fimVisto && iso !== ini ? "rounded-r-lg" : dentro ? "" : "rounded-lg"} ${ponta ? "bg-cyan text-white font-bold" : dentro || previa ? "bg-cyan/20 text-textmain" : "hover:bg-panel"} ${!ponta && nomeFer ? "!text-red font-semibold" : !ponta && !dentro && (w === 0 || w === 6) ? "text-muteddim" : ""} ${iso === hoje && !ponta ? "outline outline-1 -outline-offset-1 outline-cyan" : ""}`}>
                {i + 1}{nomeFer && <span className={`absolute bottom-0.5 left-1/2 -translate-x-1/2 w-1 h-1 rounded-full ${ponta ? "bg-white" : "bg-red"}`} />}
              </button>
            );
          })}
        </div>
      </div>
    );
  };
  return (
    <div className="p-1.5 select-none">
      <div className="relative" onMouseLeave={() => setSobre("")}>
        <button type="button" onClick={() => andar(-1)} className="absolute left-0 top-0 z-10 w-8 h-8 rounded-lg hover:bg-panel flex items-center justify-center" aria-label="Mês anterior"><Icone nome="seta" className="w-4 h-4 rotate-180" /></button>
        <button type="button" onClick={() => andar(1)} className="absolute right-0 top-0 z-10 w-8 h-8 rounded-lg hover:bg-panel flex items-center justify-center" aria-label="Próximo mês"><Icone nome="seta" className="w-4 h-4" /></button>
        <div className="flex gap-5">{desenharMes(mes)}{doisMeses && desenharMes(new Date(mes.getFullYear(), mes.getMonth() + 1, 1))}</div>
      </div>
      <div className="sticky -bottom-1.5 bg-white border-t border-line mt-2 pt-2 pb-1.5">
        <div className="text-sm font-semibold">{!ini || (fase === 0 && !ate) ? "Clique na data de início" : !ate ? `${dataBR(ini)} → clique na data de término ou digite os dias` : `${dataBR(ini)} → ${dataBR(ate)}`}</div>
        {ini && (
          <label className="flex items-center gap-2 mt-1.5 text-sm">Quantidade de dias
            <input ref={qtdRef} type="text" inputMode="numeric" autoComplete="off" value={qtd} onChange={(e) => digitarQtd(e.target.value)} placeholder="Ex: 10"
              onKeyDown={(e) => { if (e.key === "Enter" && ate) { e.preventDefault(); onOk(ini, ate); } }} className="input !w-20 !py-1 !px-2 !text-sm text-right" />
            <span className="text-[11px] text-muted">corridos, contando o início</span>
          </label>
        )}
        <div className="grid grid-cols-4 gap-1.5 mt-1.5 text-center">
          {[["Dias", info?.totalDias], ["Dias úteis", info?.diasUteis], ["Dias de fim de semana", info?.fimDeSemana], ["Feriados", info?.feriados.length]].map(([l, v]) => (
            <div key={l} className="rounded-lg bg-panel px-1 py-1"><div className="font-bold text-sm">{v ?? "—"}</div><div className="text-[10px] text-muted leading-tight">{l}</div></div>
          ))}
        </div>
        {info?.feriados.length > 0 && <div className="text-[11px] text-muted mt-1.5 max-h-12 overflow-auto rolagem-fina">{info.feriados.map(([d, n, fds]) => `${dataBR(d).slice(0, 5)} ${n}${fds ? " (fim de semana)" : ""}`).join(" · ")}</div>}
        <div className="flex justify-end gap-2 mt-2">
          <button type="button" onClick={onFechar} className="btn btn-fantasma btn-sm">Cancelar</button>
          <button type="button" onClick={() => onOk(ini, ate)} disabled={!ini || !ate} className="btn btn-primario btn-sm">OK</button>
        </div>
      </div>
    </div>
  );
}
// Início + término + calendário da etapa. Mostra na hora o que foi escolhido, enquanto o banco grava.
function CampoPeriodo({ inicio, fim, onMudar, disabled, title, ruimFim }) {
  const [prov, setProv] = useState({});
  const [versao, setVersao] = useState(0);
  const relogio = useRef(null);
  useEffect(() => () => clearTimeout(relogio.current), []);
  useEffect(() => { setProv((p) => { const n = { ...p }; if (n.inicio === inicio) delete n.inicio; if (n.fim === fim) delete n.fim; return Object.keys(n).length === Object.keys(p).length ? p : n; }); }, [inicio, fim]);
  const ini = prov.inicio ?? inicio, ate = prov.fim ?? fim;
  const salvar = async (patch) => {
    setProv((p) => ({ ...p, ...patch }));
    clearTimeout(relogio.current);
    const ok = await onMudar(patch);
    if (ok === false) setProv({}); else relogio.current = setTimeout(() => setProv({}), 5000);
    return ok;
  };
  return (
    <div className="flex gap-1 items-center">
      <CampoData key={`i${versao}`} valor={ini} disabled={disabled} rotulo="Início previsto" title={title} onSalvar={(v) => salvar({ inicio: v })} className="!w-[94px] !py-1.5 !px-2 !text-xs" />
      <CampoData key={`f${versao}`} valor={ate} disabled={disabled} rotulo="Término previsto" title={title} onSalvar={(v) => salvar({ fim: v })} ruim={ruimFim || (!!ini && !!ate && ate < ini)} className="!w-[94px] !py-1.5 !px-2 !text-xs" />
      {!disabled && <BotaoPeriodo inicio={ini} fim={ate} onEscolher={(i, f) => { setVersao((v) => v + 1); if (i !== inicio || f !== fim) salvar({ inicio: i, fim: f }); }} />}
    </div>
  );
}

export default function CronogramaPage() {
  const { usuario } = useAuth();
  const editavel = podeEditar(usuario);
  const { dados: pis, recarregar: recarregarPis } = useTabela("pis", { order: { coluna: "codigo" } });
  const { dados: categorias } = useTabela("categorias_orcamento", { order: { coluna: "ordem" } });
  const { dados: orcamentos, recarregar: recarregarOrcamentos } = useTabela("orcamento_pi_item");
  const { dados: recursos } = useTabela("recursos");
  const { avisar } = useToast();
  const [piSelecionadoId, setPiSelecionadoIdEstado] = useState(null);
  // abre sempre sem PI selecionado (antes abria o primeiro da lista); o link ?pi=... continua valendo
  const piAtual = pis.find((p) => p.id === piSelecionadoId);

  // abre o PI indicado no link (?pi=...) — o Dashboard já mandava esse parâmetro, mas
  // ele era ignorado e sempre abria o primeiro PI
  useEffect(() => {
    const doLink = new URLSearchParams(window.location.search).get("pi");
    if (doLink) setPiSelecionadoIdEstado(doLink);
  }, []);
  const setPiSelecionadoId = (id) => {
    setPiSelecionadoIdEstado(id);
    const url = new URL(window.location.href);
    if (id) url.searchParams.set("pi", id); else url.searchParams.delete("pi");
    window.history.replaceState(null, "", url.toString());
  };

  const { dados: etapasBrutas, recarregar: recarregarEtapas } = useTabela("etapas", { order: { coluna: "created_at" }, incluirRotas: true });
  // ROTAS: A (base, oficial: etapas sem rota_id) + alternativas B, C... (só existem nesta tela)
  const { dados: rotas, recarregar: recarregarRotas } = useTabela("cronograma_rotas", { order: { coluna: "created_at" } });
  const [rotaSelId, setRotaSelId] = useState(null);
  const [rotaModal, setRotaModal] = useState(null); // "nova" | "editar"
  const rotasDoPi = rotas.filter((r) => r.pi_id === piAtual?.id);
  const rotaAtual = rotasDoPi.find((r) => r.id === rotaSelId) || null;
  useEffect(() => { setRotaSelId(piAtual?.rota_ativa_id || null); }, [piAtual?.id]); // abre na rota que está valendo
  const rotaCampo = rotaAtual ? { rota_id: rotaAtual.id } : {};
  const rotaValendoId = piAtual?.rota_ativa_id || null;
  const rotaNaoValendo = (rotaAtual?.id || null) !== rotaValendoId; // alocação e alertas só na rota que vale
  const nomeRota = (id) => (id ? rotasDoPi.find((r) => r.id === id)?.nome || "rota" : "A · Base");
  const tornarValendo = async () => {
    const alvo = rotaAtual?.id || null;
    if (!window.confirm(`Tornar "${nomeRota(alvo)}" a rota que está valendo para o resto do sistema (cronograma, RDO, avanço, recursos, alertas e cliente)?\n\nAs alocações de recursos da rota atual (${nomeRota(rotaValendoId)}) passam para as etapas de mesmo nome.`)) return;
    const { data: sobra, error } = await supabase.rpc("definir_rota_ativa", { p_pi: piAtual.id, p_rota: alvo });
    if (error) { setErro(/definir_rota_ativa/.test(error.message) ? "rode o script cronograma-rotas-valendo.sql no Supabase." : error.message); return; }
    registrarLog(usuario, "Trocou a rota que está valendo", `${piAtual.codigo}: ${nomeRota(rotaValendoId)} → ${nomeRota(alvo)}`);
    avisar(`${nomeRota(alvo)} agora está valendo.${sobra ? ` ${sobra} alocação(ões) ficaram na rota anterior por não haver etapa de mesmo nome — revise em Alocação.` : ""}`, sobra ? "erro" : "sucesso", sobra ? 9000 : 4000);
    recarregarPis(); recarregarEtapas(); recarregarAlocacoesRecurso();
  };
  // etapa comum entre rotas: marca/desmarca todas as de mesmo nome do PI (em todas as rotas)
  const normNome = (s) => String(s || "").trim().toLowerCase();
  const toggleComum = async (etapa) => {
    const v = !etapa.comum_rotas;
    const ids = etapasBrutas.filter((e) => e.pi_id === etapa.pi_id && normNome(e.nome) === normNome(etapa.nome)).map((e) => e.id);
    const { error } = await supabase.from("etapas").update({ comum_rotas: v }).in("id", ids);
    if (error) { setErro(/comum_rotas/.test(error.message) ? "rode o script cronograma-rotas-valendo.sql no Supabase." : error.message); return; }
    if (v && ids.length > 1) avisar(`Marcada como comum em ${ids.length} rotas. Status e % passam a andar juntos.`);
    recarregarEtapas();
  };
  const temRotas = rotasDoPi.length > 0;
  // macro com sub-etapas = resultado delas (o banco grava o mesmo via gatilho; aqui reflete na hora)
  const etapas = useMemo(() => consolidarMacros(etapasBrutas), [etapasBrutas]);
  const { dados: dependencias, recarregar: recarregarDependencias } = useTabela("etapa_dependencias");
  const { dados: alocacoesRecurso, recarregar: recarregarAlocacoesRecurso } = useTabela("alocacoes_recurso");
  const { dados: solicitacoesPendentes } = useTabela("solicitacoes_alteracao_cronograma", { select: "id,etapa_id,status" });

  const porOrdem = (a, b) => (a.ordem ?? 999999) - (b.ordem ?? 999999) || String(a.created_at || "").localeCompare(String(b.created_at || ""));
  const etapasDoPi = useMemo(() => etapas.filter((e) => e.pi_id === (piAtual && piAtual.id) && (e.rota_id || null) === (rotaAtual?.id || null)), [etapas, piAtual, rotaAtual]);
  const macroEtapas = etapasDoPi.filter((e) => !e.parent_etapa_id).sort(porOrdem);
  const subDe = (macroId) => etapasDoPi.filter((e) => e.parent_etapa_id === macroId).sort(porOrdem);
  // 3 níveis: 0 = macro-etapa · 1 = sub-etapa · 2 = detalhamento (dentro da sub; tem horário, sem medição)
  const nivelEtapa = (e) => (!e?.parent_etapa_id ? 0 : etapasDoPi.find((x) => x.id === e.parent_etapa_id)?.parent_etapa_id ? 2 : 1);
  const descendentes = (id, prof = 0) => (prof > 4 ? [] : subDe(id).flatMap((s) => [s, ...descendentes(s.id, prof + 1)]));
  const folhasDe = (id) => descendentes(id).filter((d) => !etapasDoPi.some((x) => x.parent_etapa_id === d.id));
  const codigoPi = (id) => pis.find((p) => p.id === id)?.codigo || "?";
  const depsDe = (etapaId) => dependencias.filter((d) => d.etapa_id === etapaId).map((d) => etapas.find((e) => e.id === d.depende_de_etapa_id)).filter(Boolean)
    .map((e) => (e.pi_id !== piAtual?.id ? { ...e, nome: `${codigoPi(e.pi_id)} · ${e.nome}`, externo: true } : e));
  // etapas de OUTROS PIs que dependem desta (esta libera aquelas)
  const liberaDe = (etapaId) => dependencias.filter((d) => d.depende_de_etapa_id === etapaId).map((d) => etapas.find((e) => e.id === d.etapa_id))
    .filter((e) => e && e.pi_id !== piAtual?.id).map((e) => ({ ...e, nome: `${codigoPi(e.pi_id)} · ${e.nome}` }));
  const [periodosAberto, setPeriodosAberto] = useState(false); // parada/shutdown do cliente
  const [depExterna, setDepExterna] = useState(null); // etapa (deste PI) que vai depender de uma etapa de outro PI
  const alocsDaEtapa = (etapaId) => alocacoesRecurso.filter((a) => a.etapa_id === etapaId);

  const [pisModalAberto, setPisModalAberto] = useState(false);
  const [excluindoPi, setExcluindoPi] = useState(null);
  const [iaAberta, setIaAberta] = useState(false);
  const [apagarBloco, setApagarBloco] = useState(false); // janela "Apagar em bloco"
  const [importarAberto, setImportarAberto] = useState(false); // cronograma feito fora do SGO (PDF/Excel)
  const [modeloAberto, setModeloAberto] = useState(null); // "aplicar" | "gerenciar"
  const [pisModalModo, setPisModalModo] = useState("create");
  const [erro, setErro] = useState("");

  const salvarCronogramaBase = async () => {
    if (!piAtual) return;
    if (piAtual.baseline_definida_em && !window.confirm("Este PI já tem um Cronograma Base. Substituir pela versão atual?")) return;
    const { error } = await supabase.from("pis").update({ baseline_definida_em: new Date().toISOString(), baseline_definida_por: usuario.id }).eq("id", piAtual.id);
    if (error) { setErro(error.message); return; }
    registrarLog(usuario, "Salvou Cronograma Base", piAtual.codigo);
    avisar("Cronograma Base salvo.");
    recarregarPis();
  };

  const addMacroEtapa = async () => {
    if (!piAtual) return;
    const t0 = todayISO();
    const proximaOrdem = macroEtapas.length ? Math.max(...macroEtapas.map((e) => e.ordem ?? 0)) + 1 : 0;
    const { error } = await supabase.from("etapas").insert({
      pi_id: piAtual.id, nome: "Nova macro-etapa", tipo: "campo", ordem: proximaOrdem, ...rotaCampo,
      data_prevista_inicio: t0, data_prevista_fim: addDias(t0, 7), status: "nao_iniciada", percentual: 0,
    });
    if (error) { setErro(error.message); return; }
    registrarLog(usuario, "Criou macro-etapa", piAtual.codigo);
    recarregarEtapas();
  };
  const addSubEtapa = async (macroId) => {
    const macro = etapasDoPi.find((e) => e.id === macroId);
    const base = macro?.data_prevista_inicio || todayISO();
    const irmas = subDe(macroId);
    const detalhe = nivelEtapa(macro) === 1; // filho de sub-etapa = detalhamento
    const proximaOrdem = irmas.length ? Math.max(...irmas.map((e) => e.ordem ?? 0)) + 1 : 0;
    // a sub-etapa nova herda as equipes e os recursos definidos na macro
    const fim = addDias(base, 3);
    const { data: nova, error } = await supabase.from("etapas").insert({
      pi_id: piAtual.id, parent_etapa_id: macroId, ...rotaCampo, nome: detalhe ? "Novo detalhamento" : "Nova sub-etapa", tipo: "campo", ordem: proximaOrdem,
      data_prevista_inicio: base, data_prevista_fim: fim, status: "nao_iniciada", percentual: 0, areas: macro?.areas || [],
    }).select("id").single();
    if (error) { setErro(error.message); return; }
    const herdados = rotaAtual ? [] : irmas.length ? recursosDaMacro(macroId) : [...new Set(alocsDaEtapa(macroId).map((a) => a.recurso_id))];
    if (herdados.length) {
      const linhas = herdados.map((rid) => ({ recurso_id: rid, pi_id: piAtual.id, etapa_id: nova.id, modo: "periodo_percentual", periodo_inicio: base, periodo_fim: fim, percentual: 100 }));
      const { error: e2 } = await supabase.from("alocacoes_recurso").insert(linhas);
      if (!e2) { avisarAlocacao("criada", linhas); recarregarAlocacoesRecurso(); }
    }
    recarregarEtapas();
  };
  const atualizarEtapa = async (id, patch) => {
    const atual = etapasDoPi.find((e) => e.id === id);
    if (atual && patch.status && patch.status !== atual.status) {
      registrarLog(usuario, "Alterou status de etapa", `"${atual.nome}" → ${patch.status}`);
    }
    const { error } = await supabase.from("etapas").update(patch).eq("id", id);
    if (error) {
      setErro("alertas" in patch && /alertas/.test(error.message) ? "o banco ainda não tem os alertas de prazo — rode o script cronograma-alertas.sql no Supabase." : /hora_(inicio|fim)/.test(error.message) ? "o banco ainda não tem o horário do detalhamento — rode o script cronograma-detalhamento.sql no Supabase." : traduzirErro(error.message));
      avisar(`Não foi possível salvar: ${error.message}`, "erro", 6000);
      return false;
    }
    // clientes com acesso à linha do tempo deste PI recebem aviso (o servidor limita a 1 por dia)
    if (["nome", "data_prevista_inicio", "data_prevista_fim", "status"].some((k) => k in patch) && atual) {
      chamarApi("/api/alertas", { acao: "cliente", piId: atual.pi_id, tipo: "linha_tempo" }).catch(() => {});
    }
    recarregarEtapas();
    return true;
  };
  // Excluir etapa: abre um aviso com tudo o que está ligado a ela (itens de dentro, dependências com
  // outras etapas e PIs, alocações, solicitações, marcos e ocorrências). Confirmando, desfaz as ligações
  // e apaga. Marcos de faturamento e ocorrências NÃO são apagados: só deixam de apontar para a etapa.
  const [exclusao, setExclusao] = useState(null); // { etapa, ids, deps, alocs, solic, marcos, ocorr }
  const [excluindo, setExcluindo] = useState(false);
  const excluirEtapa = async (id) => {
    const etapa = etapasDoPi.find((e) => e.id === id);
    if (!etapa) return;
    const filhos = descendentes(id);
    const ids = [id, ...filhos.map((f) => f.id)];
    const deps = dependencias.filter((d) => ids.includes(d.etapa_id) || ids.includes(d.depende_de_etapa_id))
      .map((d) => {
        const outraId = ids.includes(d.etapa_id) ? d.depende_de_etapa_id : d.etapa_id;
        const outra = etapas.find((e) => e.id === outraId);
        return { ...d, interna: ids.includes(d.etapa_id) && ids.includes(d.depende_de_etapa_id), rotulo: outra ? `${outra.pi_id !== piAtual?.id ? `${codigoPi(outra.pi_id)} · ` : ""}${outra.nome}` : "etapa removida" };
      });
    const conta = async (tabela) => { const { count } = await supabase.from(tabela).select("id", { count: "exact", head: true }).in("etapa_id", ids); return count || 0; };
    const [solic, marcos, ocorr] = await Promise.all([conta("solicitacoes_alteracao_cronograma"), conta("marcos_faturamento"), conta("ocorrencias")]);
    setExclusao({ etapa, filhos, ids, deps: deps.filter((d) => !d.interna), alocs: alocacoesRecurso.filter((a) => ids.includes(a.etapa_id)), solic, marcos, ocorr });
  };
  const confirmarExcluirEtapa = async () => {
    const { etapa, ids, filhos } = exclusao;
    setExcluindo(true);
    const passos = [
      () => supabase.from("etapa_dependencias").delete().in("etapa_id", ids),
      () => supabase.from("etapa_dependencias").delete().in("depende_de_etapa_id", ids),
      () => supabase.from("alocacoes_recurso").delete().in("etapa_id", ids),
      () => supabase.from("solicitacoes_alteracao_cronograma").delete().in("etapa_id", ids),
      () => supabase.from("marcos_faturamento").update({ etapa_id: null }).in("etapa_id", ids),
      () => supabase.from("ocorrencias").update({ etapa_id: null }).in("etapa_id", ids),
    ];
    for (const passo of passos) {
      const { error } = await passo();
      if (error && !/does not exist|schema cache/i.test(error.message)) { setExcluindo(false); setErro(`Não foi possível desfazer as ligações: ${error.message}`); return; }
    }
    // de baixo para cima: detalhamentos, depois sub-etapas, por último a etapa
    const ordem = [...filhos].reverse().map((f) => f.id).concat(etapa.id);
    for (const eid of ordem) {
      const { error } = await supabase.from("etapas").delete().eq("id", eid);
      if (error) { setExcluindo(false); setErro(`Não foi possível excluir: ${error.message}`); recarregarEtapas(); recarregarDependencias(); recarregarAlocacoesRecurso(); return; }
    }
    setExcluindo(false); setExclusao(null);
    registrarLog(usuario, "Excluiu etapa", `${piAtual?.codigo} — ${etapa.nome}${filhos.length ? ` (+${filhos.length} itens de dentro)` : ""}${exclusao.deps.length ? ` · ${exclusao.deps.length} dependência(s) desfeita(s)` : ""}`);
    avisar(`"${etapa.nome}" excluída.`);
    recarregarEtapas(); recarregarDependencias(); recarregarAlocacoesRecurso();
  };
  // impede ciclos (A depende de B, B depende de A...), que travariam qualquer cálculo de caminho
  const criariaCiclo = (origemId, destinoId) => {
    const visitados = new Set();
    const pilha = [origemId];
    while (pilha.length) {
      const atual = pilha.pop();
      if (atual === destinoId) return true;
      if (visitados.has(atual)) continue;
      visitados.add(atual);
      dependencias.filter((d) => d.etapa_id === atual).forEach((d) => pilha.push(d.depende_de_etapa_id));
    }
    return false;
  };

  const criarDependencia = async (origemId, destinoId) => {
    if (origemId === destinoId) return;
    if (dependencias.some((d) => d.etapa_id === destinoId && d.depende_de_etapa_id === origemId)) return;
    if (criariaCiclo(origemId, destinoId)) { setErro("Essa dependência criaria um ciclo (uma etapa dependendo dela mesma)."); return; }
    const destino = etapas.find((e) => e.id === destinoId);
    const origem = etapas.find((e) => e.id === origemId);
    const { error } = await supabase.from("etapa_dependencias").insert({ etapa_id: destinoId, depende_de_etapa_id: origemId });
    if (error) { setErro(error.message); return; }
    registrarLog(usuario, "Criou dependência", `${codigoPi(destino?.pi_id)} "${destino?.nome}" passa a depender de ${codigoPi(origem?.pi_id)} "${origem?.nome}"`);
    recarregarDependencias();
  };
  const removerDependencia = async (origemId, destinoId) => {
    const { error } = await supabase.from("etapa_dependencias").delete().eq("etapa_id", destinoId).eq("depende_de_etapa_id", origemId);
    if (error) { setErro(error.message); return; }
    recarregarDependencias();
  };

  // Arrastar e soltar: move a etapa para ANTES/DEPOIS da etapa alvo (no mesmo nível dela) ou
  // DENTRO de uma macro (vira sub-etapa, no fim). Soltar no nível das macros transforma sub em macro;
  // soltar entre sub-etapas transforma macro em sub (as subs dela sobem junto, logo abaixo dela).
  const [movendo, setMovendo] = useState(false);
  const moverEtapa = async (dragId, targetId, posicao) => {
    if (!dragId || dragId === targetId || movendo) return;
    const drag = etapasDoPi.find((e) => e.id === dragId);
    const alvo = etapasDoPi.find((e) => e.id === targetId);
    if (!drag || !alvo) return;
    if (posicao === "dentro" && nivelEtapa(alvo) >= 2) posicao = "depois"; // detalhamento não tem filhos
    const novoPai = posicao === "dentro" ? alvo.id : alvo.parent_etapa_id || null;
    if (novoPai === dragId || descendentes(dragId).some((d) => d.id === novoPai)) return; // dentro dela mesma
    const filhas = etapasDoPi.filter((e) => e.parent_etapa_id === dragId).sort(porOrdem);
    const sobeJunto = novoPai ? filhas : []; // macro virando sub: as subs dela vêm junto, no mesmo nível
    // limite de 3 níveis (macro › sub › detalhamento)
    const nivelNovo = novoPai ? nivelEtapa(etapasDoPi.find((e) => e.id === novoPai)) + 1 : 0;
    const altura = (id) => { const f = subDe(id); return f.length ? 1 + Math.max(...f.map((x) => altura(x.id))) : 0; };
    const alturaFinal = sobeJunto.length ? Math.max(0, ...sobeJunto.map((f) => altura(f.id))) : altura(dragId);
    if (nivelNovo + alturaFinal > 2) { setErro("O cronograma tem no máximo 3 níveis (macro-etapa › sub-etapa › detalhamento). Mova antes os itens de dentro."); return; }
    const fora = new Set([dragId, ...sobeJunto.map((f) => f.id)]);
    const irmas = etapasDoPi.filter((e) => (e.parent_etapa_id || null) === novoPai && !fora.has(e.id)).sort(porOrdem);
    let idx = posicao === "dentro" ? irmas.length : irmas.findIndex((e) => e.id === alvo.id) + (posicao === "depois" ? 1 : 0);
    if (idx < 0) idx = irmas.length;
    const sequencia = [...irmas.slice(0, idx), drag, ...sobeJunto, ...irmas.slice(idx)];
    setMovendo(true);
    const resultados = await Promise.all(sequencia.map((e, i) => {
      const mudou = (e.parent_etapa_id || null) !== novoPai || e.ordem !== i;
      return mudou ? supabase.from("etapas").update({ parent_etapa_id: novoPai, ordem: i }).eq("id", e.id) : null;
    }));
    // a etapa que virou macro: o antigo grupo de subs dela é renumerado para não deixar buracos
    const paiAntigo = drag.parent_etapa_id || null;
    if (paiAntigo !== novoPai) {
      const restantes = etapasDoPi.filter((e) => (e.parent_etapa_id || null) === paiAntigo && !fora.has(e.id)).sort(porOrdem);
      await Promise.all(restantes.map((e, i) => (e.ordem !== i ? supabase.from("etapas").update({ ordem: i }).eq("id", e.id) : null)));
    }
    setMovendo(false);
    const falha = resultados.find((r) => r?.error);
    if (falha) setErro(falha.error.message);
    else registrarLog(usuario, "Reordenou etapa", `"${drag.nome}" ${posicao === "dentro" ? `virou sub-etapa de "${alvo.nome}"` : `${posicao === "antes" ? "antes de" : "depois de"} "${alvo.nome}"`}${novoPai ? "" : " (macro-etapa)"}`);
    recarregarEtapas();
  };
  const reordenarEtapa = moverEtapa;
  const tornarSubDe = (dragId, macroId) => moverEtapa(dragId, macroId, "dentro");

  // ---- Equipe (áreas) ----
  // equipe na MACRO com sub-etapas: marcar/desmarcar distribui para todas as subs dela
  // (cada sub pode ter equipes extras próprias)
  const toggleArea = async (etapa, area) => {
    const atuais = etapa.areas || [];
    const tirar = atuais.includes(area);
    const novas = tirar ? atuais.filter((a) => a !== area) : [...atuais, area];
    const { error } = await supabase.from("etapas").update({ areas: novas }).eq("id", etapa.id);
    if (error) { setErro(error.message); return; }
    {
      for (const s of descendentes(etapa.id)) {
        const as = s.areas || [];
        if (tirar === as.includes(area)) {
          await supabase.from("etapas").update({ areas: tirar ? as.filter((a) => a !== area) : [...as, area] }).eq("id", s.id);
        }
      }
    }
    recarregarEtapas();
  };
  // recursos marcados na macro = os que estão alocados em TODAS as sub-etapas dela
  const recursosDaMacro = (macroId) => {
    const subs = folhasDe(macroId);
    return recursos.filter((r) => subs.length && subs.every((s) => alocacoesRecurso.some((a) => a.etapa_id === s.id && a.recurso_id === r.id))).map((r) => r.id);
  };

  // ---- Alocação de recursos na etapa ----
  const toggleRecursoNaEtapa = async (etapa, recursoId) => {
    // MACRO com sub-etapas: aloca o recurso em cada sub (com o período dela) ou tira de todas.
    // A macro em si não recebe alocação, para o recurso não contar em dobro na utilização.
    const subs = folhasDe(etapa.id); // macro ou sub com filhos: aloca nas atividades de ponta
    if (subs.length) {
      const emTodas = recursosDaMacro(etapa.id).includes(recursoId);
      if (emTodas) {
        const linhas = alocacoesRecurso.filter((a) => a.recurso_id === recursoId && (a.etapa_id === etapa.id || subs.some((s) => s.id === a.etapa_id)));
        const { error } = await supabase.from("alocacoes_recurso").delete().in("id", linhas.map((a) => a.id));
        if (error) { setErro(error.message); return; }
        if (linhas.length) avisarAlocacao("removida", linhas);
      } else {
        const novas = subs.filter((s) => !alocacoesRecurso.some((a) => a.etapa_id === s.id && a.recurso_id === recursoId)).map((s) => ({
          recurso_id: recursoId, pi_id: etapa.pi_id, etapa_id: s.id, modo: "periodo_percentual",
          periodo_inicio: s.data_prevista_inicio || todayISO(), periodo_fim: s.data_prevista_fim || s.data_prevista_inicio || todayISO(), percentual: 100,
        }));
        const { error } = await supabase.from("alocacoes_recurso").insert(novas);
        if (error) { setErro(error.message); return; }
        avisarAlocacao("criada", novas);
      }
      recarregarAlocacoesRecurso();
      return;
    }
    // o recurso pode ter vários períodos na etapa (Alocação de recursos → Especificar etapas): desmarcar tira todos
    const daEtapa = alocacoesRecurso.filter((a) => a.etapa_id === etapa.id && a.recurso_id === recursoId);
    if (daEtapa.length > 1) {
      if (!window.confirm(`Este recurso tem ${daEtapa.length} períodos nesta etapa. Remover todos?`)) return;
      const { error } = await supabase.from("alocacoes_recurso").delete().in("id", daEtapa.map((a) => a.id));
      if (error) { setErro(error.message); return; }
      avisarAlocacao("removida", daEtapa[0]);
      recarregarAlocacoesRecurso();
      return;
    }
    const existente = daEtapa[0];
    const nova = {
      recurso_id: recursoId, pi_id: etapa.pi_id, etapa_id: etapa.id,
      modo: "periodo_percentual", periodo_inicio: etapa.data_prevista_inicio || todayISO(),
      periodo_fim: etapa.data_prevista_fim || todayISO(), percentual: 100,
    };
    const { error } = existente
      ? await supabase.from("alocacoes_recurso").delete().eq("id", existente.id)
      : await supabase.from("alocacoes_recurso").insert(nova);
    if (error) { setErro(error.message); return; }
    avisarAlocacao(existente ? "removida" : "criada", existente || nova);
    recarregarAlocacoesRecurso();
  };

  const containerRef = useRef(null);
  const anchorRefs = useRef({});
  const [lines, setLines] = useState([]);
  const [dragOverId, setDragOverId] = useState(null);
  const [dragOverRowId, setDragOverRowId] = useState(null);
  const [ctxMenu, setCtxMenu] = useState(null);
  const GUTTER_X = 14;

  const recalcularLinhas = useCallback(() => {
    const container = containerRef.current;
    if (!container) return;
    const cRect = container.getBoundingClientRect();
    const next = [];
    dependencias.forEach((d) => {
      if (!etapasDoPi.some((e) => e.id === d.etapa_id)) return;
      const fromEl = anchorRefs.current[d.depende_de_etapa_id];
      const toEl = anchorRefs.current[d.etapa_id];
      if (!fromEl || !toEl) return;
      const fr = fromEl.getBoundingClientRect();
      const tr = toEl.getBoundingClientRect();
      next.push({
        key: d.depende_de_etapa_id + "-" + d.etapa_id, origemId: d.depende_de_etapa_id, destinoId: d.etapa_id,
        x1: fr.left - cRect.left + 4, y1: fr.top - cRect.top + 4,
        x2: tr.left - cRect.left + 4, y2: tr.top - cRect.top + 4,
      });
    });
    setLines(next);
  }, [dependencias, etapasDoPi]);

  useLayoutEffect(() => { recalcularLinhas(); }, [recalcularLinhas]);
  useEffect(() => {
    const tentar = () => recalcularLinhas();
    if (typeof document !== "undefined" && document.fonts?.ready) document.fonts.ready.then(tentar).catch(() => {});
    const t1 = setTimeout(tentar, 150);
    const t2 = setTimeout(tentar, 500);
    window.addEventListener("resize", tentar);
    const el = containerRef.current;
    el?.addEventListener("scroll", tentar);
    return () => { clearTimeout(t1); clearTimeout(t2); window.removeEventListener("resize", tentar); el?.removeEventListener("scroll", tentar); };
  }, [recalcularLinhas]);

  const valoresOrcamentoAtuais = Object.fromEntries((orcamentos.filter((o) => o.pi_id === piAtual?.id)).map((o) => [o.categoria_id, o.valor_orcado]));

  // resumo do PI para o cabeçalho
  const contagem = Object.fromEntries(STATUS.map(([v]) => [v, macroEtapas.filter((e) => e.status === v).length]));
  const progressoPi = avancoPonderado(etapasDoPi) ?? 0;

  return (
    <PainelShell>
    <div className="flex flex-col h-full">
      <div className="md:sticky md:top-0 z-20 bg-white/95 backdrop-blur border-b border-line px-4 md:px-6 py-3">
        <div className="flex flex-wrap items-center gap-2">
          <SeletorPi pis={pis} value={piAtual?.id || ""} onChange={(v) => setPiSelecionadoId(v)} className="input !w-full sm:!w-auto sm:min-w-[280px] sm:max-w-md font-semibold" />
          {pode(usuario, "pi.criar") && (
            <button onClick={() => { setPisModalModo("create"); setPisModalAberto(true); }} className="btn btn-primario btn-sm !py-2">
              <Icone nome="mais2" className="w-4 h-4" /> Novo PI
            </button>
          )}
          {piAtual && (
            <a href={`/pi?id=${piAtual.id}`} className="btn btn-contorno btn-sm !py-2" title="Tudo deste PI num só lugar">
              <Icone nome="obra" className="w-4 h-4" /> Página do PI
            </a>
          )}
          {pode(usuario, "pi.editar") && piAtual && (
            <button onClick={() => { setPisModalModo("edit"); setPisModalAberto(true); }} className="btn btn-contorno btn-sm !py-2">
              <Icone nome="editar" className="w-4 h-4" /> Editar PI
            </button>
          )}
          {editavel && piAtual && !rotaAtual && (
            <button onClick={() => setModeloAberto("aplicar")} className="btn btn-contorno btn-sm !py-2" title="Criar as etapas a partir de um modelo pronto">
              <Icone nome="cronograma" className="w-4 h-4" /> Aplicar modelo
            </button>
          )}
          {editavel && piAtual && (
            <button onClick={() => setPeriodosAberto(true)} className="btn btn-contorno btn-sm !py-2" title="Períodos de parada/shutdown do cliente (marcados no cronograma)">
              <Icone nome="calendario" className="w-4 h-4" /> Parada / shutdown{(piAtual.periodos_cliente || []).length ? ` (${piAtual.periodos_cliente.length})` : ""}
            </button>
          )}
          {editavel && (
            <button onClick={() => setModeloAberto("gerenciar")} className="btn btn-contorno btn-sm !py-2" title="Criar e editar modelos de cronograma para toda a equipe">Modelos</button>
          )}
          {editavel && piAtual && (
            <button onClick={() => setImportarAberto(true)} className="btn btn-contorno btn-sm !py-2" title="Carregar um PDF ou Excel de um cronograma feito fora do SGO e montar as etapas automaticamente">
              <Icone nome="upload" className="w-4 h-4" /> Importar PDF / Excel
            </button>
          )}
          {editavel && piAtual && !rotaAtual && (
            <button onClick={() => setIaAberta(true)} className="btn btn-sm !py-2 bg-navy text-white hover:opacity-90" title="Montar ou alterar o cronograma falando ou escrevendo">
              <svg viewBox="0 0 24 24" className="w-4 h-4" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden="true"><rect x="9" y="3" width="6" height="11" rx="3" /><path d="M5 11a7 7 0 0 0 14 0M12 18v3" /></svg> Assistente IA
            </button>
          )}
          {pode(usuario, "pi.excluir") && piAtual && (
            <button onClick={() => setExcluindoPi(piAtual)} className="btn btn-contorno-perigo btn-sm !py-2" title="Apagar o PI e tudo o que está associado a ele (somente Master)">
              <Icone nome="lixo" className="w-4 h-4" /> Excluir PI
            </button>
          )}
          {pode(usuario, "cronograma.base") && piAtual && !rotaNaoValendo && (
            <button onClick={salvarCronogramaBase}
              title={piAtual.baseline_definida_em ? `Salvo em ${new Date(piAtual.baseline_definida_em).toLocaleString("pt-BR")} — clique para atualizar` : "Congela a versão atual como referência"}
              className={`btn btn-sm !py-2 sm:ml-auto border ${piAtual.baseline_definida_em ? "border-green/40 text-green bg-green/5 hover:bg-green/10" : "border-amber/50 text-amber bg-amber/5 hover:bg-amber/10"}`}>
              {piAtual.baseline_definida_em ? "✓ Cronograma Base salvo" : "⚠ Salvar Cronograma Base"}
            </button>
          )}
        </div>
        {piAtual && macroEtapas.length > 0 && (
          <div className="flex flex-wrap items-center gap-x-4 gap-y-1 mt-2.5 text-xs text-muted">
            <span className={`selo ${corStatusPi(piAtual)}`}>{rotuloStatusPi(piAtual)}</span>
            <span className="flex items-center gap-2">
              <span className="w-24 h-1.5 rounded-full bg-line overflow-hidden inline-block"><span className="block h-full bg-cyan" style={{ width: `${progressoPi}%` }} /></span>
              <strong className="text-textmain">{progressoPi}%</strong>
            </span>
            {STATUS.map(([v, l]) => contagem[v] > 0 && (
              <span key={v} className="flex items-center gap-1"><span className="w-2 h-2 rounded-full" style={{ background: STATUS_ETAPA[v].barra }} />{contagem[v]} {l.toLowerCase()}</span>
            ))}
            {piAtual.prazo && <span>Prazo: <strong className="text-textmain">{new Date(piAtual.prazo + "T00:00:00").toLocaleDateString("pt-BR")}</strong></span>}
          </div>
        )}
      </div>

      <AbasCronograma piId={piAtual?.id}
        qtdPendentes={solicitacoesPendentes.filter((s) => s.status?.startsWith("pendente") && etapasDoPi.some((e) => e.id === s.etapa_id)).length} />

      {erro && (
        <div className="flex items-center gap-3 px-4 py-2.5 bg-red/10 border-b border-red/30 text-sm text-red animar-fade" role="alert">
          <Icone nome="alerta" className="w-4 h-4 shrink-0" />
          <span className="flex-1">Não deu pra salvar: {erro}</span>
          <button onClick={() => setErro("")} className="font-semibold underline shrink-0">Fechar</button>
        </div>
      )}

      {excluindoPi && (
        <ExcluirPiModal pi={excluindoPi} onFechar={() => setExcluindoPi(null)}
          onExcluido={() => { setExcluindoPi(null); setPiSelecionadoId(pis.find((p) => p.id !== excluindoPi.id)?.id || ""); window.location.reload(); }} />
      )}
      {/* sugestões do campo Responsável: os já usados neste PI + Contric e o cliente */}
      <datalist id="sugestoes-responsavel">
        {[...new Set(["Contric", piAtual?.cliente, piAtual?.cliente && `${piAtual.cliente} / Contric`, ...etapasDoPi.map((e) => e.responsavel_texto)].filter(Boolean))].map((s) => <option key={s} value={s} />)}
      </datalist>
      {modeloAberto === "aplicar" && piAtual && (
        <ModalAplicarModelo alvos={[piAtual]} onFechar={() => setModeloAberto(null)} onAplicado={() => { recarregarEtapas(); recarregarDependencias(); }} />
      )}
      {modeloAberto === "gerenciar" && (
        <GerenciarModelos onFechar={() => setModeloAberto(null)} etapasPi={piAtual ? etapasBrutas.filter((e) => e.pi_id === piAtual.id) : null} piCodigo={piAtual?.codigo} />
      )}
      {iaAberta && piAtual && (
        <AssistenteIA pi={piAtual} etapas={etapasDoPi} usuario={usuario} recursos={recursos} alocacoes={alocacoesRecurso.filter((x) => x.pi_id === piAtual.id)} onFechar={() => setIaAberta(false)}
          onAplicado={() => { recarregarEtapas(); recarregarDependencias(); recarregarAlocacoesRecurso(); }} />
      )}
      {apagarBloco && piAtual && (
        <ModalApagarBloco pi={piAtual} rotaNome={temRotas ? nomeRota(rotaAtual?.id || null) : ""} etapas={etapasDoPi} alocacoes={alocacoesRecurso} dependencias={dependencias} usuario={usuario}
          onFechar={() => setApagarBloco(false)} onApagado={() => { recarregarEtapas(); recarregarDependencias(); recarregarAlocacoesRecurso(); }} />
      )}
      {importarAberto && piAtual && (
        <ImportarCronograma pi={piAtual} etapas={etapasDoPi} usuario={usuario} rotaCampo={rotaCampo} rotaNome={temRotas ? nomeRota(rotaAtual?.id || null) : ""}
          alocacoes={alocacoesRecurso} dependencias={dependencias} onFechar={() => setImportarAberto(false)}
          onImportado={() => { recarregarEtapas(); recarregarDependencias(); recarregarAlocacoesRecurso(); }} />
      )}
      {pisModalAberto && (
        <JanelaPi modo={pisModalModo} pi={pisModalModo === "edit" ? piAtual : null} onFechar={() => setPisModalAberto(false)}
          onSalvo={(id) => { setPiSelecionadoId(id); recarregarPis(); recarregarOrcamentos(); }} />
      )}

      <div ref={containerRef} className="flex-1 overflow-auto p-4 md:p-6 relative" onClick={() => ctxMenu && setCtxMenu(null)}>
        {!piAtual && pis.length > 0 && (
          <EstadoVazio icone="cronograma" titulo="Selecione um PI" texto="Escolha o PI na lista acima para ver e editar o cronograma." />
        )}
        {!piAtual && pis.length === 0 && (
          <EstadoVazio icone="obra" titulo="Nenhum PI cadastrado" texto="Abra o primeiro PI para começar a planejar as etapas."
            acao={pode(usuario, "pi.criar") && <button onClick={() => { setPisModalModo("create"); setPisModalAberto(true); }} className="btn btn-primario">+ Novo PI</button>} />
        )}

        {piAtual && (
          <>
            {/* ROTAS do cronograma: A = base (oficial) + alternativas */}
            <div className="flex flex-wrap items-center gap-1.5 mb-3 rounded-xl border border-line bg-panel/50 px-2.5 py-2">
              <span className="text-xs font-semibold text-muted mr-1">Rota:</span>
              <button onClick={() => setRotaSelId(null)} title="Rota base: é a que vale no resto do sistema (cronograma, RDO, recursos, alertas, cliente)"
                className={`btn btn-sm !py-1 ${!rotaAtual ? "btn-primario" : "btn-contorno"}`}>A · Base{!rotaValendoId && <span className="ml-1 selo !py-0 bg-green text-white">✓ valendo</span>}</button>
              {rotasDoPi.map((r) => (
                <button key={r.id} onClick={() => setRotaSelId(r.id)} title={r.descricao || "Rota alternativa"}
                  className={`btn btn-sm !py-1 ${rotaAtual?.id === r.id ? (rotaValendoId === r.id ? "!bg-green !text-white !border-green" : "!bg-[#E8590C] !text-white !border-[#E8590C]") : rotaValendoId === r.id ? "btn-contorno" : "btn-contorno !border-[#E8590C]/50 !text-[#E8590C]"}`}>{r.nome}{rotaValendoId === r.id && <span className="ml-1 selo !py-0 bg-green text-white">✓ valendo</span>}</button>
              ))}
              {editavel && <button onClick={() => setRotaModal("nova")} className="btn btn-fantasma btn-sm !py-1 !text-cyan">+ Nova rota</button>}
              {editavel && temRotas && rotaNaoValendo && <button onClick={tornarValendo} className="btn btn-sm !py-1 border border-green/50 text-green bg-green/5 hover:bg-green/10">Tornar esta a rota valendo</button>}
              {rotaAtual && editavel && <>
                <button onClick={() => setRotaModal("editar")} className="btn btn-fantasma btn-sm !py-1">Renomear</button>
                <button onClick={async () => {
                  if (!rotaNaoValendo) { setErro("Esta rota está valendo. Torne outra rota a valendo antes de excluí-la."); return; }
                  if (!window.confirm(`Excluir a ${rotaAtual.nome} e todas as etapas dela? A rota base não é afetada.`)) return;
                  const { error } = await supabase.from("cronograma_rotas").delete().eq("id", rotaAtual.id);
                  if (error) { setErro(error.message); return; }
                  registrarLog(usuario, "Excluiu rota de cronograma", `${piAtual.codigo} — ${rotaAtual.nome}`);
                  setRotaSelId(null); recarregarRotas(); recarregarEtapas(); recarregarDependencias();
                }} className="btn btn-fantasma btn-sm !py-1 !text-red">Excluir rota</button>
              </>}
              {temRotas && rotaNaoValendo && <span className="w-full text-sm font-bold text-white bg-[#E8590C] rounded-lg px-3 py-1.5">⚠ ROTA ALTERNATIVA — você está editando {nomeRota(rotaAtual?.id || null)}, que não é a rota que está valendo ({nomeRota(rotaValendoId)}).</span>}
              {temRotas && <span className="w-full text-[11px] text-muted">{rotaNaoValendo
                ? `Opção que NÃO está valendo: aparece aqui e como alternativa nas telas de visualização, mas não entra no avanço, RDO, alertas, recursos nem no portal do cliente. Alocação e alertas ficam só na rota que vale (${nomeRota(rotaValendoId)}).`
                : "Esta é a rota que está valendo para o resto do sistema."} Marque "Comum" nas etapas iguais entre as rotas para o status e o % andarem juntos.{rotaAtual?.descricao ? ` · ${rotaAtual.descricao}` : ""}</span>}
            </div>
            {rotaModal && (
              <ModalRota modo={rotaModal} rota={rotaModal === "editar" ? rotaAtual : null} pi={piAtual} rotasDoPi={rotasDoPi} usuario={usuario}
                etapasBrutas={etapasBrutas} dependencias={dependencias}
                onFechar={() => setRotaModal(null)}
                onSalvo={(id) => { setRotaModal(null); recarregarRotas(); recarregarEtapas(); recarregarDependencias(); if (id) setRotaSelId(id); }} />
            )}
            <div className="flex flex-wrap items-center gap-3 mb-3">
              {editavel && (
                <button onClick={addMacroEtapa} className="btn btn-contorno btn-sm !border-cyan !text-cyan hover:!bg-cyan/5">
                  <Icone nome="mais2" className="w-4 h-4" /> Macro-etapa
                </button>
              )}
              {editavel && macroEtapas.length > 0 && (
                <button onClick={() => setApagarBloco(true)} className="btn btn-contorno-perigo btn-sm" title="Abre uma janela para marcar e apagar várias etapas de uma vez">
                  <Icone nome="lixo" className="w-4 h-4" /> Apagar em bloco
                </button>
              )}
              {editavel && macroEtapas.length > 0 && (
                <span className="hidden md:inline text-xs text-muteddim">
                  Dica: arraste <strong>⋮⋮</strong> e solte na borda de cima/baixo de outra etapa para mover, ou no meio de uma macro para virar sub-etapa · arraste o <span className="inline-block w-2 h-2 rounded-full bg-cyan align-middle" /> até outra etapa para criar dependência · botão direito na seta para excluí-la
                </span>
              )}
            </div>
            {macroEtapas.length === 0 && (
              <EstadoVazio icone="cronograma" titulo="Sem etapas ainda" texto={editavel ? "Adicione a primeira macro-etapa deste PI." : "Este PI ainda não tem etapas."} />
            )}

            <svg className="absolute inset-0 w-full h-full pointer-events-none" style={{ zIndex: 5 }}>
              <defs>
                <marker id="seta" markerWidth="8" markerHeight="8" refX="6" refY="4" orient="auto">
                  <path d="M0,0 L8,4 L0,8 Z" fill="#0B84A5" />
                </marker>
              </defs>
              {lines.map((l) => {
                const path = `M ${l.x1} ${l.y1} H ${GUTTER_X} V ${l.y2} H ${l.x2}`;
                return (
                  <g key={l.key}>
                    <path d={path} stroke="#0B84A5" strokeWidth="1.4" strokeDasharray="4 3" fill="none" opacity="0.75" markerEnd="url(#seta)" pointerEvents="none" />
                    <path d={path} stroke="transparent" strokeWidth="12" fill="none" style={{ pointerEvents: "stroke", cursor: "context-menu" }}
                      onContextMenu={(e) => {
                        e.preventDefault();
                        const rect = containerRef.current.getBoundingClientRect();
                        setCtxMenu({ x: e.clientX - rect.left, y: e.clientY - rect.top, origemId: l.origemId, destinoId: l.destinoId });
                      }} />
                  </g>
                );
              })}
            </svg>

            {exclusao && (
              <Modal titulo={`Excluir "${exclusao.etapa.nome}"?`} onFechar={() => !excluindo && setExclusao(null)} largura="max-w-lg"
                rodape={<>
                  <button onClick={() => setExclusao(null)} disabled={excluindo} className="btn btn-fantasma">Cancelar</button>
                  <button onClick={confirmarExcluirEtapa} disabled={excluindo} className="btn btn-perigo">{excluindo ? <><Spinner /> Excluindo...</> : "Excluir etapa e ligações"}</button>
                </>}>
                {(() => {
                  const x = exclusao;
                  const nada = !x.filhos.length && !x.deps.length && !x.alocs.length && !x.solic && !x.marcos && !x.ocorr;
                  return (
                    <div className="flex flex-col gap-2 text-sm">
                      {nada ? <p>Esta etapa não tem ligações. Ela será excluída.</p> : <>
                        <p className="text-[#9a5a14] bg-amber/10 border border-amber/25 rounded-lg px-3 py-2">As conexões e dependências desta etapa com outras etapas e PIs serão <strong>desfeitas</strong>. Esta ação não pode ser desfeita.</p>
                        <ul className="list-disc pl-5 flex flex-col gap-0.5">
                          {x.filhos.length > 0 && <li><strong>{x.filhos.length}</strong> item(ns) de dentro também serão excluídos: {x.filhos.map((f) => f.nome).join(", ")}</li>}
                          {x.deps.length > 0 && <li><strong>{x.deps.length}</strong> dependência(s) desfeita(s): {x.deps.map((d) => d.rotulo).join(", ")}</li>}
                          {x.alocs.length > 0 && <li><strong>{x.alocs.length}</strong> alocação(ões) de recurso removida(s)</li>}
                          {x.solic > 0 && <li><strong>{x.solic}</strong> solicitação(ões) de alteração de cronograma removida(s)</li>}
                          {x.marcos > 0 && <li><strong>{x.marcos}</strong> marco(s) de faturamento deixam de apontar para a etapa (não são apagados)</li>}
                          {x.ocorr > 0 && <li><strong>{x.ocorr}</strong> ocorrência(s) deixam de apontar para a etapa (não são apagadas)</li>}
                        </ul>
                      </>}
                    </div>
                  );
                })()}
              </Modal>
            )}
            {periodosAberto && piAtual && <ModalPeriodosCliente pi={piAtual} usuario={usuario} onFechar={() => setPeriodosAberto(false)} onSalvo={recarregarPis} />}
        {depExterna && (
          <ModalDepExterna destino={depExterna} piAtual={piAtual} pis={pis} etapas={etapas.filter((e) => !e.rota_id)}
            jaTem={dependencias.filter((d) => d.etapa_id === depExterna.id).map((d) => d.depende_de_etapa_id)}
            onFechar={() => setDepExterna(null)} onEscolher={async (origemId) => { await criarDependencia(origemId, depExterna.id); setDepExterna(null); }} />
        )}
        {ctxMenu && (
              <div onClick={(e) => e.stopPropagation()} className="absolute bg-white border border-line rounded-lg shadow-lg z-30" style={{ left: ctxMenu.x, top: ctxMenu.y }}>
                <button onClick={() => { removerDependencia(ctxMenu.origemId, ctxMenu.destinoId); setCtxMenu(null); }}
                  className="block w-full text-left px-3 py-2 text-xs text-red hover:bg-red/10">✕ Excluir dependência</button>
              </div>
            )}

            {!piAtual.baseline_definida_em && (
              <div className="text-sm text-[#9a5a14] bg-amber/10 border border-amber/25 rounded-xl px-3.5 py-2.5 mb-3 flex items-start gap-2">
                <Icone nome="alerta" className="w-4 h-4 mt-0.5 shrink-0" />
                Este PI ainda não tem um Cronograma Base salvo — nenhuma alteração está sendo comparada a uma referência.
              </div>
            )}

            <div className="flex flex-col gap-2 relative pl-6" style={{ zIndex: 2 }}>
              {macroEtapas.map((macro) => (
                <div key={macro.id}>
                  <EtapaRow
                    etapa={macro} editavel={editavel} onChange={atualizarEtapa} onDelete={excluirEtapa}
                    deps={depsDe(macro.id)} libera={liberaDe(macro.id)} onDepExterna={() => setDepExterna(macro)} onRemoverDep={(origemId) => removerDependencia(origemId, macro.id)}
                    anchorRef={(el) => { anchorRefs.current[macro.id] = el; }}
                    onCreateDependency={criarDependencia} dragOverId={dragOverId} setDragOverId={setDragOverId}
                    onReordenar={reordenarEtapa} dragOverRowId={dragOverRowId} setDragOverRowId={setDragOverRowId}
                    onToggleArea={toggleArea} recursos={recursos} onToggleRecurso={toggleRecursoNaEtapa} alternativa={rotaNaoValendo} temRotas={temRotas} onToggleComum={toggleComum}
                    alocs={subDe(macro.id).length ? recursosDaMacro(macro.id).map((rid) => ({ recurso_id: rid, etapa_id: macro.id })) : alocsDaEtapa(macro.id)}
                    subs={subDe(macro.id)}
                  />
                  <SubEtapasDropzone macroId={macro.id} editavel={editavel} onDropTornarSub={tornarSubDe}>
                    {subDe(macro.id).map((sub) => (
                      <div key={sub.id} className="flex flex-col">
                      <EtapaRow
                        etapa={sub} editavel={editavel} onChange={atualizarEtapa} onDelete={excluirEtapa}
                        deps={depsDe(sub.id)} libera={liberaDe(sub.id)} onDepExterna={() => setDepExterna(sub)} onRemoverDep={(origemId) => removerDependencia(origemId, sub.id)}
                        anchorRef={(el) => { anchorRefs.current[sub.id] = el; }}
                        onCreateDependency={criarDependencia} dragOverId={dragOverId} setDragOverId={setDragOverId}
                        onReordenar={reordenarEtapa} dragOverRowId={dragOverRowId} setDragOverRowId={setDragOverRowId}
                        onToggleArea={toggleArea} recursos={recursos} onToggleRecurso={toggleRecursoNaEtapa} alternativa={rotaNaoValendo} temRotas={temRotas} onToggleComum={toggleComum}
                        alocs={subDe(sub.id).length ? recursosDaMacro(sub.id).map((rid) => ({ recurso_id: rid, etapa_id: sub.id })) : alocsDaEtapa(sub.id)}
                        subs={subDe(sub.id)} nivel={1}
                      />
                      {(subDe(sub.id).length > 0 || editavel) && (
                        <SubEtapasDropzone macroId={sub.id} editavel={editavel} onDropTornarSub={tornarSubDe} rotulo="solte para virar detalhamento aqui">
                          {subDe(sub.id).map((det) => (
                            <EtapaRow
                              key={det.id} etapa={det} editavel={editavel} onChange={atualizarEtapa} onDelete={excluirEtapa} nivel={2}
                              deps={depsDe(det.id)} libera={liberaDe(det.id)} onDepExterna={() => setDepExterna(det)} onRemoverDep={(origemId) => removerDependencia(origemId, det.id)}
                              anchorRef={(el) => { anchorRefs.current[det.id] = el; }}
                              onCreateDependency={criarDependencia} dragOverId={dragOverId} setDragOverId={setDragOverId}
                              onReordenar={reordenarEtapa} dragOverRowId={dragOverRowId} setDragOverRowId={setDragOverRowId}
                              onToggleArea={toggleArea} recursos={recursos} alocs={alocsDaEtapa(det.id)} onToggleRecurso={toggleRecursoNaEtapa} alternativa={rotaNaoValendo} temRotas={temRotas} onToggleComum={toggleComum}
                            />
                          ))}
                          {editavel && (
                            <button onClick={() => addSubEtapa(sub.id)}
                              className="self-start text-[11px] text-muteddim hover:text-cyan hover:border-cyan hover:bg-cyan/5 border border-dashed border-line rounded-full px-2.5 py-1 transition-colors">
                              + detalhamento em “{sub.nome}”
                            </button>
                          )}
                        </SubEtapasDropzone>
                      )}
                      </div>
                    ))}
                    {editavel && (
                      <button onClick={() => addSubEtapa(macro.id)}
                        className="self-start text-xs text-muted hover:text-cyan hover:border-cyan hover:bg-cyan/5 border border-dashed border-line rounded-full px-3 py-1.5 mt-1 transition-colors">
                        + sub-etapa em “{macro.nome}”
                      </button>
                    )}
                  </SubEtapasDropzone>
                </div>
              ))}
            </div>
          </>
        )}
      </div>
    </div>
    </PainelShell>
  );
}

const LIMITE_NOME_ETAPA = 70;

function SubEtapasDropzone({ macroId, editavel, onDropTornarSub, children, rotulo = "solte para virar sub-etapa aqui" }) {
  const [emCima, setEmCima] = useState(false);
  // o destaque some ao terminar qualquer arraste (mesmo se o drop foi numa linha dentro da área)
  useEffect(() => {
    const limpar = () => setEmCima(false);
    window.addEventListener("drop", limpar); window.addEventListener("dragend", limpar);
    return () => { window.removeEventListener("drop", limpar); window.removeEventListener("dragend", limpar); };
  }, []);
  return (
    <div
      onDragOver={(e) => { if (editavel && e.dataTransfer.types.includes("text/x-reorder-etapa")) { e.preventDefault(); e.stopPropagation(); setEmCima(true); } }}
      onDragLeave={(e) => { if (!e.currentTarget.contains(e.relatedTarget)) setEmCima(false); }}
      onDragEnd={() => setEmCima(false)}
      onDrop={(e) => {
        if (!editavel || !e.dataTransfer.types.includes("text/x-reorder-etapa")) return;
        e.preventDefault(); e.stopPropagation(); setEmCima(false);
        const dragId = e.dataTransfer.getData("text/x-reorder-etapa");
        if (dragId && dragId !== macroId) onDropTornarSub(dragId, macroId);
      }}
      className={`ml-5 border-l-2 pl-2 mt-1 flex flex-col gap-1 rounded-r-lg ${emCima ? "border-cyan bg-cyan/5" : "border-line"}`}
    >
      {children}
      {emCima && <div className="text-xs text-cyan font-semibold py-1">{rotulo}</div>}
    </div>
  );
}

// Campo com valor local: enquanto se digita nada é salvo nem conferido (salvar recarregava o cronograma
// no meio da digitação). Salva ao sair do campo ou com Enter. `aoSair` ajusta o texto final (ex: tirar espaços).
function useCampoLocal(valorExterno, aoSalvar, aoSair) {
  const [valor, setValor] = useState(valorExterno);
  const sujoRef = useRef(false);
  const focadoRef = useRef(false);
  const timeoutRef = useRef(null);
  const atualRef = useRef({});
  atualRef.current = { ...atualRef.current, aoSalvar, aoSair, valorExterno };

  // enquanto o campo está em uso, o valor que volta do banco não sobrescreve o que está sendo digitado
  useEffect(() => {
    if (!sujoRef.current && !focadoRef.current) setValor(valorExterno);
  }, [valorExterno]);

  const salvarAgora = () => {
    clearTimeout(timeoutRef.current);
    const a = atualRef.current;
    if (!sujoRef.current) return;
    sujoRef.current = false;
    const final = a.aoSair ? a.aoSair(a.digitado) : a.digitado;
    setValor(final);
    if (final !== a.valorExterno) a.aoSalvar(final);
  };
  const salvarRef = useRef(salvarAgora);
  salvarRef.current = salvarAgora;
  // ao desmontar (trocar de PI, sair da tela) salva o que ainda não tinha sido salvo
  useEffect(() => () => salvarRef.current(), []);

  const onChangeLocal = (novoValor) => {
    setValor(novoValor);
    sujoRef.current = true;
    atualRef.current.digitado = novoValor;
    // mudou sem o cursor no campo (ex: setinhas do número em alguns navegadores): salva em seguida
    clearTimeout(timeoutRef.current);
    if (!focadoRef.current) timeoutRef.current = setTimeout(() => salvarRef.current(), 600);
  };

  const eventos = {
    onFocus: () => { focadoRef.current = true; },
    onBlur: () => {
      focadoRef.current = false;
      if (sujoRef.current) salvarRef.current(); else setValor(valorExterno);
    },
    onKeyDown: (e) => { if (e.key === "Enter") e.currentTarget.blur(); },
  };

  return [valor, onChangeLocal, eventos];
}
// alertas de prazo da etapa: até 3 antecedências (dias) antes do início ou do término,
// enviados por e-mail às 7h para os recursos alocados (com usuário) e o responsável da etapa
function PainelAlertasEtapa({ etapa, editavel, alocs, recursos, onSalvar }) {
  const atual = etapa.alertas || {};
  const [ref, setRef] = useState(atual.ref === "inicio" ? "inicio" : "fim");
  const [dias, setDias] = useState(() => [0, 1, 2].map((i) => (atual.dias?.[i] ?? "") === "" ? "" : String(atual.dias[i])));
  const lista = dias.map((d) => (d === "" ? null : Number(d))).filter((d) => d !== null && Number.isInteger(d) && d >= 0 && d <= 365);
  const invalido = dias.some((d) => d !== "" && !(Number.isInteger(Number(d)) && Number(d) >= 0 && Number(d) <= 365));
  const previa = datasAlertaEtapa({ ...etapa, alertas: { ref, dias: lista } });
  const destinatarios = [...new Set(alocs.map((a) => recursos.find((r) => r.id === a.recurso_id)).filter((r) => r?.usuario_id).map((r) => r.nome))];
  const semUsuario = alocs.filter((a) => !recursos.find((r) => r.id === a.recurso_id)?.usuario_id).length;
  const hoje = todayISO();
  // salvamento só pelo botão Salvar, no topo do painel (sempre visível, sem rolar)
  const valor = lista.length ? { ref, dias: [...new Set(lista)] } : null;
  const chaveAtual = JSON.stringify(atual.dias?.length ? { ref: atual.ref, dias: atual.dias } : null);
  const alterado = JSON.stringify(valor) !== chaveAtual;
  const [estado, setEstado] = useState(""); // "" | salvando | salvo | erro
  const salvar = async () => {
    if (!editavel || invalido || !alterado) return;
    setEstado("salvando");
    const ok = await onSalvar(valor);
    setEstado(ok ? "salvo" : "erro");
  };
  return (
    <div className="flex flex-col gap-2.5 p-1.5 text-sm">
      <div className="flex items-center justify-between gap-2">
        <span className="font-semibold">Alertas de prazo</span>
        {editavel && (
          <button onClick={salvar} disabled={invalido || !alterado || estado === "salvando"} className="btn btn-primario btn-sm">
            {estado === "salvando" ? <><Spinner /> Salvando...</> : "Salvar"}
          </button>
        )}
      </div>
      {estado === "salvo" && !alterado && <div className="text-xs text-green -mt-1">✓ Alertas salvos.</div>}
      {estado === "erro" && <div className="text-xs text-red -mt-1">Não foi possível salvar — veja o aviso no topo da página.</div>}
      {alterado && !invalido && <div className="text-xs text-amber -mt-1">Alterações ainda não salvas.</div>}
      {invalido && <div className="text-xs text-red -mt-1">Use números de 0 a 365.</div>}
      <label className="block"><span className="text-xs text-muted">Contar a antecedência a partir do</span>
        <select value={ref} disabled={!editavel} onChange={(e) => setRef(e.target.value)} className="input !py-1.5 !text-xs mt-0.5">
          <option value="inicio">Início previsto ({etapa.data_prevista_inicio ? isoParaBR(etapa.data_prevista_inicio) : "sem data"})</option>
          <option value="fim">Término previsto ({etapa.data_prevista_fim ? isoParaBR(etapa.data_prevista_fim) : "sem data"})</option>
        </select>
      </label>
      <div>
        <span className="text-xs text-muted">Avisar quantos dias antes (até 3)</span>
        <div className="flex gap-1.5 mt-0.5">
          {dias.map((d, i) => (
            <div key={i} className="relative flex-1">
              <input type="number" min="0" max="365" value={d} disabled={!editavel} placeholder="—" aria-label={`Alerta ${i + 1}: dias antes`}
                onChange={(e) => setDias((p) => p.map((x, k) => (k === i ? e.target.value : x)))} className="input !py-1.5 !pl-2 !pr-7 !text-xs text-right" />
              <span className="absolute right-2 top-1/2 -translate-y-1/2 text-[10px] text-muted">dias</span>
            </div>
          ))}
        </div>
        <div className="text-[11px] text-muteddim mt-1">0 = no próprio dia.</div>
      </div>
      {previa.length > 0 && (
        <div className="rounded-lg bg-panel px-2.5 py-2 text-xs flex flex-col gap-0.5">
          {previa.map((a) => (
            <div key={a.dias} className={a.data < hoje ? "text-muteddim line-through" : ""}>
              {isoParaBR(a.data)} · {a.dias === 0 ? `no dia do ${a.ref}` : `${a.dias} dia(s) antes do ${a.ref}`}{a.data < hoje ? " (já passou)" : ""}
            </div>
          ))}
        </div>
      )}
      <div className="text-xs text-muted">
        Recebem: {destinatarios.length ? destinatarios.join(", ") : "ninguém alocado com usuário"} + responsável da etapa, se houver.
        {semUsuario > 0 && <span className="block text-amber">{semUsuario} recurso(s) alocado(s) sem usuário vinculado não recebem.</span>}
      </div>
      {editavel && (
        <button onClick={() => { setDias(["", "", ""]); setEstado(""); }} className="btn btn-fantasma btn-sm self-start" disabled={!atual.dias?.length && !lista.length}>
          Limpar alertas <span className="text-muteddim font-normal">(depois clique em Salvar)</span>
        </button>
      )}
    </div>
  );
}
const isoParaBR = (iso) => iso.slice(0, 10).split("-").reverse().join("/");

function EtapaRow({ temRotas = false, onToggleComum, alternativa = false, nivel = 0, subs = [], etapa, editavel, onChange, onDelete, deps, libera = [], onDepExterna, onRemoverDep, anchorRef, onCreateDependency, dragOverId, setDragOverId, onReordenar, dragOverRowId, setDragOverRowId, onToggleArea, recursos, alocs, onToggleRecurso }) {
  const [confirmarExclusao, setConfirmarExclusao] = useState(false);
  const [equipeAberta, setEquipeAberta] = useState(false);
  const [alocAberta, setAlocAberta] = useState(false);
  const isDragOver = dragOverId === etapa.id;
  const isDragOverRow = dragOverRowId?.id === etapa.id;
  const posDrop = isDragOverRow ? dragOverRowId.pos : null;
  // onde o mouse está na linha: metade de cima = antes; de baixo = depois;
  // numa macro, a faixa do meio = dentro (virar sub-etapa dela)
  const posicaoDoMouse = (e) => {
    const r = e.currentTarget.getBoundingClientRect();
    const y = (e.clientY - r.top) / r.height;
    if (nivel < 2 && y > 0.3 && y < 0.7) return "dentro";
    return y < 0.5 ? "antes" : "depois";
  };
  const depsComSobreposicao = deps.filter((d) => d.data_prevista_fim && etapa.data_prevista_inicio && d.data_prevista_fim > etapa.data_prevista_inicio);
  const areas = etapa.areas || [];
  // listas "Equipe" e "Alocação": abrem em primeiro plano (PainelSuspenso), presas ao botão
  const equipeRef = useRef(null);
  const alocRef = useRef(null);
  const fecharEquipe = useCallback(() => setEquipeAberta(false), []);
  const fecharAloc = useCallback(() => setAlocAberta(false), []);
  const [alertaAberto, setAlertaAberto] = useState(false);
  const alertaRef = useRef(null);
  const fecharAlerta = useCallback(() => setAlertaAberto(false), []);
  const qtdAlertas = datasAlertaEtapa(etapa).length;
  // nome em branco não é salvo (a etapa ficaria "invisível"); data apagada vira null (e não "", que o banco recusa)
  // ao sair do campo, tira os espaços das pontas; nome apagado volta ao anterior
  const [nomeLocal, setNomeLocal, eventosNome] = useCampoLocal(etapa.nome, (v) => v.trim() && onChange(etapa.id, { nome: v }), (v) => v.trim() || etapa.nome);
  const [percLocal, setPercLocal, eventosPerc] = useCampoLocal(etapa.percentual || 0, (v) => onChange(etapa.id, { percentual: v }), (v) => Math.max(0, Math.min(100, Number(v) || 0)));
  // responsável: texto livre (ex: "Contric", "WESTROCK / Contric", "João")
  const [respLocal, setRespLocal, eventosResp] = useCampoLocal(etapa.responsavel_texto || "", (v) => onChange(etapa.id, { responsavel_texto: v.trim() ? v : null }), (v) => v.trim());
  // macro com sub-etapas: datas, status e % são o resultado delas (somente leitura)
  const calculada = !!etapa.calculada;
  const datasInvertidas = !calculada && etapa.data_prevista_inicio && etapa.data_prevista_fim && etapa.data_prevista_fim < etapa.data_prevista_inicio;
  const corStatus = STATUS_ETAPA[etapa.status]?.barra || "#93A2B8";
  const [medicaoPercLocal, setMedicaoPercLocal, eventosMedPerc] = useCampoLocal(etapa.medicao_percentual ?? "", (v) => onChange(etapa.id, { medicao_percentual: v === "" ? null : Number(v) }));
  const [medicaoValorLocal, setMedicaoValorLocal, eventosMedValor] = useCampoLocal(etapa.medicao_valor ?? "", (v) => onChange(etapa.id, { medicao_valor: v === "" ? null : Number(v) }));

  return (
    <div
      onDragOver={(e) => {
        if (!editavel || !e.dataTransfer.types.includes("text/x-reorder-etapa")) return;
        e.preventDefault(); e.stopPropagation();
        const pos = posicaoDoMouse(e);
        setDragOverRowId((p) => (p?.id === etapa.id && p.pos === pos ? p : { id: etapa.id, pos }));
      }}
      onDragLeave={(e) => { if (!e.currentTarget.contains(e.relatedTarget)) setDragOverRowId((p) => (p?.id === etapa.id ? null : p)); }}
      onDrop={(e) => {
        if (!e.dataTransfer.types.includes("text/x-reorder-etapa")) return;
        e.preventDefault(); e.stopPropagation(); // não deixa o drop "vazar" para a área de sub-etapas
        const origemId = e.dataTransfer.getData("text/x-reorder-etapa");
        const pos = posicaoDoMouse(e);
        setDragOverRowId(null);
        if (origemId && origemId !== etapa.id && editavel) onReordenar(origemId, etapa.id, pos);
      }}
      className={`flex flex-wrap items-center gap-2 p-2.5 rounded-xl relative border border-l-4 transition-colors ${posDrop === "dentro" ? "bg-cyan/10 outline outline-2 outline-cyan" : "bg-white hover:shadow-sm"} ${nivel === 2 ? "border-line/60 !p-2 bg-panel/40" : etapa.parent_etapa_id ? "border-line/70" : "border-line"}`}
      style={{ borderLeftColor: corStatus }}
    >
      {/* indicador de onde a etapa vai cair */}
      {(posDrop === "antes" || posDrop === "depois") && (
        <div className={`absolute left-0 right-0 h-1 bg-cyan rounded-full pointer-events-none z-10 ${posDrop === "antes" ? "-top-1.5" : "-bottom-1.5"}`}>
          <span className="absolute -left-1 -top-1 w-3 h-3 rounded-full bg-cyan" />
        </div>
      )}
      {posDrop === "dentro" && (
        <span className="absolute right-2 -top-2.5 z-10 text-[11px] font-semibold bg-cyan text-white rounded-full px-2 py-0.5 pointer-events-none">{nivel === 1 ? "virar detalhamento" : "virar sub-etapa"}</span>
      )}
      {editavel && (
        <div draggable onDragStart={(e) => { e.dataTransfer.setData("text/x-reorder-etapa", etapa.id); e.dataTransfer.effectAllowed = "move"; }}
          onDragEnd={() => setDragOverRowId(null)}
          title="Arraste para reordenar" className="w-5 h-7 flex items-center justify-center text-muteddim hover:text-textmain cursor-grab text-sm select-none rounded hover:bg-panel">⋮⋮</div>
      )}
      <div
        ref={anchorRef} draggable={editavel}
        onDragStart={(e) => { e.dataTransfer.setData("text/x-dependency-origin", etapa.id); e.dataTransfer.effectAllowed = "link"; }}
        onDragOver={(e) => { if (e.dataTransfer.types.includes("text/x-dependency-origin")) { e.preventDefault(); setDragOverId(etapa.id); } }}
        onDragLeave={() => setDragOverId((p) => (p === etapa.id ? null : p))}
        onDrop={(e) => {
          if (!e.dataTransfer.types.includes("text/x-dependency-origin")) return;
          e.preventDefault();
          const origemId = e.dataTransfer.getData("text/x-dependency-origin");
          setDragOverId(null);
          if (origemId && origemId !== etapa.id) onCreateDependency(origemId, etapa.id);
        }}
        title="Arraste até outra etapa para criar dependência"
        style={{ width: isDragOver ? 14 : 10, height: isDragOver ? 14 : 10, transition: "width .1s, height .1s" }}
        className={`rounded-full shrink-0 cursor-grab ${isDragOver ? "bg-green" : "bg-cyan"}`}
      />
      {/* nome limitado a 70 caracteres (cabe completo no PDF, no Excel e no Cronograma) */}
      <div className="relative flex-1 min-w-[160px]">
        <input value={nomeLocal} maxLength={LIMITE_NOME_ETAPA} disabled={!editavel} onChange={(e) => setNomeLocal(e.target.value.slice(0, LIMITE_NOME_ETAPA))} {...eventosNome} aria-label="Nome da etapa"
          title={nomeLocal} className={`input !py-1.5 w-full pr-12 font-head font-semibold disabled:!bg-transparent disabled:!border-transparent disabled:!text-textmain ${nivel === 2 ? "!font-normal !text-sm" : etapa.parent_etapa_id ? "!font-medium" : ""} ${String(nomeLocal).length > LIMITE_NOME_ETAPA ? "!border-amber" : ""}`} />
        {editavel && String(nomeLocal).length >= LIMITE_NOME_ETAPA - 15 && (
          <span className={`absolute right-2 top-1/2 -translate-y-1/2 text-[10px] font-mono pointer-events-none ${String(nomeLocal).length >= LIMITE_NOME_ETAPA ? "text-amber font-bold" : "text-muteddim"}`}>
            {String(nomeLocal).length}/{LIMITE_NOME_ETAPA}
          </span>
        )}
      </div>
      <input value={respLocal} disabled={!editavel} onChange={(e) => setRespLocal(e.target.value)} {...eventosResp} aria-label="Responsável"
        placeholder="Responsável" title="Responsável pela etapa (texto livre)" list="sugestoes-responsavel"
        className="input !py-1.5 !w-40 !text-xs disabled:!bg-transparent disabled:!border-transparent" />

      <div className="flex flex-col gap-0.5">
        <CampoPeriodo inicio={etapa.data_prevista_inicio || ""} fim={etapa.data_prevista_fim || ""} disabled={!editavel || calculada} title={calculada ? "Calculado pelos itens de dentro" : undefined}
          onMudar={(p) => onChange(etapa.id, { ...("inicio" in p ? { data_prevista_inicio: p.inicio || null } : {}), ...("fim" in p ? { data_prevista_fim: p.fim || null } : {}) })} />
        {/* horário: direto na sub-etapa ou no detalhamento; com itens dentro, vem deles (só leitura) */}
        {calculada && (etapa.hora_inicio || etapa.hora_fim) && (
          <div className="text-[11px] text-muted" title="Horário calculado pelos itens de dentro">{String(etapa.hora_inicio || "?").slice(0, 5)} às {String(etapa.hora_fim || "?").slice(0, 5)} · {nivel === 1 ? "pelos detalhamentos" : "pelas sub-etapas"}</div>
        )}
        {!calculada && (nivel >= 1 || etapa.hora_inicio || etapa.hora_fim) && (
          <div className="flex gap-1 items-center" title="Horário de início e de finalização (opcional)">
            <CampoHora valor={etapa.hora_inicio} disabled={!editavel} rotulo="Hora de início"
              onSalvar={(v) => onChange(etapa.id, { hora_inicio: v || null })} className="!w-[62px] !py-1 !px-2 !text-xs" />
            <span className="text-[11px] text-muteddim">às</span>
            <CampoHora valor={etapa.hora_fim} disabled={!editavel} rotulo="Hora de finalização"
              onSalvar={(v) => onChange(etapa.id, { hora_fim: v || null })}
              className={`!w-[62px] !py-1 !px-2 !text-xs ${etapa.hora_inicio && etapa.hora_fim && etapa.data_prevista_inicio === etapa.data_prevista_fim && String(etapa.hora_fim) < String(etapa.hora_inicio) ? "!border-red" : ""}`} />
          </div>
        )}
        {etapa.datasInvalidas && <div className="text-[11px] text-red" title={Object.values(etapa.datasInvalidas).join(", ")}>⚠ havia uma data inválida salva ({Object.values(etapa.datasInvalidas).join(", ")}) — digite a data de novo</div>}
        {calculada ? <SomaDiasSubs subs={subs} /> : <ResumoDiasPeriodo dataInicio={etapa.data_prevista_inicio} dataFim={etapa.data_prevista_fim} />}
        {datasInvertidas && <div className="text-[11px] text-red">⚠ término antes do início</div>}
        {depsComSobreposicao.length > 0 && <div className="text-[11px] text-red">⚠ sobreposição de datas com dependência</div>}
      </div>

      <select value={etapa.status} disabled={!editavel || calculada} onChange={(e) => onChange(etapa.id, { status: e.target.value })} aria-label="Status" title={calculada ? "Calculado pelas sub-etapas" : undefined}
        className="input !w-auto !py-1.5 !px-2 !text-xs font-semibold" style={{ color: corStatus }}>
        {STATUS.map(([v, l]) => <option key={v} value={v}>{l}</option>)}
      </select>
      {calculada && <span className="selo bg-navy text-white" title="Datas, status e % calculados a partir das sub-etapas">Σ {etapa.percentual || 0}% · {nivel === 1 ? "pelos detalhamentos" : "pelas sub-etapas"}</span>}
      {!calculada && etapa.status === "em_andamento" && (
        <div className="relative">
          <input type="number" min="0" max="100" value={percLocal} disabled={!editavel} aria-label="Percentual concluído"
            onChange={(e) => setPercLocal(e.target.value)} {...eventosPerc}
            className="input !w-20 !py-1.5 !pl-2 !pr-6 !text-xs text-right" />
          <span className="absolute right-2 top-1/2 -translate-y-1/2 text-[11px] text-muted">%</span>
        </div>
      )}

      <div className="relative" ref={equipeRef}>
        <button onClick={() => { setEquipeAberta((v) => !v); setAlocAberta(false); }} aria-expanded={equipeAberta}
          className={`btn btn-sm !px-2.5 border ${areas.length ? "border-cyan/40 text-cyan bg-cyan/5" : "border-line text-muted bg-white"}`}>
          Equipe{areas.length > 0 ? ` (${areas.length})` : ""} ▾
        </button>
        <PainelSuspenso ancoraRef={equipeRef} aberto={equipeAberta} onFechar={fecharEquipe} largura={240}>
            {subs.length > 0 && <div className="text-[11px] text-muted px-2 pb-1.5 mb-1 border-b border-line">Vale para as {subs.length} sub-etapas desta macro (cada sub pode ter equipes a mais).</div>}
            {[...AREAS].sort((x, y) => x.localeCompare(y, "pt-BR")).map((a) => (
              <label key={a} className="flex items-center gap-2 px-2 py-1.5 text-sm cursor-pointer rounded-lg hover:bg-panel">
                <input type="checkbox" className="accent-cyan" checked={areas.includes(a)} disabled={!editavel} onChange={() => onToggleArea(etapa, a)} />
                {a}
              </label>
            ))}
        </PainelSuspenso>
      </div>

      {!alternativa && <div className="relative" ref={alocRef}>
        <button onClick={() => { setAlocAberta((v) => !v); setEquipeAberta(false); }} aria-expanded={alocAberta}
          className={`btn btn-sm !px-2.5 border ${alocs.length ? "border-cyan/40 text-cyan bg-cyan/5" : "border-line text-muted bg-white"}`}>
          Alocação{alocs.length > 0 ? ` (${new Set(alocs.map((a) => a.recurso_id)).size})` : ""} ▾
        </button>
        <PainelSuspenso ancoraRef={alocRef} aberto={alocAberta} onFechar={fecharAloc} largura={272}>
            {subs.length > 0 && <div className="text-[11px] text-muted px-2 pb-1.5 mb-1 border-b border-line">Aloca em todas as {subs.length} sub-etapas (com o período de cada uma). Marcado = alocado em todas.</div>}
            {recursos.length === 0 && <div className="text-sm text-muteddim px-2 py-1.5">Nenhum recurso cadastrado.</div>}
            {recursos.filter((r) => r.ativo !== false || alocs.some((a) => a.recurso_id === r.id)).sort((x, y) => String(x.nome || "").localeCompare(String(y.nome || ""), "pt-BR")).map((r) => (
              <label key={r.id} className={`flex items-center gap-2 px-2 py-1.5 text-sm cursor-pointer rounded-lg hover:bg-panel ${r.ativo === false ? "opacity-60" : ""}`}>
                <input type="checkbox" className="accent-cyan" checked={alocs.some((a) => a.recurso_id === r.id)} disabled={!editavel} onChange={() => onToggleRecurso(etapa, r.id)} />
                <span className="truncate">{r.nome}{r.ativo === false ? " (desabilitado)" : ""}</span>
              </label>
            ))}
        </PainelSuspenso>
      </div>}

      {!alternativa && <div className="relative" ref={alertaRef}>
        <button onClick={() => { setAlertaAberto((v) => !v); setEquipeAberta(false); setAlocAberta(false); }} aria-expanded={alertaAberto}
          title={qtdAlertas ? `Alertas: ${datasAlertaEtapa(etapa).map((a) => `${a.dias}d antes do ${a.ref}`).join(", ")}` : "Programar alertas de prazo por e-mail"}
          className={`btn btn-sm !px-2.5 border ${qtdAlertas ? "!bg-[#E8590C] !border-[#E8590C] !text-white font-bold shadow-sm" : "border-line text-muted bg-white"}`}>
          <Icone nome="sino" className="w-3.5 h-3.5" />{qtdAlertas ? ` ${qtdAlertas}` : ""} ▾
        </button>
        <PainelSuspenso ancoraRef={alertaRef} aberto={alertaAberto} onFechar={fecharAlerta} largura={320} alturaMax={560}>
          <PainelAlertasEtapa etapa={etapa} editavel={editavel} alocs={alocs} recursos={recursos}
            onSalvar={(alertas) => onChange(etapa.id, { alertas })} />
        </PainelSuspenso>
      </div>}

      {temRotas && (
        <label title="Etapa comum entre as rotas: status e % ficam iguais nas etapas de mesmo nome das outras rotas (inclusive quando o avanço vem do RDO)"
          className={`flex items-center gap-1.5 text-xs cursor-pointer whitespace-nowrap px-2 py-1.5 rounded-lg border ${etapa.comum_rotas ? "border-navy/40 text-navy bg-navy/5 font-semibold" : "border-line text-muted bg-white"}`}>
          <input type="checkbox" className="accent-navy" checked={!!etapa.comum_rotas} disabled={!editavel} onChange={() => onToggleComum?.(etapa)} /> Comum
        </label>
      )}
      {nivel < 2 && <div className="flex items-center gap-1.5">
        <label className={`flex items-center gap-1.5 text-xs cursor-pointer whitespace-nowrap px-2 py-1.5 rounded-lg border ${etapa.medicao ? "border-[#8E5CD9]/40 text-[#8E5CD9] bg-[#8E5CD9]/5" : "border-line text-muted bg-white"}`}>
          <input type="checkbox" className="accent-[#8E5CD9]" checked={!!etapa.medicao} disabled={!editavel} onChange={(e) => onChange(etapa.id, { medicao: e.target.checked })} />
          Medição
        </label>
        {etapa.medicao && (
          <>
            <input type="number" min="0" max="100" placeholder="%" value={medicaoPercLocal} disabled={!editavel}
              onChange={(e) => setMedicaoPercLocal(e.target.value)} {...eventosMedPerc}
              className="input !w-16 !py-1.5 !px-2 !text-xs" title="Percentual medido" />
            <input type="number" step="0.01" placeholder="R$" value={medicaoValorLocal} disabled={!editavel}
              onChange={(e) => setMedicaoValorLocal(e.target.value)} {...eventosMedValor}
              className="input !w-28 !py-1.5 !px-2 !text-xs" title="Valor medido (R$)" />
          </>
        )}
      </div>}

      {(deps.length > 0 || libera.length > 0 || editavel) && (
        <div className="flex flex-wrap gap-1 w-full sm:w-auto items-center">
          {deps.length > 0 && <span className="text-[11px] text-muteddim self-center">depende de:</span>}
          {deps.map((d) => (
            <span key={d.id} title={d.externo ? "Etapa de outro PI" : undefined} className={`inline-flex items-center gap-1 text-[11px] rounded-full pl-2 pr-1 py-0.5 border ${d.externo ? "bg-navy/5 text-navy border-navy/25" : "bg-cyan/5 text-cyan border-cyan/25"}`}>
              {d.nome}
              {editavel && <button onClick={() => onRemoverDep(d.id)} className="w-4 h-4 rounded-full hover:bg-red/10 hover:text-red flex items-center justify-center" aria-label={`Remover dependência de ${d.nome}`}>✕</button>}
            </span>
          ))}
          {libera.length > 0 && <span className="text-[11px] text-muteddim self-center ml-1">libera:</span>}
          {libera.map((d) => (
            <span key={d.id} title="Etapa de outro PI que depende desta" className="inline-flex items-center text-[11px] rounded-full px-2 py-0.5 border bg-amber/5 text-amber border-amber/30">{d.nome}</span>
          ))}
          {editavel && onDepExterna && (
            <button onClick={onDepExterna} className="text-[11px] text-muted hover:text-cyan rounded-full border border-dashed border-line px-2 py-0.5" title="Fazer esta etapa depender de uma etapa de outro PI (obra do contrato ou não)">+ depende de outro PI</button>
          )}
        </div>
      )}

      {editavel && (
        confirmarExclusao ? (
          <div className="flex gap-1 ml-auto animar-fade">
            <button onClick={() => { setConfirmarExclusao(false); onDelete(etapa.id); }} className="btn btn-perigo btn-sm">Excluir</button>
            <button onClick={() => setConfirmarExclusao(false)} className="btn btn-fantasma btn-sm">Cancelar</button>
          </div>
        ) : (
          <button onClick={() => onDelete(etapa.id)} className="ml-auto p-1.5 rounded-lg text-muteddim hover:text-red hover:bg-red/5" title="Excluir etapa" aria-label="Excluir etapa">
            <Icone nome="lixo" className="w-4 h-4" />
          </button>
        )
      )}
    </div>
  );
}

// Exclusão completa do PI (Master): duas confirmações; a segunda avisa que é irreversível
// e pede para digitar o número do PI.
function ExcluirPiModal({ pi, onFechar, onExcluido }) {
  const [passo, setPasso] = useState(1);
  const [digitado, setDigitado] = useState("");
  const [excluindo, setExcluindo] = useState(false);
  const [erro, setErro] = useState("");
  const confere = digitado.trim() === pi.codigo;

  const excluir = async () => {
    setExcluindo(true); setErro("");
    const { ok, json } = await chamarApi("/api/excluir-pi", { piId: pi.id, confirmacao: digitado.trim() });
    setExcluindo(false);
    if (!ok) { setErro(json.error || "Não foi possível excluir."); return; }
    onExcluido();
  };

  return (
    <Modal titulo={passo === 1 ? "Excluir PI" : "Confirmação final"} onFechar={() => !excluindo && onFechar()} largura="max-w-md"
      rodape={passo === 1 ? <>
        <button onClick={onFechar} className="btn btn-fantasma">Cancelar</button>
        <button onClick={() => setPasso(2)} className="btn btn-perigo">Sim, quero excluir</button>
      </> : <>
        <button onClick={onFechar} disabled={excluindo} className="btn btn-fantasma">Cancelar</button>
        <button onClick={excluir} disabled={!confere || excluindo} className="btn btn-perigo">
          {excluindo ? <><Spinner /> Excluindo...</> : "Apagar tudo definitivamente"}
        </button>
      </>}>
      {passo === 1 ? (
        <p className="text-sm">Tem certeza que deseja excluir o PI <strong className="font-mono text-cyan">{pi.codigo}</strong> — {pi.cliente}{pi.projeto ? ` · ${pi.projeto}` : ""}?</p>
      ) : (
        <div className="flex flex-col gap-3 text-sm">
          <div className="rounded-xl border border-red/40 bg-red/5 text-red p-3.5">
            <strong>Atenção: esta ação é IRREVERSÍVEL.</strong> Serão apagados definitivamente o PI e <strong>tudo</strong> o que está associado a ele:
            cronograma e etapas, alocações de recursos, RDOs, ocorrências, lançamentos de horas, orçamento, materiais, acessos de clientes e todos os documentos e PDFs.
          </div>
          <label className="block">
            <span className="rotulo">Para confirmar, digite o número do PI: <strong className="font-mono">{pi.codigo}</strong></span>
            <input value={digitado} onChange={(e) => setDigitado(e.target.value)} className="input font-mono" autoFocus autoComplete="off" />
          </label>
          {erro && <div className="text-red">{erro}</div>}
        </div>
      )}
    </Modal>
  );
}

// ---------------- Assistente de IA: montar/alterar o cronograma por texto ou voz ----------------
// 1) a pessoa fala ou escreve; 2) a IA devolve as ações; 3) prévia com caixas para marcar;
// 4) "Aplicar" grava pelo próprio usuário (mesmas permissões e regras de sempre).
const ROTULO_ACAO = { criar_etapa: ["Criar", "bg-green/10 text-green"], alterar_etapa: ["Alterar", "bg-cyan/10 text-cyan"], excluir_etapa: ["Excluir", "bg-red/10 text-red"], criar_dependencia: ["Dependência", "bg-[#8E5CD9]/10 text-[#8E5CD9]"] };
function AssistenteIA({ pi, etapas, usuario, recursos = [], alocacoes = [], onFechar, onAplicado }) {
  const { avisar } = useToast();
  const [texto, setTexto] = useState("");
  const [ouvindo, setOuvindo] = useState(false);
  const [carregando, setCarregando] = useState(false);
  const [aplicando, setAplicando] = useState(false);
  const [resultado, setResultado] = useState(null);
  const [marcadas, setMarcadas] = useState([]);
  const [erro, setErro] = useState("");
  const recRef = useRef(null);
  const querOuvirRef = useRef(false); // o navegador encerra a escuta após pausas: religa até a pessoa clicar para parar
  const SR = typeof window !== "undefined" ? (window.SpeechRecognition || window.webkitSpeechRecognition) : null;
  useEffect(() => () => { querOuvirRef.current = false; recRef.current?.stop(); }, []);

  const ouvir = () => {
    if (!SR) { setErro("Este navegador não tem reconhecimento de voz. Use o Chrome ou o Edge, ou digite o pedido."); return; }
    if (ouvindo) { querOuvirRef.current = false; recRef.current?.stop(); setOuvindo(false); return; }
    const rec = new SR();
    rec.lang = "pt-BR"; rec.continuous = true; rec.interimResults = false;
    rec.onresult = (ev) => {
      let novo = "";
      for (let i = ev.resultIndex; i < ev.results.length; i++) if (ev.results[i].isFinal) novo += ev.results[i][0].transcript;
      if (novo) setTexto((t) => `${t}${t && !t.endsWith(" ") ? " " : ""}${novo.trim()}`);
    };
    rec.onerror = (ev) => {
      if (ev.error === "no-speech" || ev.error === "aborted") return; // pausa longa: o onend religa
      querOuvirRef.current = false; setOuvindo(false);
      setErro(ev.error === "not-allowed" ? "Permita o uso do microfone no navegador." : `Microfone: ${ev.error}`);
    };
    rec.onend = () => {
      if (querOuvirRef.current) { try { rec.start(); } catch { setOuvindo(false); querOuvirRef.current = false; } } // continua ouvindo
      else setOuvindo(false);
    };
    recRef.current = rec; querOuvirRef.current = true; setErro(""); setOuvindo(true); rec.start();
  };

  const interpretar = async () => {
    querOuvirRef.current = false; recRef.current?.stop(); setOuvindo(false);
    if (!texto.trim()) return;
    setCarregando(true); setErro(""); setResultado(null);
    const { ok, json } = await chamarApi("/api/ia", { piId: pi.id, texto });
    setCarregando(false);
    // sem mensagem do servidor = tempo esgotado (a hospedagem corta em 60 s): pedido grande demais
    if (!ok) { setErro(json.error || "A IA demorou demais para responder — o pedido ficou grande. Divida em partes (ex.: uma macro-etapa por vez) e tente de novo."); return; }
    setResultado(json); setMarcadas((json.acoes || []).map((_, i) => i));
  };

  const nomeDe = (ref, criadas = {}) => etapas.find((e) => e.id === ref)?.nome || (resultado?.acoes || []).find((a) => a.tipo === "criar_etapa" && a.ref === ref)?.nome || criadas[ref] || ref;
  const detalhe = (a) => [
    a.pai_ref && a.tipo === "criar_etapa" ? `dentro de "${nomeDe(a.pai_ref)}"` : "",
    a.inicio || a.fim ? `${a.inicio ? isoParaBR(a.inicio) : "…"} a ${a.fim ? isoParaBR(a.fim) : "…"}` : "",
    a.status ? STATUS_ETAPA[a.status]?.rotulo : "", a.percentual >= 0 ? `${a.percentual}%` : "",
    a.responsavel ? `resp.: ${a.responsavel}` : "", a.depende_de_ref ? `depende de "${nomeDe(a.depende_de_ref)}"` : "",
    a.equipes_modo && a.equipes?.length ? `equipes ${({ definir: "=", adicionar: "+", remover: "−" })[a.equipes_modo]} ${a.equipes.join(", ")}` : "",
    a.alocar_recursos?.length ? `alocar: ${a.alocar_recursos.map(nomeRecurso).join(", ")}` : "",
    a.desalocar_recursos?.length ? `desalocar: ${a.desalocar_recursos.map(nomeRecurso).join(", ")}` : "",
    a.alertas_ref === "remover" ? "remover alertas" : a.alertas_ref && a.alertas_dias?.length ? `alertas ${a.alertas_dias.join(", ")} dia(s) antes do ${a.alertas_ref === "inicio" ? "início" : "término"}` : "",
    a.medicao === "nao" ? "sem medição" : a.medicao === "sim" || a.medicao_percentual >= 0 || a.medicao_valor >= 0 ? `medição${a.medicao_percentual >= 0 ? ` ${a.medicao_percentual}%` : ""}${a.medicao_valor >= 0 ? ` · R$ ${Number(a.medicao_valor).toLocaleString("pt-BR")}` : ""}` : "",
  ].filter(Boolean).join(" · ");
  const nomeRecurso = (id) => recursos.find((r) => r.id === id)?.nome || "recurso?";

  const aplicar = async () => {
    const acoes = (resultado?.acoes || []).filter((_, i) => marcadas.includes(i));
    if (!acoes.length) return;
    setAplicando(true); setErro("");
    const mapa = {}; // ref → id real (etapas novas)
    const idDe = (ref) => (ref ? mapa[ref] || (etapas.some((e) => e.id === ref) ? ref : null) : null);
    const temSubs = (id) => etapas.some((e) => e.parent_etapa_id === id) || Object.values(mapa).length && acoes.some((a) => a.tipo === "criar_etapa" && idDe(a.pai_ref) === id);
    let feitas = 0; const falhas = [];
    const campos = (a, nova) => {
      const p = {};
      if (a.nome && (nova || a.tipo === "alterar_etapa")) p.nome = a.nome;
      if (a.inicio) p.data_prevista_inicio = a.inicio;
      if (a.fim) p.data_prevista_fim = a.fim;
      if (a.status) p.status = a.status;
      if (a.percentual >= 0) p.percentual = Math.min(100, a.percentual);
      if (a.responsavel) p.responsavel_texto = a.responsavel;
      // medição
      if (a.medicao === "sim" || a.medicao_percentual >= 0 || a.medicao_valor >= 0) p.medicao = a.medicao !== "nao";
      if (a.medicao === "nao") p.medicao = false;
      if (a.medicao_percentual >= 0) p.medicao_percentual = Math.min(100, a.medicao_percentual);
      if (a.medicao_valor >= 0) p.medicao_valor = a.medicao_valor;
      // alertas de prazo
      if (a.alertas_ref === "remover") p.alertas = null;
      else if (a.alertas_ref && a.alertas_dias?.length) p.alertas = { ref: a.alertas_ref, dias: [...new Set(a.alertas_dias.filter((d) => d >= 0 && d <= 365))].slice(0, 3) };
      return p;
    };
    // equipes: definir / adicionar / remover sobre as atuais (só nomes cadastrados)
    const novasAreas = (a, atuais = []) => {
      const validas = (a.equipes || []).filter((x) => AREAS.includes(x));
      if (!a.equipes_modo || !validas.length) return null;
      if (a.equipes_modo === "definir") return validas;
      if (a.equipes_modo === "adicionar") return [...new Set([...atuais, ...validas])];
      return atuais.filter((x) => !validas.includes(x));
    };
    // alocação: igual ao Cronograma (período da etapa, 100% do dia); desalocar tira todos os períodos
    const alocar = async (etapaId, ini, fim, a) => {
      const ja = new Set(alocacoes.filter((x) => x.etapa_id === etapaId).map((x) => x.recurso_id));
      const novos = (a.alocar_recursos || []).filter((rid) => recursos.some((r) => r.id === rid) && !ja.has(rid));
      if (novos.length) {
        const linhas = novos.map((rid) => ({ recurso_id: rid, pi_id: pi.id, etapa_id: etapaId, modo: "periodo_percentual", periodo_inicio: ini || todayISO(), periodo_fim: fim || ini || todayISO(), percentual: 100 }));
        const { error } = await supabase.from("alocacoes_recurso").insert(linhas); if (error) throw error;
        avisarAlocacao("criada", linhas);
      }
      const tirar = (a.desalocar_recursos || []).filter((rid) => ja.has(rid));
      if (tirar.length) {
        const linhas = alocacoes.filter((x) => x.etapa_id === etapaId && tirar.includes(x.recurso_id));
        const { error } = await supabase.from("alocacoes_recurso").delete().in("id", linhas.map((x) => x.id)); if (error) throw error;
        avisarAlocacao("removida", linhas);
      }
    };
    for (const a of acoes) {
      try {
        if (a.tipo === "criar_etapa") {
          const pai = idDe(a.pai_ref);
          const irmas = etapas.filter((e) => (e.parent_etapa_id || null) === (pai || null));
          const ordem = (irmas.length ? Math.max(...irmas.map((e) => e.ordem ?? 0)) + 1 : 0) + feitas;
          const ini = a.inicio || todayISO();
          const { data, error } = await supabase.from("etapas").insert({
            pi_id: pi.id, parent_etapa_id: pai, tipo: "campo", ordem, nome: a.nome || "Nova etapa",
            data_prevista_inicio: ini, data_prevista_fim: a.fim || ini, status: a.status || "nao_iniciada", percentual: a.percentual >= 0 ? a.percentual : 0,
            ...(a.responsavel ? { responsavel_texto: a.responsavel } : {}),
            ...(() => { const c = campos(a, true); const extra = {}; ["medicao", "medicao_percentual", "medicao_valor", "alertas"].forEach((k) => { if (k in c) extra[k] = c[k]; }); return extra; })(),
            // sub-etapa nova herda as equipes da macro
            ...((() => { const paiE = etapas.find((e) => e.id === pai); const ar = [...new Set([...(paiE?.areas || []), ...(novasAreas(a, []) || [])])]; return ar.length ? { areas: ar } : {}; })()),
          }).select("id").single();
          if (error) throw error;
          mapa[a.ref] = data.id;
          // ... e os recursos alocados em todas as subs da macro
          const subsPai = pai ? etapas.filter((e) => e.parent_etapa_id === pai) : [];
          const herdados = subsPai.length ? recursos.filter((r) => subsPai.every((s) => alocacoes.some((x) => x.etapa_id === s.id && x.recurso_id === r.id))).map((r) => r.id) : [];
          await alocar(data.id, ini, a.fim || ini, { ...a, alocar_recursos: [...new Set([...(a.alocar_recursos || []), ...herdados])] });
          const dep = idDe(a.depende_de_ref);
          if (dep) await supabase.from("etapa_dependencias").insert({ etapa_id: data.id, depende_de_etapa_id: dep });
        } else if (a.tipo === "alterar_etapa") {
          const id = idDe(a.ref); if (!id) throw new Error("etapa não encontrada");
          const p = campos(a, false);
          if (temSubs(id)) { delete p.data_prevista_inicio; delete p.data_prevista_fim; delete p.status; delete p.percentual; } // macro calculada
          const atual = etapas.find((e) => e.id === id);
          const areas = novasAreas(a, atual?.areas || []); if (areas) p.areas = areas;
          if (Object.keys(p).length) { const { error } = await supabase.from("etapas").update(p).eq("id", id); if (error) throw error; }
          // macro com sub-etapas: equipes e alocações valem para todas as subs (mantendo os extras de cada sub)
          const subsDa = atual && !atual.parent_etapa_id ? etapas.filter((e) => e.parent_etapa_id === id) : [];
          if (subsDa.length) {
            for (const s of subsDa) {
              if (areas) {
                const extras = (s.areas || []).filter((x) => !(atual.areas || []).includes(x));
                await supabase.from("etapas").update({ areas: [...new Set([...extras, ...areas])] }).eq("id", s.id);
              }
              await alocar(s.id, s.data_prevista_inicio, s.data_prevista_fim, a);
            }
          } else await alocar(id, p.data_prevista_inicio || atual?.data_prevista_inicio, p.data_prevista_fim || atual?.data_prevista_fim, a);
          const dep = idDe(a.depende_de_ref);
          if (dep && dep !== id) await supabase.from("etapa_dependencias").insert({ etapa_id: id, depende_de_etapa_id: dep });
        } else if (a.tipo === "excluir_etapa") {
          const id = idDe(a.ref); if (!id) throw new Error("etapa não encontrada");
          const { error } = await supabase.from("etapas").delete().eq("id", id); if (error) throw error;
        } else if (a.tipo === "criar_dependencia") {
          const id = idDe(a.ref), dep = idDe(a.depende_de_ref);
          if (!id || !dep || id === dep) throw new Error("etapas da dependência não encontradas");
          const { error } = await supabase.from("etapa_dependencias").insert({ etapa_id: id, depende_de_etapa_id: dep }); if (error) throw error;
        }
        feitas++;
      } catch (e) { falhas.push(`${ROTULO_ACAO[a.tipo]?.[0]} "${a.nome || nomeDe(a.ref, mapa)}": ${e.message}`); }
    }
    await registrarLog(usuario, "Aplicou alterações do assistente de IA", `${pi.codigo} — ${feitas} de ${acoes.length} ação(ões)${falhas.length ? ` · falhas: ${falhas.join("; ")}` : ""}`);
    setAplicando(false);
    onAplicado();
    if (falhas.length) { setErro(`${feitas} ação(ões) aplicada(s). Não foi possível: ${falhas.join(" · ")}`); return; }
    avisar(`${feitas} alteração(ões) aplicada(s) no cronograma.`);
    onFechar();
  };

  return (
    <Modal titulo={`Assistente de IA — ${pi.codigo}`} onFechar={() => !aplicando && onFechar()} largura="max-w-2xl" confirmarAoFechar={!!texto && !resultado}
      rodape={resultado?.acoes?.length ? <>
        <button onClick={() => setResultado(null)} disabled={aplicando} className="btn btn-fantasma">Refazer pedido</button>
        <button onClick={aplicar} disabled={aplicando || !marcadas.length} className="btn btn-sucesso">{aplicando ? <><Spinner /> Aplicando...</> : `Aplicar ${marcadas.length} alteração(ões)`}</button>
      </> : <>
        <button onClick={onFechar} className="btn btn-fantasma">Fechar</button>
        <button onClick={interpretar} disabled={carregando || !texto.trim()} className="btn btn-primario">{carregando ? <><Spinner /> Interpretando...</> : "Interpretar pedido"}</button>
      </>}>
      <div className="flex flex-col gap-3">
        {!resultado && <>
          <div className="text-sm text-muted">Fale ou escreva o que quer fazer. Exemplos: <em>"Cria a macro Elétrica com levantamento de 3 dias a partir de 3/11 e projeto executivo de 9 dias depois dele, responsável Contric"</em> · <em>"Atrasa o comissionamento em 4 dias e empurra o startup"</em> · <em>"Marca o levantamento inicial como concluído"</em>.</div>
          <div className="relative">
            <textarea value={texto} onChange={(e) => setTexto(e.target.value.slice(0, 20000))} rows={8} className="input pr-14" placeholder="Seu pedido..." autoFocus />
            <button type="button" onClick={ouvir} aria-label={ouvindo ? "Parar de ouvir" : "Ditar por voz"} title={ouvindo ? "Parar" : "Ditar por voz"}
              className={`absolute right-2 top-2 w-10 h-10 rounded-full flex items-center justify-center ${ouvindo ? "bg-red text-white animate-pulse" : "bg-cyan/10 text-cyan hover:bg-cyan/20"}`}>
              <svg viewBox="0 0 24 24" className="w-5 h-5" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden="true"><rect x="9" y="3" width="6" height="11" rx="3" /><path d="M5 11a7 7 0 0 0 14 0M12 18v3" /></svg>
            </button>
          </div>
          {ouvindo && <div className="text-xs text-red font-semibold">Ouvindo... pode fazer pausas; o microfone continua ligado até você clicar nele de novo.</div>}
          <div className="text-[11px] text-muteddim">Confira o texto acima antes de interpretar: é exatamente isso que a IA vai receber ({texto.length.toLocaleString("pt-BR")} de 20.000 caracteres). Para cronogramas muito grandes, faça em partes (ex.: uma macro-etapa por vez).</div>
        </>}
        {resultado && (
          <>
            <div className="rounded-xl bg-cyan/5 border border-cyan/20 p-3 text-sm"><strong>IA:</strong> {resultado.resumo}</div>
            {resultado.duvidas && <Aviso tipo="alerta">{resultado.duvidas}</Aviso>}
            {!resultado.acoes?.length && <div className="text-sm text-muted">Nenhuma alteração a aplicar.</div>}
            <div className="flex flex-col gap-1.5 max-h-[50vh] overflow-y-auto rolagem-fina">
              {(resultado.acoes || []).map((a, i) => (
                <label key={i} className={`flex items-start gap-2.5 rounded-lg border px-3 py-2 cursor-pointer ${marcadas.includes(i) ? "border-cyan/40 bg-white" : "border-line bg-panel opacity-60"}`}>
                  <input type="checkbox" className="accent-cyan w-4 h-4 mt-0.5" checked={marcadas.includes(i)} onChange={() => setMarcadas((p) => (p.includes(i) ? p.filter((x) => x !== i) : [...p, i]))} />
                  <span className="flex-1 min-w-0 text-sm">
                    <span className={`selo mr-1.5 ${ROTULO_ACAO[a.tipo]?.[1]}`}>{ROTULO_ACAO[a.tipo]?.[0]}</span>
                    <strong>{a.tipo === "criar_etapa" ? a.nome : nomeDe(a.ref)}</strong>
                    {a.tipo === "alterar_etapa" && a.nome && a.nome !== nomeDe(a.ref) ? <span className="text-muted"> → "{a.nome}"</span> : ""}
                    {detalhe(a) && <span className="block texto-apoio">{detalhe(a)}</span>}
                    {a.explicacao && <span className="block text-xs text-muteddim">{a.explicacao}</span>}
                  </span>
                </label>
              ))}
            </div>
          </>
        )}
        {erro && <Aviso tipo="erro">{erro}</Aviso>}
        <div className="text-[11px] text-muteddim">O pedido e o cronograma deste PI são enviados à IA (Anthropic) só para interpretar. Nada é gravado sem você clicar em Aplicar.</div>
      </div>
    </Modal>
  );
}
// Apaga etapas (com tudo o que está dentro delas) desfazendo antes as ligações, em lotes e de baixo para cima.
// Marcos de faturamento e ocorrências não são apagados: só deixam de apontar para a etapa.
async function apagarEtapasEmLote(etapas, ids) {
  const alvo = new Set(ids);
  const cada = async (lista, fn) => {
    for (let i = 0; i < lista.length; i += 100) {
      const { error } = await fn(lista.slice(i, i + 100));
      if (error && !/does not exist|schema cache/i.test(error.message)) throw error;
    }
  };
  await cada(ids, (p) => supabase.from("etapa_dependencias").delete().in("etapa_id", p));
  await cada(ids, (p) => supabase.from("etapa_dependencias").delete().in("depende_de_etapa_id", p));
  await cada(ids, (p) => supabase.from("alocacoes_recurso").delete().in("etapa_id", p));
  await cada(ids, (p) => supabase.from("solicitacoes_alteracao_cronograma").delete().in("etapa_id", p));
  await cada(ids, (p) => supabase.from("marcos_faturamento").update({ etapa_id: null }).in("etapa_id", p));
  await cada(ids, (p) => supabase.from("ocorrencias").update({ etapa_id: null }).in("etapa_id", p));
  const porId = new Map(etapas.map((e) => [e.id, e]));
  const prof = (e, p = 0) => { const pai = porId.get(e?.parent_etapa_id); return pai && p < 5 ? prof(pai, p + 1) : p; };
  for (const n of [5, 4, 3, 2, 1, 0]) await cada(etapas.filter((e) => alvo.has(e.id) && prof(e) === n).map((e) => e.id), (p) => supabase.from("etapas").delete().in("id", p));
}

// ---------------- Apagar etapas em bloco (janela própria) ----------------
function ModalApagarBloco({ pi, rotaNome, etapas, alocacoes, dependencias, usuario, onFechar, onApagado }) {
  const { avisar } = useToast();
  const [marcadas, setMarcadas] = useState(() => new Set());
  const [busca, setBusca] = useState("");
  const [confirmando, setConfirmando] = useState(null); // { solic, marcos, ocorr }
  const [ocupado, setOcupado] = useState(false);
  const [erro, setErro] = useState("");
  const { linhas, filhos, pai } = useMemo(() => {
    const filhos = {}, pai = {}, linhas = [];
    [...etapas].sort((a, b) => (a.ordem ?? 999999) - (b.ordem ?? 999999) || String(a.created_at || "").localeCompare(String(b.created_at || "")))
      .forEach((e) => { (filhos[e.parent_etapa_id || "raiz"] ||= []).push(e); pai[e.id] = e.parent_etapa_id || null; });
    const desce = (id, prof, eap) => (filhos[id] || []).forEach((e, i) => { const n = eap ? `${eap}.${i + 1}` : String(i + 1); linhas.push({ e, prof, eap: n }); if (prof < 5) desce(e.id, prof + 1, n); });
    desce("raiz", 0, "");
    return { linhas, filhos, pai };
  }, [etapas]);
  const dentro = (id) => (filhos[id] || []).flatMap((f) => [f.id, ...dentro(f.id)]);
  const visiveis = busca.trim() ? linhas.filter((l) => semAcento(l.e.nome).includes(semAcento(busca))) : linhas;
  // apagar um grupo leva o que está dentro: marcar o grupo marca os itens; desmarcar um item desmarca o grupo
  const alternar = (ids, marcar) => setMarcadas((m) => {
    const n = new Set(m);
    ids.forEach((id) => {
      if (marcar) [id, ...dentro(id)].forEach((x) => n.add(x));
      else { [id, ...dentro(id)].forEach((x) => n.delete(x)); let p = pai[id]; while (p) { n.delete(p); p = pai[p]; } }
    });
    return n;
  });
  const ids = linhas.map((l) => l.e.id).filter((id) => marcadas.has(id));
  const nAloc = alocacoes.filter((a) => marcadas.has(a.etapa_id)).length;
  const nDeps = dependencias.filter((d) => marcadas.has(d.etapa_id) !== marcadas.has(d.depende_de_etapa_id)).length;
  const comAvanco = linhas.filter((l) => marcadas.has(l.e.id) && l.e.status && l.e.status !== "nao_iniciada").length;

  const revisar = async () => {
    setOcupado(true); setErro("");
    const conta = async (tabela) => {
      let total = 0;
      for (let i = 0; i < ids.length; i += 100) { const { count } = await supabase.from(tabela).select("id", { count: "exact", head: true }).in("etapa_id", ids.slice(i, i + 100)); total += count || 0; }
      return total;
    };
    const [solic, marcos, ocorr] = await Promise.all([conta("solicitacoes_alteracao_cronograma"), conta("marcos_faturamento"), conta("ocorrencias")]);
    setConfirmando({ solic, marcos, ocorr }); setOcupado(false);
  };
  const apagar = async () => {
    setOcupado(true); setErro("");
    try {
      await apagarEtapasEmLote(etapas, ids);
      registrarLog(usuario, "Excluiu etapas em bloco", `${pi.codigo}${rotaNome ? ` (${rotaNome})` : ""} — ${ids.length} de ${etapas.length} etapa(s)`);
      avisar(`${ids.length} etapa(s) apagada(s).`);
      onApagado(); onFechar();
    } catch (e) {
      setErro(`Não foi possível apagar tudo: ${traduzirErro(e.message)} Parte das etapas ou das ligações pode já ter sido removida; confira o cronograma.`);
      setOcupado(false); setConfirmando(null); setMarcadas(new Set()); onApagado();
    }
  };

  return (
    <Modal titulo={`Apagar etapas em bloco — ${pi.codigo}${rotaNome ? ` · ${rotaNome}` : ""}`} onFechar={() => !ocupado && onFechar()} largura="max-w-3xl" confirmarAoFechar={false}
      rodape={confirmando ? <>
        <button onClick={() => setConfirmando(null)} disabled={ocupado} className="btn btn-fantasma">Voltar</button>
        <button onClick={apagar} disabled={ocupado} className="btn btn-perigo">{ocupado ? <><Spinner /> Apagando...</> : `Apagar ${ids.length} etapa(s)`}</button>
      </> : <>
        <button onClick={onFechar} disabled={ocupado} className="btn btn-fantasma">Cancelar</button>
        <button onClick={revisar} disabled={ocupado || !ids.length} className="btn btn-perigo">{ocupado ? <><Spinner /> Verificando...</> : `Apagar marcadas (${ids.length})`}</button>
      </>}>
      <div className="flex flex-col gap-3">
        {confirmando ? <>
          <Aviso tipo="erro"><strong>{ids.length} de {etapas.length} etapa(s) serão apagadas.</strong> Isso não pode ser desfeito.</Aviso>
          <ul className="text-sm list-disc pl-5 flex flex-col gap-1">
            {comAvanco > 0 && <li>{comAvanco} já têm avanço (em andamento, paradas ou concluídas).</li>}
            <li>{nDeps} dependência(s) com etapas que ficam ou com outros PIs serão desfeitas.</li>
            <li>{nAloc} alocação(ões) de recursos serão apagadas.</li>
            {confirmando.solic > 0 && <li>{confirmando.solic} solicitação(ões) de alteração serão apagadas.</li>}
            {confirmando.marcos > 0 && <li>{confirmando.marcos} marco(s) de faturamento ficam, mas deixam de apontar para a etapa.</li>}
            {confirmando.ocorr > 0 && <li>{confirmando.ocorr} ocorrência(s) ficam, mas deixam de apontar para a etapa.</li>}
          </ul>
        </> : <>
          <div className="flex flex-wrap items-center gap-2">
            <input value={busca} onChange={(e) => setBusca(e.target.value)} className="input !py-1.5 !text-sm flex-1 min-w-[180px]" placeholder="Buscar etapa..." aria-label="Buscar etapa" />
            <button onClick={() => alternar(visiveis.map((l) => l.e.id), true)} className="btn btn-contorno btn-sm">{busca.trim() ? "Marcar as encontradas" : "Marcar todas"}</button>
            <button onClick={() => setMarcadas(new Set())} disabled={!marcadas.size} className="btn btn-contorno btn-sm">Desmarcar todas</button>
          </div>
          <div className="text-xs text-muted">Marcar uma etapa marca também tudo o que está dentro dela.</div>
          <div className="overflow-y-auto max-h-[50vh] rolagem-fina border border-line rounded-xl divide-y divide-line">
            {visiveis.map(({ e, prof, eap }) => (
              <label key={e.id} className={`flex items-center gap-2.5 px-3 py-1.5 text-sm cursor-pointer ${marcadas.has(e.id) ? "bg-red/5" : "hover:bg-panel"}`} style={{ paddingLeft: 12 + prof * 20 }}>
                <input type="checkbox" className="accent-red w-4 h-4 shrink-0" checked={marcadas.has(e.id)} onChange={() => alternar([e.id], !marcadas.has(e.id))} />
                <span className="font-mono text-[10px] text-muteddim shrink-0">{eap}</span>
                <span className={`flex-1 min-w-0 truncate ${prof === 0 ? "font-semibold" : ""}`} title={e.nome}>{e.nome}</span>
                <span className="hidden sm:inline text-xs text-muted shrink-0">{e.data_prevista_inicio ? isoParaBR(e.data_prevista_inicio) : ""}{textoHorario(e)}</span>
                <span className="text-xs shrink-0" style={{ color: STATUS_ETAPA[e.status]?.barra }}>{STATUS_ETAPA[e.status]?.rotulo}</span>
              </label>
            ))}
            {!visiveis.length && <div className="p-4 text-sm text-muted text-center">Nenhuma etapa encontrada.</div>}
          </div>
        </>}
        {erro && <Aviso tipo="erro">{erro}</Aviso>}
      </div>
    </Modal>
  );
}

// ---------------- Importar cronograma feito fora do SGO (PDF ou Excel) ----------------// 1) lê o arquivo em blocos (a hospedagem corta cada chamada em 60 s); 2) a IA varre a lista e pergunta
// o que ficou em dúvida; 3) conferência editável; 4) grava com as permissões do próprio usuário.
const LINHAS_BLOCO = 40;
const PDF_MAX = 3 * 1024 * 1024;
const semAcento = (s) => String(s || "").normalize("NFD").replace(/[\u0300-\u036f]/g, "").trim().toLowerCase();

function textoCelula(cel) {
  let v = cel.value;
  if (v && typeof v === "object" && !(v instanceof Date)) {
    if (v.richText) v = v.richText.map((r) => r.text).join("");
    else if ("result" in v) v = v.result;
    else if ("text" in v) v = typeof v.text === "object" ? (v.text?.richText || []).map((r) => r.text).join("") : v.text;
    else return ""; // fórmula sem resultado salvo ou erro
  }
  if (v === null || v === undefined || (typeof v === "object" && !(v instanceof Date))) return "";
  if (v instanceof Date) {
    if (isNaN(v)) return "";
    if (v.getUTCFullYear() < 1901) { // célula só com hora ou duração em horas
      const min = Math.round((v.getTime() - Date.UTC(1899, 11, 30)) / 60000);
      return min < 0 ? "" : `${String(Math.floor(min / 60)).padStart(2, "0")}:${String(min % 60).padStart(2, "0")}`;
    }
    const iso = new Date(Math.round(v.getTime() / 60000) * 60000).toISOString(); // arredonda ao minuto (o Excel guarda 07:59:59,99)
    return iso.slice(11, 16) === "00:00" ? iso.slice(0, 10) : `${iso.slice(0, 10)} ${iso.slice(11, 16)}`;
  }
  if (typeof v === "number") return /%/.test(cel.numFmt || "") ? `${Math.round(v * 1000) / 10}%` : String(Math.round(v * 1000) / 1000);
  return String(v).replace(/\s+/g, " ").trim().slice(0, 250);
}
// cada aba vira linhas de texto com as pistas de nível (recuo, agrupamento, negrito)
async function lerExcel(arquivo) {
  const ExcelJS = (await import("exceljs")).default;
  const wb = new ExcelJS.Workbook();
  await wb.xlsx.load(await arquivo.arrayBuffer());
  return wb.worksheets.map((ws) => {
    const linhas = [];
    ws.eachRow({ includeEmpty: false }, (row, n) => {
      const partes = []; let pistas = "";
      row.eachCell({ includeEmpty: false }, (cel) => {
        if (partes.length >= 60 || (cel.isMerged && cel.master?.address !== cel.address)) return;
        const txt = textoCelula(cel);
        if (!txt) return;
        if (!pistas && /[A-Za-zÀ-ú]{2}/.test(txt)) {
          const espacos = typeof cel.value === "string" ? cel.value.length - cel.value.trimStart().length : 0;
          pistas = `{recuo ${(cel.alignment?.indent || 0) || espacos}, grupo ${row.outlineLevel || 0}${cel.font?.bold ? ", negrito" : ""}}`;
        }
        partes.push(`${cel.address.replace(/\d+/g, "")}=${txt}`);
      });
      if (partes.length) linhas.push(`L${n} ${pistas} ${partes.join(" ; ")}`);
    });
    return { nome: ws.name, linhas };
  }).filter((a) => a.linhas.length > 1);
}
const paraBase64 = (arquivo) => new Promise((ok, erro) => {
  const r = new FileReader();
  r.onload = () => ok(String(r.result).split(",")[1] || "");
  r.onerror = () => erro(new Error("Não foi possível ler o arquivo."));
  r.readAsDataURL(arquivo);
});

function itemDaLinha(linha, i) {
  const c = String(linha).split("|").map((x) => x.trim());
  const data = (s) => (dataPlausivel(s) ? s.slice(0, 10) : "");
  const hora = (s) => (/^([01]\d|2[0-3]):[0-5]\d$/.test(s || "") ? s : "");
  // 24:00 = 00:00 do dia seguinte
  const ate24 = /^24:00/.test(c[7] || "") && data(c[5] || c[4]);
  const pct = parseFloat(String(c[8] || "").replace(",", "."));
  const equipesDoc = (c[11] || "").split(/[;,/]/).map((x) => x.trim()).filter(Boolean);
  const inteira = AREAS.find((a) => semAcento(a) === semAcento(c[11]));
  return {
    n: i + 1, idDoc: c[0] || "", eap: c[1] || "", nivel: Math.max(0, parseInt(c[2], 10) || 0), nome: c[3] || "", inicio: data(c[4]), fim: ate24 ? addDias(ate24, 1) : data(c[5]), horaInicio: hora(c[6]), horaFim: ate24 ? "00:00" : hora(c[7]),
    percentual: isNaN(pct) ? null : Math.min(100, Math.max(0, Math.round(pct))), status: STATUS_ETAPA[c[9]] ? c[9] : "", responsavel: c[10] || "", equipeDoc: c[11] || "",
    equipes: inteira ? [inteira] : AREAS.filter((a) => equipesDoc.some((e) => semAcento(e) === semAcento(a))),
    pred: (c[12] || "").split(/[,;]/).map((x) => x.trim()).filter(Boolean), ignorar: false,
  };
}
// aplica as mudanças devolvidas pela IA ({linhas:"1-5,8"|"todas", campo, valor})
function aplicarMudancas(itens, mudancas) {
  const novos = itens.map((x) => ({ ...x }));
  (mudancas || []).forEach((m) => {
    const todas = semAcento(m.linhas).startsWith("tod");
    const faixas = String(m.linhas).split(",").map((p) => p.trim().match(/^(\d+)(?:\s*-\s*(\d+))?$/)).filter(Boolean).map((r) => [Number(r[1]), Number(r[2] || r[1])]);
    const v = String(m.valor ?? "").trim();
    novos.forEach((it) => {
      if (!todas && !faixas.some(([a, b]) => it.n >= a && it.n <= b)) return;
      if (m.campo === "ignorar") it.ignorar = semAcento(v) !== "nao";
      else if (m.campo === "nivel") { const x = parseInt(v, 10); if (!isNaN(x)) it.nivel = Math.max(0, /^[+-]/.test(v) ? it.nivel + x : x); }
      else if (m.campo === "nome") { if (v) it.nome = v; }
      else if (m.campo === "inicio" || m.campo === "fim") { if (!v || dataPlausivel(v)) it[m.campo] = v.slice(0, 10); }
      else if (m.campo === "hora_inicio" || m.campo === "hora_fim") { if (!v || /^([01]\d|2[0-3]):[0-5]\d$/.test(v)) it[m.campo === "hora_inicio" ? "horaInicio" : "horaFim"] = v; }
      else if (m.campo === "percentual") { const x = parseFloat(v.replace(",", ".")); it.percentual = isNaN(x) ? null : Math.min(100, Math.max(0, Math.round(x))); }
      else if (m.campo === "status") { if (!v || STATUS_ETAPA[v]) it.status = v; }
      else if (m.campo === "responsavel") it.responsavel = v;
      else if (m.campo === "equipes") it.equipes = AREAS.filter((a) => v.split(";").some((e) => semAcento(e) === semAcento(a)));
    });
  });
  return novos;
}
// posição de cada item na árvore do SGO (3 níveis): itens ignorados somem e os filhos deles sobem
function montarArvore(itens) {
  const pilha = [], saida = [];
  itens.forEach((it) => {
    while (pilha.length && pilha[pilha.length - 1].nivel >= it.nivel) pilha.pop();
    const acima = pilha.filter((p) => !p.ignorar);
    const prof = Math.min(2, acima.length);
    if (!it.ignorar) saida.push({ ...it, prof, cortado: acima.length > 2, paiN: prof ? acima[prof - 1].n : null });
    pilha.push(it);
  });
  const comFilhos = new Set(saida.map((x) => x.paiN).filter(Boolean));
  return saida.map((x) => ({ ...x, temFilhos: comFilhos.has(x.n) }));
}
const problemaDatas = (x) => !x.temFilhos && x.inicio && x.fim && x.fim < x.inicio;
// hora a hora = os horários variam entre as tarefas; expediente repetido (08:00–17:00 em todas) não conta
const ehHoraAHora = (itens) => {
  const comHora = montarArvore(itens).filter((x) => !x.temFilhos && (x.horaInicio || x.horaFim));
  return comHora.length > 0 && new Set(comHora.map((x) => `${x.horaInicio}-${x.horaFim}`)).size > 1;
};
const problemaHoras = (x) => !x.temFilhos && x.horaInicio && x.horaFim && x.horaFim < x.horaInicio && (x.inicio || x.fim) === (x.fim || x.inicio);

function ImportarCronograma({ pi, etapas, usuario, rotaCampo, rotaNome, alocacoes, dependencias, onFechar, onImportado }) {
  const { avisar } = useToast();
  const [passo, setPasso] = useState("arquivo"); // arquivo | lendo | duvidas | conferir
  const [arquivo, setArquivo] = useState(null);
  const [abas, setAbas] = useState([]);
  const [abaSel, setAbaSel] = useState("");
  const [erro, setErro] = useState("");
  const [progresso, setProgresso] = useState("");
  const [ocupado, setOcupado] = useState(false);
  const [lidos, setLidos] = useState([]);       // como saiu do documento
  const [analise, setAnalise] = useState(null); // { resumo, perguntas }
  const [respostas, setRespostas] = useState({}); // índice → { opcao } ou { texto }
  const [itens, setItens] = useState([]);       // depois das respostas, editável
  const [avisoIA, setAvisoIA] = useState("");
  const [modo, setModo] = useState(etapas.length ? "" : "acrescentar");
  const [horaAHora, setHoraAHora] = useState(false); // detectado na leitura; dá para trocar na conferência
  const [dataPadrao, setDataPadrao] = useState(todayISO());
  const leitura = useRef(null); // progresso da leitura, para continuar de onde parou
  const ativo = useRef(true);
  useEffect(() => { ativo.current = true; return () => { ativo.current = false; }; }, []);

  const escolher = async (f) => {
    if (!f) return;
    setErro(""); setArquivo(null); setAbas([]); leitura.current = null;
    const ext = f.name.split(".").pop().toLowerCase();
    if (ext === "pdf") {
      if (f.size > PDF_MAX) { setErro("O PDF tem mais de 3 MB. Exporte uma versão menor (sem imagens) ou use o Excel do cronograma."); return; }
      setArquivo(f); return;
    }
    if (ext !== "xlsx" && ext !== "xlsm") { setErro(ext === "xls" ? "Este é o formato antigo do Excel (.xls). Abra no Excel, salve como .xlsx e envie de novo." : "Envie um arquivo PDF ou Excel (.xlsx)."); return; }
    try {
      const lidas = await lerExcel(f);
      if (!lidas.length) { setErro("Não encontrei conteúdo nesta planilha."); return; }
      setAbas(lidas); setAbaSel(lidas.length === 1 ? "0" : ""); setArquivo(f);
    } catch { setErro("Não foi possível abrir esta planilha. Confira se ela não está protegida por senha."); }
  };

  const pedir = async (corpo) => {
    const { ok, json } = await chamarApi("/api/ia", { modo: "importar", piId: pi.id, ...corpo });
    if (!ok) throw new Error(json.error || "A leitura demorou demais. Clique em Continuar para tentar de novo de onde parou.");
    return json;
  };

  const ler = async () => {
    setPasso("lendo"); setErro(""); setOcupado(true);
    try {
      if (!leitura.current) leitura.current = { linhas: [], regras: "", pos: 0, fim: false, pdf: abas.length ? null : await paraBase64(arquivo) };
      const L = leitura.current;
      if (L.pdf) {
        for (let volta = 0; !L.fim; volta++) {
          if (volta > 80) throw new Error("O documento é grande demais para ler de uma vez. Divida o PDF em partes.");
          setProgresso(L.linhas.length ? `${L.linhas.length} tarefas lidas, continuando...` : "Abrindo o PDF e procurando as tarefas...");
          const r = await pedir({ etapa: "extrair", pdf: L.pdf, regras: L.regras, ultima: L.linhas.length ? { n: L.linhas.length, linha: L.linhas[L.linhas.length - 1] } : null });
          if (!ativo.current) return;
          const novas = (r.linhas || []).filter((x) => String(x).split("|")[3]?.trim());
          // descarta o que veio repetido da volta anterior
          let k = Math.min(novas.length, L.linhas.length);
          while (k > 0 && !novas.slice(0, k).every((x, i) => x === L.linhas[L.linhas.length - k + i])) k--;
          const uteis = novas.slice(k);
          L.regras = L.regras || r.regras || "";
          if (uteis.length > 3 && uteis.every((x) => L.linhas.includes(x))) { L.fim = true; break; } // recomeçou do início
          L.linhas.push(...uteis);
          if (!r.continua || !uteis.length) L.fim = true;
        }
      } else {
        const fonte = abas[Number(abaSel)];
        while (L.pos < fonte.linhas.length) {
          setProgresso(`Lendo a planilha: linha ${L.pos + 1} de ${fonte.linhas.length} · ${L.linhas.length} tarefas encontradas`);
          const antes = L.pos ? `${fonte.linhas.slice(Math.max(0, L.pos - 6), L.pos).join("\n")}\n\nÚltimas já extraídas (mantenha a mesma escala de níveis):\n${L.linhas.slice(-12).join("\n")}` : "";
          const r = await pedir({ etapa: "extrair", aba: fonte.nome, cabecalho: L.pos ? fonte.linhas.slice(0, 8).join("\n") : "", antes, trecho: fonte.linhas.slice(L.pos, L.pos + LINHAS_BLOCO).join("\n"), regras: L.regras });
          if (!ativo.current) return;
          L.regras = L.regras || r.regras || "";
          L.linhas.push(...(r.linhas || []).filter((x) => String(x).split("|")[3]?.trim()));
          L.pos += LINHAS_BLOCO;
        }
      }
      if (!L.linhas.length) { leitura.current = null; throw new Error("Não encontrei tarefas de cronograma neste documento."); }
      setProgresso(`${L.linhas.length} tarefas lidas. Verificando dúvidas...`);
      const r = await pedir({ etapa: "duvidas", arquivo: arquivo.name, linhas: L.linhas.map((x, i) => `${i + 1}: ${x}`) });
      if (!ativo.current) return;
      const base = L.linhas.map(itemDaLinha);
      const perguntas = (r.perguntas || []).filter((p) => p.pergunta && p.opcoes?.length);
      setLidos(base); setAnalise({ resumo: r.resumo, perguntas }); setRespostas({}); setItens(base); setHoraAHora(ehHoraAHora(base));
      setPasso(perguntas.length ? "duvidas" : "conferir");
    } catch (e) { if (ativo.current) setErro(e.message); }
    if (ativo.current) setOcupado(false);
  };

  const respondida = (i) => respostas[i]?.opcao !== undefined || !!respostas[i]?.texto?.trim();
  const faltam = (analise?.perguntas || []).filter((_, i) => !respondida(i)).length;
  const aplicarRespostas = async () => {
    setErro(""); setAvisoIA(""); setOcupado(true);
    try {
      let novos = lidos;
      const livres = [];
      analise.perguntas.forEach((p, i) => {
        const r = respostas[i];
        if (r?.opcao !== undefined) novos = aplicarMudancas(novos, p.opcoes[r.opcao]?.mudancas);
        else livres.push(`Pergunta: ${p.pergunta}\nContexto: ${p.contexto}\nResposta do usuário: ${r.texto.trim()}`);
      });
      if (livres.length) {
        const r = await pedir({ etapa: "responder", linhas: leitura.current.linhas.map((x, i) => `${i + 1}: ${x}`), respostas: livres.join("\n\n") });
        if (!ativo.current) return;
        novos = aplicarMudancas(novos, r.mudancas);
        if (r.observacao) setAvisoIA(r.observacao);
      }
      setItens(novos); setHoraAHora(ehHoraAHora(novos)); setPasso("conferir");
    } catch (e) { if (ativo.current) setErro(e.message); }
    if (ativo.current) setOcupado(false);
  };

  // ---- conferência ----
  const arvore = useMemo(() => montarArvore(itens), [itens]);
  const porN = useMemo(() => new Map(arvore.map((x) => [x.n, x])), [arvore]);
  const semData = arvore.filter((x) => !x.temFilhos && !x.inicio && !x.fim);
  const comErro = arvore.filter((x) => problemaDatas(x) || (horaAHora && problemaHoras(x)) || !x.nome.trim());
  const temHoras = itens.some((x) => x.horaInicio || x.horaFim);
  const cortados = arvore.filter((x) => x.cortado).length;
  const equipesSoltas = [...new Set(arvore.filter((x) => x.equipeDoc && !x.equipes.length).map((x) => x.equipeDoc))];
  const mudar = (n, patch) => setItens((l) => l.map((x) => (x.n === n ? { ...x, ...patch } : x)));
  // muda o nível do item levando junto o que está dentro dele
  const deslocar = (n, dir) => setItens((l) => {
    const idx = l.findIndex((x) => x.n === n);
    let fim = idx + 1;
    while (fim < l.length && l[fim].nivel > l[idx].nivel) fim++;
    const profDe = (lista) => montarArvore(lista).find((x) => x.n === n)?.prof;
    const antes = profDe(l);
    for (let d = 1; d <= 6; d++) {
      if (dir < 0 && l[idx].nivel - d < 0) break;
      const nova = l.map((x, i) => (i >= idx && i < fim ? { ...x, nivel: x.nivel + dir * d } : x));
      if (profDe(nova) !== antes) return nova;
    }
    return l;
  });

  const importar = async () => {
    const substituir = modo === "substituir";
    const idsAntigos = etapas.map((e) => e.id);
    if (substituir) {
      const nAloc = alocacoes.filter((a) => idsAntigos.includes(a.etapa_id)).length;
      const nDeps = dependencias.filter((d) => idsAntigos.includes(d.etapa_id) !== idsAntigos.includes(d.depende_de_etapa_id)).length;
      if (!window.confirm(`Substituir o cronograma atual de ${pi.codigo}${rotaNome ? ` (${rotaNome})` : ""}?\n\nSerão apagadas ${etapas.length} etapa(s), ${nAloc} alocação(ões) de recursos e ${nDeps} dependência(s) com outros PIs/rotas. Marcos de faturamento e ocorrências ficam, mas deixam de apontar para as etapas.\n\nIsso não pode ser desfeito.`)) return;
    }
    setOcupado(true); setErro("");
    const mapa = {}; // n → id
    try {
      const datas = {};
      [...arvore].reverse().forEach((x) => { // de baixo para cima: quem tem itens dentro usa as datas deles
        const filhos = arvore.filter((f) => f.paiN === x.n).map((f) => datas[f.n]);
        const ini = x.inicio || x.fim || dataPadrao;
        datas[x.n] = filhos.length ? { ini: filhos.map((f) => f.ini).sort()[0], fim: filhos.map((f) => f.fim).sort().pop() } : { ini, fim: x.fim || ini };
      });
      const macrosAtuais = etapas.filter((e) => !e.parent_etapa_id);
      const baseOrdem = !substituir && macrosAtuais.length ? Math.max(...macrosAtuais.map((e) => e.ordem ?? 0)) + 1 : 0;
      for (let prof = 0; prof < 3; prof++) {
        const nivel = arvore.filter((x) => x.prof === prof);
        for (let i = 0; i < nivel.length; i += 200) {
          const bloco = nivel.slice(i, i + 200);
          const linhas = bloco.map((x) => {
            const status = x.status || (x.percentual >= 100 ? "concluida" : x.percentual > 0 ? "em_andamento" : "nao_iniciada");
            return {
              pi_id: pi.id, tipo: "campo", ...rotaCampo, parent_etapa_id: x.paiN ? mapa[x.paiN] : null, nome: x.nome.trim(), ordem: (prof ? 0 : baseOrdem) + arvore.indexOf(x),
              data_prevista_inicio: datas[x.n].ini, data_prevista_fim: datas[x.n].fim,
              status: status === "nao_iniciada" && x.percentual > 0 ? "em_andamento" : status, percentual: status === "concluida" ? 100 : x.percentual || 0,
              responsavel_texto: x.responsavel || null, areas: x.equipes,
              ...(horaAHora ? { hora_inicio: x.temFilhos ? null : x.horaInicio || null, hora_fim: x.temFilhos ? null : x.horaFim || null } : {}),
            };
          });
          const { data, error } = await gravarTolerante(linhas, (l) => supabase.from("etapas").insert(l).select("id"));
          if (error) throw error;
          if (data?.length !== bloco.length) throw new Error("o banco não confirmou todas as etapas.");
          bloco.forEach((x, k) => { mapa[x.n] = data[k].id; });
        }
      }
    } catch (e) {
      // não deixa cronograma pela metade: apaga o que foi criado, de baixo para cima
      let sobrou = false;
      for (const prof of [2, 1, 0]) {
        const criadas = arvore.filter((x) => x.prof === prof && mapa[x.n]).map((x) => mapa[x.n]);
        for (let i = 0; i < criadas.length; i += 100) { const { error } = await supabase.from("etapas").delete().in("id", criadas.slice(i, i + 100)); if (error) sobrou = true; }
      }
      setErro(`Não foi possível importar: ${traduzirErro(e.message)}${sobrou ? " Parte das etapas novas ficou no cronograma; confira e apague." : " Nada foi alterado."}`);
      setOcupado(false); onImportado(); return;
    }
    // dependências: predecessora do documento → etapa criada (sem ciclos e sem ligar item ao próprio pai)
    const avisos = [];
    const doDoc = {};
    arvore.forEach((x) => { if (x.eap) doDoc[x.eap] = x.n; });
    arvore.forEach((x) => { if (x.idDoc) doDoc[x.idDoc] = x.n; });
    const ancestrais = (n) => { const r = []; let p = porN.get(n)?.paiN; while (p) { r.push(p); p = porN.get(p)?.paiN; } return r; };
    const grafo = {}; const pares = []; let perdidas = 0;
    const alcanca = (de, ate) => { const v = new Set(), p = [de]; while (p.length) { const a = p.pop(); if (a === ate) return true; if (v.has(a)) continue; v.add(a); p.push(...(grafo[a] || [])); } return false; };
    arvore.forEach((x) => [...new Set(x.pred)].forEach((ref) => {
      const p = doDoc[ref];
      if (!p || p === x.n || ancestrais(x.n).includes(p) || ancestrais(p).includes(x.n) || alcanca(p, x.n)) { perdidas++; return; }
      if ((grafo[x.n] || []).includes(p)) return;
      (grafo[x.n] = grafo[x.n] || []).push(p); pares.push({ etapa_id: mapa[x.n], depende_de_etapa_id: mapa[p] });
    }));
    for (let i = 0; i < pares.length; i += 200) {
      const { error } = await supabase.from("etapa_dependencias").insert(pares.slice(i, i + 200));
      if (error) { avisos.push(`dependências não gravadas (${error.message})`); break; }
    }
    if (perdidas) avisos.push(`${perdidas} predecessora(s) do documento não puderam ser ligadas`);
    if (substituir) {
      try { await apagarEtapasEmLote(etapas, idsAntigos); } catch (e)
 { avisos.push(`o cronograma novo entrou, mas o antigo não pôde ser todo apagado (${e.message}); apague as etapas antigas na tela`); }
    }
    await registrarLog(usuario, "Importou cronograma externo", `${pi.codigo}${rotaNome ? ` (${rotaNome})` : ""} — ${arquivo.name}: ${arvore.length} etapas, ${pares.length} dependências${substituir ? `, substituindo ${etapas.length} etapa(s)` : ""}${avisos.length ? ` · ${avisos.join("; ")}` : ""}`);
    onImportado();
    avisar(`${arvore.length} etapas importadas${avisos.length ? `. Atenção: ${avisos.join("; ")}.` : "."}`, avisos.length ? "info" : "sucesso", avisos.length ? 12000 : 4000);
    onFechar();
  };

  const rodape = {
    arquivo: <>
      <button onClick={onFechar} className="btn btn-fantasma">Cancelar</button>
      <button onClick={ler} disabled={!arquivo || (abas.length > 0 && abaSel === "")} className="btn btn-primario">Ler documento</button>
    </>,
    lendo: <>
      <button onClick={onFechar} className="btn btn-fantasma">Cancelar</button>
      {!ocupado && <button onClick={() => { leitura.current = null; setErro(""); setPasso("arquivo"); }} className="btn btn-fantasma">Trocar arquivo</button>}
      {!ocupado && <button onClick={ler} className="btn btn-primario">Continuar</button>}
    </>,
    duvidas: <>
      {faltam > 0 && <button disabled={ocupado} onClick={() => setRespostas((r) => Object.fromEntries(analise.perguntas.map((_, i) => [i, respondida(i) ? r[i] : { opcao: 0 }])))} className="btn btn-fantasma">Usar a sugestão nas {faltam} que faltam</button>}
      <button onClick={aplicarRespostas} disabled={ocupado || faltam > 0} className="btn btn-primario">{ocupado ? <><Spinner /> Aplicando...</> : "Aplicar respostas"}</button>
    </>,
    conferir: <>
      {analise?.perguntas?.length > 0 && <button disabled={ocupado} onClick={() => { if (window.confirm("Voltar às perguntas? As edições feitas nesta conferência serão refeitas a partir das respostas.")) setPasso("duvidas"); }} className="btn btn-fantasma">Voltar às perguntas</button>}
      <button onClick={importar} disabled={ocupado || !arvore.length || !modo || comErro.length > 0 || (semData.length > 0 && !dataPlausivel(dataPadrao))} className="btn btn-sucesso">{ocupado ? <><Spinner /> Importando...</> : `Importar ${arvore.length} etapas`}</button>
    </>,
  }[passo];

  return (
    <Modal titulo={`Importar cronograma — ${pi.codigo}${rotaNome ? ` · ${rotaNome}` : ""}`} onFechar={() => !(ocupado && passo === "conferir") && onFechar()} largura={passo === "conferir" ? "max-w-6xl" : "max-w-2xl"} confirmarAoFechar={passo !== "arquivo"} rodape={rodape}>
      <div className="flex flex-col gap-3">
        {passo === "arquivo" && <>
          <div className="text-sm text-muted">Carregue o PDF ou o Excel de um cronograma feito fora do SGO. O sistema lê as tarefas, pergunta o que ficar em dúvida e mostra tudo para conferência antes de gravar.</div>
          <label onDragOver={(e) => e.preventDefault()} onDrop={(e) => { e.preventDefault(); escolher(e.dataTransfer.files?.[0]); }}
            className="flex flex-col items-center gap-2 rounded-xl border-2 border-dashed border-line hover:border-cyan p-8 cursor-pointer text-center">
            <Icone nome="upload" className="w-7 h-7 text-cyan" />
            <span className="text-sm font-semibold break-all">{arquivo ? arquivo.name : "Clique para escolher ou arraste o arquivo aqui"}</span>
            <span className="text-xs text-muteddim">PDF até 3 MB ou Excel .xlsx</span>
            <input type="file" accept=".pdf,.xlsx,.xlsm,.xls" className="sr-only" onChange={(e) => { escolher(e.target.files?.[0]); e.target.value = ""; }} />
          </label>
          {abas.length > 1 && (
            <Campo rotulo="Em qual aba está o cronograma?">
              <Select value={abaSel} onChange={(e) => setAbaSel(e.target.value)} className="input">
                <option value="">Escolha a aba...</option>
                {abas.map((a, i) => <option key={i} value={String(i)}>{a.nome} ({a.linhas.length} linhas)</option>)}
              </Select>
            </Campo>
          )}
        </>}

        {passo === "lendo" && ocupado && (
          <div className="flex flex-col items-center gap-3 py-10 text-center" role="status">
            <Spinner /><div className="text-sm font-semibold">{progresso}</div>
            <div className="text-xs text-muteddim">Cronogramas grandes são lidos em partes. Mantenha esta janela aberta.</div>
          </div>
        )}
        {passo === "lendo" && !ocupado && leitura.current?.linhas.length > 0 && <div className="text-sm text-muted">{leitura.current.linhas.length} tarefas já lidas foram mantidas. Clique em Continuar para seguir de onde parou.</div>}

        {passo === "duvidas" && <>
          <div className="rounded-xl bg-cyan/5 border border-cyan/20 p-3 text-sm"><strong>{lidos.length} tarefas lidas.</strong> {analise.resumo}</div>
          {analise.perguntas.map((p, i) => (
            <fieldset key={i} className={`rounded-xl border p-3 ${respondida(i) ? "border-green/40" : "border-line"}`}>
              <legend className="px-1 text-xs font-semibold text-muted">Pergunta {i + 1} de {analise.perguntas.length}</legend>
              <div className="text-sm font-semibold">{p.pergunta}</div>
              {p.contexto && <div className="text-xs text-muted mt-0.5">{p.contexto}</div>}
              <div className="flex flex-col gap-1.5 mt-2">
                {p.opcoes.map((o, k) => (
                  <label key={k} className="flex items-start gap-2 text-sm cursor-pointer">
                    <input type="radio" name={`imp-${i}`} className="accent-cyan mt-1" checked={respostas[i]?.opcao === k} onChange={() => setRespostas((r) => ({ ...r, [i]: { opcao: k } }))} />
                    <span>{o.rotulo}{k === 0 && <span className="selo ml-1.5 bg-cyan/10 text-cyan">sugestão</span>}</span>
                  </label>
                ))}
                <input value={respostas[i]?.texto || ""} onChange={(e) => setRespostas((r) => ({ ...r, [i]: { texto: e.target.value.slice(0, 1000) } }))} className="input !py-1.5 !text-sm" placeholder="Ou responda com suas palavras..." aria-label={`Outra resposta para a pergunta ${i + 1}`} />
              </div>
            </fieldset>
          ))}
        </>}

        {passo === "conferir" && <>
          {analise?.perguntas?.length === 0 && <div className="rounded-xl bg-cyan/5 border border-cyan/20 p-3 text-sm">{analise.resumo} Nenhuma dúvida encontrada na varredura.</div>}
          {avisoIA && <Aviso tipo="alerta">{avisoIA}</Aviso>}
          {comErro.length > 0 && <Aviso tipo="erro">{comErro.length} linha(s) com término antes do início (data ou hora) ou sem nome (em vermelho). Corrija ou desmarque para importar.</Aviso>}
          {cortados > 0 && <Aviso tipo="alerta">{cortados} linha(s) estavam abaixo do 3º nível no documento e entram como detalhamento, o último nível do SGO.</Aviso>}
          {equipesSoltas.length > 0 && <Aviso tipo="alerta">Equipes do documento sem equivalente no SGO, que ficarão em branco: {equipesSoltas.join(", ")}.</Aviso>}
          {semData.length > 0 && (
            <div className="flex flex-wrap items-center gap-2 text-sm rounded-xl border border-amber/40 bg-amber/5 p-3">
              <span>{semData.length} etapa(s) sem data no documento. Usar a data:</span>
              <input type="date" value={dataPadrao} onChange={(e) => setDataPadrao(e.target.value)} className="input !w-auto !py-1" aria-label="Data para etapas sem data" />
            </div>
          )}
          {etapas.length > 0 && (
            <div className="rounded-xl border border-line p-3 text-sm flex flex-col gap-1.5">
              <strong>Este cronograma já tem {etapas.length} etapa(s). O que fazer?</strong>
              {[["acrescentar", "Acrescentar as importadas depois das atuais"], ["substituir", "Substituir: apagar as atuais e ficar só com as importadas"]].map(([v, l]) => (
                <label key={v} className="flex items-center gap-2 cursor-pointer"><input type="radio" name="imp-modo" className="accent-cyan" checked={modo === v} onChange={() => setModo(v)} />{l}</label>
              ))}
            </div>
          )}
          {temHoras && (
            <label className="flex items-start gap-2 text-sm rounded-xl border border-cyan/30 bg-cyan/5 p-3 cursor-pointer">
              <input type="checkbox" className="accent-cyan w-4 h-4 mt-0.5" checked={horaAHora} onChange={(e) => setHoraAHora(e.target.checked)} />
              <span><strong>Cronograma hora a hora</strong><span className="block text-xs text-muted">{horaAHora ? "Os horários de início e término serão gravados em cada etapa. Desmarque para usar só as datas." : "O documento traz horários, mas parecem ser só o expediente. Marque para gravá-los mesmo assim."}</span></span>
            </label>
          )}
          <div className="text-xs text-muted">Confira e corrija o que precisar. As setas mudam o nível (macro-etapa, sub-etapa, detalhamento). Desmarque o que não deve entrar.</div>
          <div className="overflow-auto max-h-[50vh] rolagem-fina border border-line rounded-xl">
            <table className="w-full text-xs min-w-[980px]">
              <thead className="sticky top-0 bg-panel z-10"><tr className="text-left">
                {["", "Nível", "Etapa", "Início", "Término", "%", "Status", "Responsável", "Equipe"].map((h, i) => <th key={i} className="px-2 py-2 font-semibold">{h}</th>)}
              </tr></thead>
              <tbody>
                {itens.map((it) => {
                  const x = porN.get(it.n);
                  const ruim = x && (problemaDatas(x) || (horaAHora && problemaHoras(x)) || !x.nome.trim());
                  return (
                    <tr key={it.n} className={`border-t border-line ${!x ? "opacity-40" : ruim ? "bg-red/10" : x.prof === 0 ? "bg-cyan/5" : ""}`}>
                      <td className="px-2 py-1"><input type="checkbox" className="accent-cyan w-4 h-4" checked={!it.ignorar} onChange={() => mudar(it.n, { ignorar: !it.ignorar })} aria-label={`Importar ${it.nome}`} /></td>
                      <td className="px-2 py-1 whitespace-nowrap">{x && <>
                        <button type="button" onClick={() => deslocar(it.n, -1)} disabled={x.prof === 0} className="px-1.5 disabled:opacity-20" aria-label="Subir um nível" title="Subir um nível">←</button>
                        {["Macro", "Sub", "Detalhe"][x.prof]}
                        <button type="button" onClick={() => deslocar(it.n, 1)} disabled={x.prof === 2} className="px-1.5 disabled:opacity-20" aria-label="Descer um nível" title="Descer um nível">→</button>
                      </>}</td>
                      <td className="px-2 py-1 min-w-[260px]" style={{ paddingLeft: 8 + (x?.prof || 0) * 18 }}><input value={it.nome} disabled={!x} onChange={(e) => mudar(it.n, { nome: e.target.value })} className={`input !py-1 !px-2 !text-xs ${x?.prof === 0 ? "font-bold" : ""}`} aria-label="Nome da etapa" /></td>
                      {x?.temFilhos ? <td colSpan={4} className="px-2 py-1 text-muteddim">calculado pelos itens de dentro</td> : <>
                        {["inicio", "fim"].map((c) => (
                          <td key={c} className="px-2 py-1"><div className="flex gap-1 items-center"><CampoData valor={it[c]} disabled={!x} onSalvar={(v) => mudar(it.n, { [c]: v })} className={`!w-[94px] !py-1 !px-2 !text-xs ${x && !it.inicio && !it.fim ? "!border-amber" : ""}`} rotulo={c === "inicio" ? "Início" : "Término"} />
                            {x && c === "fim" && <BotaoPeriodo inicio={it.inicio} fim={it.fim} onEscolher={(i, f) => mudar(it.n, { inicio: i, fim: f })} />}</div>
                            {x && horaAHora && <CampoHora valor={it[c === "inicio" ? "horaInicio" : "horaFim"]} onSalvar={(v) => mudar(it.n, { [c === "inicio" ? "horaInicio" : "horaFim"]: v })} className="!w-[62px] !py-1 !px-2 !text-xs mt-1" rotulo={c === "inicio" ? "Hora de início" : "Hora de término"} />}
                          </td>
                        ))}
                        <td className="px-2 py-1"><input type="number" min={0} max={100} value={it.percentual ?? ""} disabled={!x} onChange={(e) => mudar(it.n, { percentual: e.target.value === "" ? null : Math.min(100, Math.max(0, Math.round(Number(e.target.value)))) })} className="input !w-16 !py-1 !px-2 !text-xs" aria-label="Percentual" /></td>
                        <td className="px-2 py-1"><Select value={it.status} disabled={!x} onChange={(e) => mudar(it.n, { status: e.target.value })} className="input !w-auto !py-1 !px-2 !text-xs" aria-label="Status"><option value="">Pelo %</option>{STATUS.map(([v, l]) => <option key={v} value={v}>{l}</option>)}</Select></td>
                      </>}
                      <td className="px-2 py-1"><input value={it.responsavel} disabled={!x} list="sugestoes-responsavel" onChange={(e) => mudar(it.n, { responsavel: e.target.value })} className="input !py-1 !px-2 !text-xs min-w-[110px]" aria-label="Responsável" /></td>
                      <td className="px-2 py-1"><Select value={it.equipes.length > 1 ? "__varias" : it.equipes[0] || ""} disabled={!x} onChange={(e) => { if (e.target.value !== "__varias") mudar(it.n, { equipes: e.target.value ? [e.target.value] : [] }); }} className="input !w-auto !py-1 !px-2 !text-xs" aria-label="Equipe" title={it.equipeDoc ? `No documento: ${it.equipeDoc}` : ""}>
                        <option value="">{it.equipeDoc && !it.equipes.length ? `? ${it.equipeDoc}` : "—"}</option>
                        {it.equipes.length > 1 && <option data-fixo value="__varias">{it.equipes.join(", ")}</option>}
                        {AREAS.map((a) => <option key={a} value={a}>{a}</option>)}
                      </Select></td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </>}

        {erro && <Aviso tipo="erro">{erro}</Aviso>}
        <div className="text-[11px] text-muteddim">O conteúdo do documento é enviado à IA (Anthropic) só para leitura. Nada é gravado antes de você clicar em Importar.</div>
      </div>
    </Modal>
  );
}
// Dependência ENTRE PIs: a etapa deste PI passa a depender de uma etapa (macro ou sub) de outro PI.
// Obras do mesmo contrato aparecem primeiro; qualquer outro PI também pode ser escolhido.
function ModalDepExterna({ destino, piAtual, pis, etapas, jaTem = [], onFechar, onEscolher }) {
  const contrato = piAtual?.pi_pai_id || piAtual?.id;
  const doContrato = (p) => p.id !== piAtual?.id && contrato && (p.pi_pai_id === contrato || p.id === contrato);
  const comEtapas = new Set(etapas.map((e) => e.pi_id));
  const ord = (a, b) => String(a.codigo).localeCompare(String(b.codigo), "pt-BR", { numeric: true });
  const irmaos = pis.filter((p) => doContrato(p) && comEtapas.has(p.id)).sort(ord);
  const outros = pis.filter((p) => p.id !== piAtual?.id && !doContrato(p) && comEtapas.has(p.id)).sort(ord);
  const [piId, setPiId] = useState(irmaos[0]?.id || "");
  const [etapaId, setEtapaId] = useState("");
  const [salvando, setSalvando] = useState(false);
  const porOrdem = (a, b) => (a.ordem ?? 999999) - (b.ordem ?? 999999) || String(a.created_at || "").localeCompare(String(b.created_at || ""));
  const doPi = etapas.filter((e) => e.pi_id === piId);
  const macros = doPi.filter((e) => !e.parent_etapa_id).sort(porOrdem);
  const fmt = (iso) => (iso ? iso.split("-").reverse().join("/") : "—");
  return (
    <Modal titulo="Depender de etapa de outro PI" onFechar={onFechar} largura="max-w-lg" confirmarAoFechar={false}
      rodape={<>
        <button onClick={onFechar} className="btn btn-fantasma">Cancelar</button>
        <button onClick={async () => { setSalvando(true); await onEscolher(etapaId); setSalvando(false); }} disabled={!etapaId || salvando} className="btn btn-primario">
          {salvando ? <><Spinner /> Salvando...</> : "Criar dependência"}
        </button>
      </>}>
      <div className="flex flex-col gap-3">
        <div className="text-sm text-muted"><strong className="text-textmain">{piAtual?.codigo} · {destino.nome}</strong> vai depender de:</div>
        <Campo rotulo="PI">
          <Select value={piId} onChange={(e) => { setPiId(e.target.value); setEtapaId(""); }} className="input">
            <option value="">— escolher PI —</option>
            {irmaos.length > 0 && <optgroup label="Obras do mesmo contrato">{irmaos.map((p) => <option key={p.id} value={p.id}>{p.codigo} — {p.projeto || p.cliente}</option>)}</optgroup>}
            {outros.length > 0 && <optgroup label="Outros PIs">{outros.map((p) => <option key={p.id} value={p.id}>{p.codigo} — {p.cliente}{p.projeto ? ` · ${p.projeto}` : ""}</option>)}</optgroup>}
          </Select>
        </Campo>
        {piId && (
          <Campo rotulo="Etapa (macro ou sub-etapa)">
            <select value={etapaId} onChange={(e) => setEtapaId(e.target.value)} className="input">
              <option value="">— escolher etapa —</option>
              {macros.flatMap((m) => [m, ...doPi.filter((s) => s.parent_etapa_id === m.id).sort(porOrdem)]).map((e) => (
                <option key={e.id} value={e.id} disabled={jaTem.includes(e.id)}>
                  {e.parent_etapa_id ? "    ↳ " : ""}{e.nome} ({fmt(e.data_prevista_inicio)} → {fmt(e.data_prevista_fim)}){jaTem.includes(e.id) ? " · já vinculada" : ""}
                </option>
              ))}
            </select>
          </Campo>
        )}
        {!irmaos.length && !outros.length && <Aviso tipo="info">Nenhum outro PI com cronograma.</Aviso>}
        <div className="text-xs text-muteddim">A dependência aparece nos dois cronogramas: aqui como "depende de" e no outro PI como "libera". O sistema impede ciclos.</div>
      </div>
    </Modal>
  );
}
// Parada/shutdown do cliente no PI (pis.periodos_cliente). Aparece em verde transparente no cronograma.
function ModalPeriodosCliente({ pi, usuario, onFechar, onSalvo }) {
  const { avisar } = useToast();
  const [lista, setLista] = useState(() => (Array.isArray(pi.periodos_cliente) ? pi.periodos_cliente : []).map((p) => ({ ...p })));
  const [salvando, setSalvando] = useState(false);
  const [todos, setTodos] = useState(false); // aplicar em todos os PIs do mesmo cliente
  const [modo, setModo] = useState("incluir"); // incluir (soma às paradas de cada PI) | substituir
  const mudar = (i, campo, v) => setLista((p) => p.map((x, k) => (k === i ? { ...x, [campo]: v } : x)));
  const invalido = lista.some((p) => !p.inicio || !p.fim || p.fim < p.inicio || !dataPlausivel(p.inicio) || !dataPlausivel(p.fim));
  const salvar = async () => {
    setSalvando(true);
    const valor = lista.map((p) => ({ tipo: "parada", inicio: p.inicio, fim: p.fim, descricao: (p.descricao || "").trim() })).sort((a, b) => a.inicio.localeCompare(b.inicio));
    let error = null, colunasIgnoradas = null, qtd = 1;
    if (!todos || !pi.cliente) {
      ({ error, colunasIgnoradas } = await gravarTolerante({ periodos_cliente: valor }, (d) => supabase.from("pis").update(d).eq("id", pi.id)));
    } else {
      const { data: alvos, error: e1 } = await supabase.from("pis").select("id, periodos_cliente").eq("cliente", pi.cliente);
      error = e1; qtd = (alvos || []).length;
      for (const a of alvos || []) {
        if (error) break;
        let nova = valor;
        if (modo === "incluir" && a.id !== pi.id) {
          const atuais = (Array.isArray(a.periodos_cliente) ? a.periodos_cliente : []).filter((x) => x?.tipo !== "disponibilidade");
          nova = [...atuais, ...valor.filter((v) => !atuais.some((x) => x.inicio === v.inicio && x.fim === v.fim))].sort((x, y) => (x.inicio || "").localeCompare(y.inicio || ""));
        }
        const r = await gravarTolerante({ periodos_cliente: nova }, (d) => supabase.from("pis").update(d).eq("id", a.id));
        error = r.error; colunasIgnoradas = r.colunasIgnoradas;
      }
    }
    setSalvando(false);
    if (error) { avisar(`Não foi possível salvar: ${error.message}`, "erro", 7000); return; }
    if (colunasIgnoradas?.includes("periodos_cliente")) { avisar("Rode o script periodos-cliente.sql no Supabase para gravar os períodos.", "erro", 9000); return; }
    registrarLog(usuario, "Alterou parada/shutdown do cliente", `${todos ? `${modo} em ${qtd} PIs de ${pi.cliente}` : pi.codigo} — ${valor.map((p) => `${p.inicio}→${p.fim}`).join("; ") || "nenhum"}`);
    avisar(todos ? `Parada/shutdown ${modo === "incluir" ? "incluída" : "substituída"} em ${qtd} PIs de ${pi.cliente}.` : "Parada/shutdown salva.");
    onSalvo?.(); onFechar();
  };
  return (
    <Modal titulo={`Parada / shutdown do cliente — ${pi.codigo}`} onFechar={onFechar} largura="max-w-2xl"
      rodape={<>
        <button onClick={onFechar} className="btn btn-fantasma">Cancelar</button>
        <button onClick={salvar} disabled={invalido || salvando} className="btn btn-primario">{salvando ? <><Spinner /> Salvando...</> : "Salvar"}</button>
      </>}>
      <div className="flex flex-col gap-2">
        <div className="text-sm text-muted">Períodos de parada/shutdown do cliente. Ficam marcados em verde transparente no cronograma. Marque abaixo para aplicar em todos os PIs do mesmo cliente. Nas obras de um contrato, as paradas do PI Pai também aparecem.</div>
        {lista.map((p, i) => (
          <div key={i} className="grid grid-cols-2 md:grid-cols-[1fr_1fr_auto_1.8fr_auto] gap-2 items-end rounded-xl border border-line p-2.5">
            <Campo rotulo="Início"><CampoData valor={p.inicio} onSalvar={(v) => mudar(i, "inicio", v)} rotulo="Início" /></Campo>
            <Campo rotulo="Fim"><CampoData valor={p.fim} onSalvar={(v) => mudar(i, "fim", v)} rotulo="Fim" /></Campo>
            <BotaoPeriodo inicio={p.inicio} fim={p.fim} className="!h-10 !px-3" onEscolher={(a, b) => setLista((l) => l.map((x, k) => (k === i ? { ...x, inicio: a, fim: b } : x)))} />
            <Campo rotulo="Descrição (opcional)"><input value={p.descricao || ""} onChange={(e) => mudar(i, "descricao", e.target.value)} className="input" placeholder="Ex: shutdown anual da linha 3" /></Campo>
            <button onClick={() => setLista((x) => x.filter((_, k) => k !== i))} className="btn btn-fantasma text-red !py-2" aria-label="Remover período">✕</button>
            {p.inicio && p.fim && p.fim < p.inicio && <div className="col-span-full text-xs text-red">O fim precisa ser depois do início.</div>}
          </div>
        ))}
        {!lista.length && <div className="text-sm text-muteddim py-2">Nenhum período cadastrado.</div>}
        {pi.cliente && <div className="rounded-xl border border-line p-2.5 flex flex-col gap-1.5 text-sm">
          <label className="flex items-center gap-2 font-semibold"><input type="checkbox" checked={todos} onChange={(e) => setTodos(e.target.checked)} /> Aplicar em todos os PIs do cliente "{pi.cliente}"</label>
          {todos && <div className="flex flex-col gap-1 pl-6">
            <label className="flex items-center gap-2"><input type="radio" name="modoParada" checked={modo === "incluir"} onChange={() => setModo("incluir")} /> Incluir: soma estas paradas às que cada PI já tem</label>
            <label className="flex items-center gap-2"><input type="radio" name="modoParada" checked={modo === "substituir"} onChange={() => setModo("substituir")} /> Substituir: todos os PIs do cliente ficam exatamente com esta lista</label>
          </div>}
        </div>}
        <button onClick={() => setLista((x) => [...x, { tipo: "parada", inicio: "", fim: "", descricao: "" }])} className="btn btn-contorno btn-sm self-start">+ Adicionar período</button>
      </div>
    </Modal>
  );
}
// Nova rota (do zero ou copiando a base / outra rota) e renomear
const CAMPOS_FORA_DA_COPIA = ["id", "created_at", "updated_at", "rota_id", "parent_etapa_id", "calculada", "datasInvalidas", "nivel", "percentual_atualizado_em", "rota_inativa"];
function ModalRota({ modo, rota, pi, rotasDoPi, usuario, etapasBrutas, dependencias, onFechar, onSalvo }) {
  const { avisar } = useToast();
  const letras = "BCDEFGHIJKLMNOPQRSTUVWXYZ";
  const proxima = letras.split("").find((l) => !rotasDoPi.some((r) => r.nome.trim().toUpperCase().startsWith(`ROTA ${l}`))) || String(rotasDoPi.length + 2);
  const [nome, setNome] = useState(rota?.nome || `Rota ${proxima}`);
  const [descricao, setDescricao] = useState(rota?.descricao || "");
  const [origem, setOrigem] = useState("base"); // "zero" | "base" | id de rota
  const [salvando, setSalvando] = useState(false);
  const salvar = async () => {
    setSalvando(true);
    try {
      if (modo === "editar") {
        const { error } = await supabase.from("cronograma_rotas").update({ nome: nome.trim(), descricao: descricao.trim() || null }).eq("id", rota.id);
        if (error) throw error;
        avisar("Rota atualizada."); onSalvo(rota.id); return;
      }
      const { data: nova, error } = await supabase.from("cronograma_rotas")
        .insert({ pi_id: pi.id, nome: nome.trim(), descricao: descricao.trim() || null, copiada_de: origem === "zero" ? null : origem, criada_por: usuario.id }).select("id").single();
      if (error) throw new Error(/cronograma_rotas/.test(error.message) ? "rode o script cronograma-rotas.sql no Supabase." : error.message);
      let qtd = 0;
      if (origem !== "zero") {
        const fonte = etapasBrutas.filter((e) => e.pi_id === pi.id && (e.rota_id || null) === (origem === "base" ? null : origem));
        const mapa = {};
        const limpar = (e) => { const c = { ...e }; CAMPOS_FORA_DA_COPIA.forEach((k) => delete c[k]); return c; };
        // copia nível por nível (macro → sub → detalhamento), ligando cada item ao pai copiado
        let nivel = fonte.filter((e) => !e.parent_etapa_id);
        for (let n = 0; n < 4 && nivel.length; n++) {
          const linhas = nivel.map((e) => ({ ...limpar(e), rota_id: nova.id, parent_etapa_id: e.parent_etapa_id ? mapa[e.parent_etapa_id] : null }));
          const { data: criadas, error: e2 } = await supabase.from("etapas").insert(linhas).select("id");
          if (e2) throw e2;
          nivel.forEach((e, i) => { mapa[e.id] = criadas[i].id; });
          qtd += criadas.length;
          const ids = new Set(nivel.map((e) => e.id));
          nivel = fonte.filter((e) => ids.has(e.parent_etapa_id));
        }
        // dependências entre etapas da própria rota de origem
        const deps = dependencias.filter((d) => mapa[d.etapa_id] && mapa[d.depende_de_etapa_id]).map((d) => ({ etapa_id: mapa[d.etapa_id], depende_de_etapa_id: mapa[d.depende_de_etapa_id] }));
        if (deps.length) { const { error: e3 } = await supabase.from("etapa_dependencias").insert(deps); if (e3) throw e3; }
      }
      registrarLog(usuario, "Criou rota de cronograma", `${pi.codigo} — ${nome.trim()} (${origem === "zero" ? "do zero" : origem === "base" ? "cópia da base" : `cópia de ${rotasDoPi.find((r) => r.id === origem)?.nome}`}, ${qtd} etapas)`);
      avisar(`${nome.trim()} criada${qtd ? ` com ${qtd} etapas` : ""}.`);
      onSalvo(nova.id);
    } catch (e) { avisar(`Não foi possível salvar: ${e.message}`, "erro", 8000); }
    setSalvando(false);
  };
  return (
    <Modal titulo={modo === "editar" ? `Renomear ${rota?.nome}` : `Nova rota — ${pi.codigo}`} onFechar={onFechar} largura="max-w-lg"
      rodape={<>
        <button onClick={onFechar} className="btn btn-fantasma">Cancelar</button>
        <button onClick={salvar} disabled={salvando || !nome.trim()} className="btn btn-primario">{salvando ? <><Spinner /> Salvando...</> : modo === "editar" ? "Salvar" : "Criar rota"}</button>
      </>}>
      <div className="flex flex-col gap-3">
        <Campo rotulo="Nome"><input value={nome} onChange={(e) => setNome(e.target.value)} className="input" maxLength={40} /></Campo>
        <Campo rotulo="Situação em que se aplica (opcional)"><input value={descricao} onChange={(e) => setDescricao(e.target.value)} className="input" placeholder="Ex: se a parada do cliente for adiada para março" /></Campo>
        {modo === "nova" && (
          <Campo rotulo="Começar a partir de">
            <Select value={origem} onChange={(e) => setOrigem(e.target.value)} className="input">
              <option data-fixo value="base">Cópia da rota A · Base</option>
              {rotasDoPi.map((r) => <option key={r.id} value={r.id}>Cópia da {r.nome}</option>)}
              <option data-fixo value="zero">Do zero (vazia)</option>
            </Select>
          </Campo>
        )}
        {modo === "nova" && origem !== "zero" && <div className="text-xs text-muted">Copia etapas, sub-etapas, detalhamentos, datas, status, equipes e dependências internas. Alocações de recursos e dependências com outros PIs não são copiadas.</div>}
      </div>
    </Modal>
  );
}