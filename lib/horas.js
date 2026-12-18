import { JORNADA, FERIADOS_EXTRAS } from "./constantes";

// Horas normais / extras de um lançamento:
// aprovado usa o que o aprovador definiu; pendente conta tudo como normal;
// check-in ainda aberto (sem saída) não soma nada.
export function horasDoLancamento(a) {
  if (a.entrada && !a.saida) return { normais: 0, extras: 0, aberto: true };
  if (a.status === "aprovado") return { normais: Number(a.horas_normais ?? a.horas_totais) || 0, extras: Number(a.horas_extras) || 0 };
  return { normais: Number(a.horas_totais) || 0, extras: 0 };
}

export const fmtH = (n, casas = 2) => `${(Number(n) || 0).toLocaleString("pt-BR", { maximumFractionDigits: casas })} h`;

// ---------------- almoço (desconto automático) ----------------
// Intervalo padrão 12:00–13:00 (editável em Configurações → Jornada). Desconta só a parte
// do trabalho que cai dentro do intervalo: quem trabalhou 07–12 não perde nada; 07–17 perde 1 h.
const paraMin = (hhmm) => { const [h, m] = String(hhmm || "0:0").split(":").map(Number); return (h || 0) * 60 + (m || 0); };
const sobreposicao = (a1, a2, b1, b2) => Math.max(0, Math.min(a2, b2) - Math.max(a1, b1));

// horários "HH:MM" do lançamento manual → { brutas, almoco, liquidas, viraDia } (em horas)
export function horasComAlmoco(inicio, fim) {
  if (!inicio || !fim) return { brutas: 0, almoco: 0, liquidas: 0, viraDia: false };
  const ini = paraMin(inicio);
  let f = paraMin(fim);
  const viraDia = f < ini;
  if (viraDia) f += 24 * 60;
  const a1 = paraMin(JORNADA.almocoInicio), a2 = paraMin(JORNADA.almocoFim);
  // o intervalo de almoço do mesmo dia e, se virou a noite, o do dia seguinte
  const almocoMin = sobreposicao(ini, f, a1, a2) + sobreposicao(ini, f, a1 + 1440, a2 + 1440);
  const brutas = (f - ini) / 60, almoco = almocoMin / 60;
  return { brutas, almoco, liquidas: Math.max(0, brutas - almoco), viraDia };
}

// check-in/check-out (datas ISO) → horas descontando o almoço de cada dia trabalhado
export function horasPontoComAlmoco(entradaISO, saidaISO) {
  const ini = new Date(entradaISO).getTime(), fim = new Date(saidaISO).getTime();
  if (!(fim > ini)) return 0;
  let almocoMs = 0;
  const d = new Date(ini); d.setHours(0, 0, 0, 0);
  for (; d.getTime() <= fim; d.setDate(d.getDate() + 1)) {
    const base = d.getTime();
    almocoMs += sobreposicao(ini, fim, base + paraMin(JORNADA.almocoInicio) * 60000, base + paraMin(JORNADA.almocoFim) * 60000);
  }
  return Math.max(0, (fim - ini - almocoMs) / 3600000);
}

// ---------------- divisão do dia entre PIs ----------------
// Divide `total` horas igualmente em `n` partes, em blocos de 15 min; a sobra vai para a última
// (assim a soma sempre bate com o total do dia).
export function dividirHoras(total, n) {
  if (!n) return [];
  const quartos = Math.round(total * 4); // total em blocos de 15 min
  const base = Math.floor(quartos / n);
  return Array.from({ length: n }, (_, i) => (i === n - 1 ? quartos - base * (n - 1) : base) / 4);
}
// reparte horas normais/extras do dia entre os PIs, proporcional às horas de cada um
export function repartirNormaisExtras(horasPorPi, normaisDia) {
  const total = horasPorPi.reduce((s, h) => s + h, 0) || 1;
  let restante = Math.round(normaisDia * 100) / 100;
  return horasPorPi.map((h, i) => {
    const ultimo = i === horasPorPi.length - 1;
    const normais = ultimo ? Math.min(h, Math.max(0, restante)) : Math.min(h, Math.round((h * normaisDia / total) * 100) / 100);
    restante = Math.round((restante - normais) * 100) / 100;
    return { normais, extras: Math.round((h - normais) * 100) / 100 };
  });
}

// ======================= PREVISÃO DE HORAS (equipes de campo) =======================
// Faixas de hora: normais (dias úteis na jornada) · extras em dia útil · extras sábado · extras domingo/feriado.
// Custo: normais × valor normal · extras úteis e sábado × HE 50% · domingo/feriado × HE 100%.
export const FAIXAS_HORA = [["normais", "Normais"], ["extrasUtil", "Extras (dia útil)"], ["extrasSab", "Extras sábado"], ["extrasDom", "Extras dom./feriado"]];
export const JORNADAS_PREVISAO = { "8h": "8h/dia — seg a sex", "44h": "44h — seg a qui 9h, sex 8h" };
export const DIAS_SEMANA_CURTO = ["Dom", "Seg", "Ter", "Qua", "Qui", "Sex", "Sáb"];
const isoD = (d) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
function pascoa(ano) {
  const a = ano % 19, b = Math.floor(ano / 100), c = ano % 100, d = Math.floor(b / 4), e = b % 4, f = Math.floor((b + 8) / 25);
  const g = Math.floor((b - f + 1) / 3), h = (19 * a + b - d - g + 15) % 30, i = Math.floor(c / 4), k = c % 4, l = (32 + 2 * e + 2 * i - h - k) % 7;
  const m = Math.floor((a + 11 * h + 22 * l) / 451), mes = Math.floor((h + l - 7 * m + 114) / 31), dia = ((h + l - 7 * m + 114) % 31) + 1;
  return new Date(ano, mes - 1, dia);
}
const cacheFeriados = new Map();
// feriados nacionais + SP + extras de Configurações (mesma regra do Cronograma): Map iso → nome
export function feriadosDoAnoMap(ano) {
  const chave = `${ano}|${JSON.stringify(FERIADOS_EXTRAS)}`;
  if (cacheFeriados.has(chave)) return cacheFeriados.get(chave);
  const p = pascoa(ano), mais = (n) => { const d = new Date(p); d.setDate(d.getDate() + n); return isoD(d); };
  const m = new Map([[`${ano}-01-01`, "Confraternização"], [`${ano}-04-21`, "Tiradentes"], [`${ano}-05-01`, "Dia do Trabalho"], [`${ano}-07-09`, "Revolução Constitucionalista (SP)"],
    [`${ano}-09-07`, "Independência"], [`${ano}-10-12`, "N. Sra. Aparecida"], [`${ano}-11-02`, "Finados"], [`${ano}-11-15`, "Proclamação da República"],
    [`${ano}-11-20`, "Consciência Negra"], [`${ano}-12-25`, "Natal"], [mais(-47), "Carnaval"], [mais(-46), "Carnaval"], [mais(-2), "Sexta-feira Santa"], [mais(60), "Corpus Christi"]]);
  FERIADOS_EXTRAS.forEach((f) => { const d = String(f.data || ""); if (/^\d{2}-\d{2}$/.test(d)) m.set(`${ano}-${d}`, f.nome); else if (d.startsWith(`${ano}-`)) m.set(d, f.nome); });
  cacheFeriados.set(chave, m);
  return m;
}
export const ehFeriado = (iso) => feriadosDoAnoMap(Number(String(iso).slice(0, 4))).has(String(iso).slice(0, 10));
// tipo do dia: "util" | "sab" | "dom" (domingo ou feriado)
export function tipoDoDia(iso) {
  const w = new Date(`${String(iso).slice(0, 10)}T12:00:00`).getDay();
  return ehFeriado(iso) || w === 0 ? "dom" : w === 6 ? "sab" : "util";
}
const jornadaDoDia = (jornada, w) => (jornada === "44h" ? (w >= 1 && w <= 4 ? 9 : w === 5 ? 8 : 0) : w >= 1 && w <= 5 ? 8 : 0);

// horas de UMA previsão (× quantidade), só dentro de [de, ate] se informado. Devolve também os dias trabalhados.
export function horasDaPrevisao(p, de = null, ate = null) {
  const r = { normais: 0, extrasUtil: 0, extrasSab: 0, extrasDom: 0, dias: 0, diasUteis: 0, diasSab: 0, diasDom: 0, porMes: {} };
  if (!p?.inicio || !p?.fim) return r;
  const ini = de && de > p.inicio ? de : p.inicio, fim = ate && ate < p.fim ? ate : p.fim;
  if (fim < ini) return r;
  const dias = Array.isArray(p.dias_semana) ? p.dias_semana.map(Number) : [1, 2, 3, 4, 5];
  const q = Math.max(1, Number(p.quantidade) || 1), hFds = Number(p.horas_fds ?? 8) || 0, hEx = Number(p.extras_dia_util) || 0;
  const d = new Date(`${ini}T12:00:00`), dFim = new Date(`${fim}T12:00:00`);
  for (let n = 0; d <= dFim && n < 4000; n++, d.setDate(d.getDate() + 1)) {
    const iso = isoD(d), w = d.getDay(), fer = ehFeriado(iso), mes = iso.slice(0, 7);
    let add = null;
    if (fer) { if (p.trabalha_feriado) add = ["extrasDom", hFds, "diasDom"]; }
    else if (!dias.includes(w)) continue;
    else if (w === 0) add = ["extrasDom", hFds, "diasDom"];
    else if (w === 6) add = ["extrasSab", hFds, "diasSab"];
    else {
      const hn = jornadaDoDia(p.jornada, w);
      r.normais += hn * q; r.extrasUtil += hEx * q; r.dias++; r.diasUteis++;
      const pm = (r.porMes[mes] ||= { normais: 0, extrasUtil: 0, extrasSab: 0, extrasDom: 0 }); pm.normais += hn * q; pm.extrasUtil += hEx * q;
      continue;
    }
    if (!add) continue;
    r[add[0]] += add[1] * q; r[add[2]]++; r.dias++;
    const pm = (r.porMes[mes] ||= { normais: 0, extrasUtil: 0, extrasSab: 0, extrasDom: 0 }); pm[add[0]] += add[1] * q;
  }
  return r;
}
// lançamento realizado nas mesmas faixas: sábado → extras sábado; domingo/feriado → extras dom/feriado
export function faixasDoLancamento(a) {
  const h = horasDoLancamento(a), t = tipoDoDia(a.data), tot = h.normais + h.extras;
  if (t === "sab") return { normais: 0, extrasUtil: 0, extrasSab: tot, extrasDom: 0 };
  if (t === "dom") return { normais: 0, extrasUtil: 0, extrasSab: 0, extrasDom: tot };
  return { normais: h.normais, extrasUtil: h.extras, extrasSab: 0, extrasDom: 0 };
}
// custo (R$) das faixas, com a tabela custos_hora: [{ tipo, empresa_terceira_id, funcao, valor_normal, valor_extra50, valor_extra100 }]
export function valorHora(custos, { tipo, empresaId, funcao }) {
  const f = String(funcao || "").trim().toLowerCase();
  const c = custos.find((x) => x.tipo === tipo && (tipo === "propria" || x.empresa_terceira_id === empresaId) && String(x.funcao || "").trim().toLowerCase() === f);
  if (!c) return null;
  const n = Number(c.valor_normal) || 0;
  return { normal: n, extra50: c.valor_extra50 === null || c.valor_extra50 === undefined || c.valor_extra50 === "" ? n * 1.5 : Number(c.valor_extra50), extra100: c.valor_extra100 === null || c.valor_extra100 === undefined || c.valor_extra100 === "" ? n * 2 : Number(c.valor_extra100) };
}
export function custoDasFaixas(fx, vh) {
  if (!vh) return null;
  return fx.normais * vh.normal + (fx.extrasUtil + fx.extrasSab) * vh.extra50 + fx.extrasDom * vh.extra100;
}
// custos por hora: somente master, diretor e gerentes (o banco também bloqueia — custos_hora / eh_ver_custos)
export const PERFIS_CUSTOS = ["master", "diretor", "gerente", "gerente_equipes", "gerente_processo"];
export const podeVerCustos = (u) => PERFIS_CUSTOS.includes(u?.perfil);
export const fmtR$ = (v) => (v === null || v === undefined ? "—" : `R$ ${Number(v).toLocaleString("pt-BR", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`);
