"use client";

import { Fragment, useEffect, useMemo, useState } from "react";
import { useAuth } from "../../../lib/AuthContext";
import { horasDaPrevisao, faixasDoLancamento, FAIXAS_HORA, valorHora, custoDasFaixas, podeVerCustos, fmtR$ } from "../../../lib/horas";
import { STATUS_OPERACIONAL, statusDoPi, operacionalDoPi } from "../../../lib/constantes";
import { useTabela } from "../../../lib/dados";
import { hojeISO, addDias, isoLocal, dataLocal, formatarData, horaCurta } from "../../../lib/datas";
import { horasDoLancamento, fmtH } from "../../../lib/horas";
import PainelShell from "../../../components/PainelShell";
import { AbasRelatorios, Segmentado, FiltroMulti, listaPis, passa, disponiveis, BotaoLimpar } from "../../../components/ui";
import { CabecalhoPagina, EstadoVazio, Esqueleto, Campo } from "../../../components/ui";
import Icone from "../../../components/Icone";
import { gerarExcelTabela } from "../../../lib/pdfRdo";

const PROPRIA = "__propria__"; // filtro "mão de obra própria" (sem empresa terceira)
const AGRUPAR = [["pessoa", "Pessoa"], ["pi", "PI"], ["cliente", "Cliente"], ["empresa", "Empresa"], ["", "Sem agrupar"]];
const SOMAR = [["total", "Total"], ["normais", "Normais"], ["extras", "Extras"]];
const DIAS_SEMANA = ["D", "S", "T", "Q", "Q", "S", "S"];

function periodoRapido(tipo) {
  const hoje = new Date();
  const h = hojeISO();
  if (tipo === "semana") { const d = new Date(hoje); d.setDate(d.getDate() - ((d.getDay() + 6) % 7)); return [isoLocal(d), h]; }
  if (tipo === "mes") return [isoLocal(new Date(hoje.getFullYear(), hoje.getMonth(), 1)), h];
  if (tipo === "mes_passado") return [isoLocal(new Date(hoje.getFullYear(), hoje.getMonth() - 1, 1)), isoLocal(new Date(hoje.getFullYear(), hoje.getMonth(), 0))];
  return [addDias(h, -29), h];
}
function diasEntre(de, ate) {
  const out = [];
  for (let d = de; d <= ate && out.length < 400; d = addDias(d, 1)) out.push(d);
  return out;
}
const num = (n) => (Number(n) || 0).toLocaleString("pt-BR", { maximumFractionDigits: 2 });

export default function ControleHorasPage() {
  const { dados: apontamentos, carregando } = useTabela("apontamentos_horas", { order: { coluna: "data" } });
  const { dados: pis } = useTabela("pis", { order: { coluna: "codigo" } });
  const { dados: usuarios } = useTabela("usuarios");
  const { dados: recursos } = useTabela("recursos", { order: { coluna: "nome" } });
  const { dados: empresas } = useTabela("empresas_terceiras", { order: { coluna: "nome" } });

  const [de, setDe] = useState(periodoRapido("mes")[0]);
  const [ate, setAte] = useState(hojeISO());
  const [piId, setPiId] = useState([]);
  const [cliente, setCliente] = useState([]);
  const [empresaId, setEmpresaId] = useState([]);
  const [recursoId, setRecursoId] = useState([]);
  const [status, setStatus] = useState([]); // vazio = aprovadas e pendentes
  const [contrato, setContrato] = useState([]); // PI Pai: soma as horas das obras do contrato
  const [agrupar, setAgrupar] = useState("pessoa");
  const [somar, setSomar] = useState("total");
  const [visao, setVisao] = useState("lancadas"); // lancadas | orcadas | previsao | comparativo
  useEffect(() => { const v = new URLSearchParams(window.location.search).get("visao"); if (["previsao", "comparativo", "orcadas"].includes(v)) setVisao(v); }, []);

  const clientes = [...new Set(pis.map((p) => p.cliente).filter(Boolean))].sort();
  const recursosMaoDeObra = recursos.filter((r) => r.usuario_id && (r.tipo === "mao_obra_propria" || r.tipo === "mao_obra_terceira"));

  // cada lançamento enriquecido com pessoa, recurso, empresa, PI e horas
  const linhas = useMemo(() => apontamentos
    .filter((a) => a.status !== "rejeitado")
    .map((a) => {
      // horas de recurso sem usuário (equipamento, veículo...): o "nome" é o do recurso
      const recurso = (a.recurso_id && recursos.find((r) => r.id === a.recurso_id)) || (a.usuario_id ? recursos.find((r) => r.usuario_id === a.usuario_id) : null);
      const pessoa = usuarios.find((u) => u.id === a.usuario_id) || (recurso ? { id: `r-${recurso.id}`, nome: recurso.nome, funcao: recurso.atributos?.funcao || "Recurso" } : undefined);
      const empresa = empresas.find((e) => e.id === recurso?.empresa_terceira_id);
      const pi = pis.find((p) => p.id === a.pi_id);
      const h = horasDoLancamento(a);
      return {
        ...a, pessoa, recurso, empresa, pi, ...h, total: h.normais + h.extras,
        nomeEmpresa: empresa?.nome || (recurso?.tipo === "mao_obra_terceira" || pessoa?.perfil === "terceiro" ? pessoa?.empresa_terceira || "Terceiro (sem empresa)" : "Contric (própria)"),
      };
    }), [apontamentos, usuarios, recursos, empresas, pis]);

  // filtros encadeados: as opções de cada filtro vêm dos lançamentos que passam pelos OUTROS filtros
  const chaveEmpresa = (l) => (l.empresa ? l.empresa.id : l.nomeEmpresa === "Contric (própria)" ? PROPRIA : null);
  const testes = {
    pi: (l) => passa(piId, l.pi_id),
    cliente: (l) => passa(cliente, l.pi?.cliente),
    empresa: (l) => passa(empresaId, chaveEmpresa(l)),
    recurso: (l) => passa(recursoId, l.recurso?.id),
    status: (l) => passa(status, l.status),
    contrato: (l) => passa(contrato, l.pi?.pi_pai_id),
  };
  const contratos = pis.filter((p) => pis.some((f) => f.pi_pai_id === p.id));
  const noPeriodo = linhas.filter((l) => l.data >= de && l.data <= ate);
  const exceto = (k) => new Set(noPeriodo.filter((l) => Object.entries(testes).every(([n, t]) => n === k || t(l))).map((l) => ({
    pi: l.pi_id, cliente: l.pi?.cliente, empresa: chaveEmpresa(l), recurso: l.recurso?.id, status: l.status, contrato: l.pi?.pi_pai_id }[k])));
  const filtradas = noPeriodo.filter((l) => Object.values(testes).every((t) => t(l)))
    .sort((a, b) => a.data.localeCompare(b.data) || (a.pessoa?.nome || "").localeCompare(b.pessoa?.nome || ""));

  const chaveGrupo = (l, g = agrupar) => g === "pi" ? l.pi?.codigo || "—" : g === "cliente" ? l.pi?.cliente || "—" : g === "empresa" ? l.nomeEmpresa : g === "pessoa" ? l.pessoa?.nome || "—" : "Todos os lançamentos";
  const detalheGrupo = (l, g = agrupar) => g === "pi" ? l.pi?.cliente : g === "pessoa" ? [l.pessoa?.funcao, l.nomeEmpresa].filter(Boolean).join(" · ") : "";
  const grupos = useMemo(() => {
    const m = new Map();
    filtradas.forEach((l) => {
      const k = chaveGrupo(l, agrupar || "pessoa");
      if (!m.has(k)) m.set(k, { chave: k, detalhe: detalheGrupo(l, agrupar || "pessoa"), itens: [] });
      m.get(k).itens.push(l);
    });
    return [...m.values()].sort((a, b) => a.chave.localeCompare(b.chave));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [filtradas, agrupar]);

  const dias = diasEntre(de, ate);
  const soma = (itens, campo = somar) => itens.reduce((s, l) => s + l[campo], 0);
  const totais = { total: soma(filtradas, "total"), normais: soma(filtradas, "normais"), extras: soma(filtradas, "extras") };
  const pessoasDistintas = new Set(filtradas.map((l) => l.usuario_id)).size;

  // exporta em Excel (.xlsx) com o logo da Contric — antes era CSV, que não aceita imagem
  const [exportando, setExportando] = useState(false);
  const exportar = async () => {
    setExportando(true);
    try {
      const cab = ["Data", "Nome", "Função", "Empresa", "PI", "Cliente", "Projeto", "Início", "Fim", "Normais (h)", "Extras (h)", "Total (h)", "Status"];
      const corpo = filtradas.map((l) => [
        formatarData(l.data), l.pessoa?.nome, l.pessoa?.funcao, l.nomeEmpresa, l.pi?.codigo, l.pi?.cliente, l.pi?.projeto,
        l.entrada ? horaCurta(l.entrada) : l.hora_inicio, l.saida ? horaCurta(l.saida) : l.hora_fim,
        Number(l.normais) || 0, Number(l.extras) || 0, Number(l.total) || 0, l.status,
      ]);
      const blob = await gerarExcelTabela({
        titulo: "CONTROLE DE HORAS", subtitulo: `Período de ${formatarData(de)} a ${formatarData(ate)} · ${filtradas.length} lançamento(s)`,
        cabecalho: cab, linhas: corpo, nomeAba: "Controle de horas",
        larguras: [11, 26, 18, 18, 12, 20, 24, 8, 8, 11, 10, 10, 12], formatos: { 9: "0.00", 10: "0.00", 11: "0.00" },
      });
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a"); a.href = url; a.download = `controle-horas_${de}_a_${ate}.xlsx`; a.click();
      setTimeout(() => URL.revokeObjectURL(url), 2000);
    } catch (e) { window.alert(`Não foi possível exportar: ${e.message}`); }
    setExportando(false);
  };

  const limpar = () => { setPiId([]); setCliente([]); setEmpresaId([]); setRecursoId([]); setStatus([]); setContrato([]); };
  const filtrosAtivos = [piId, cliente, empresaId, recursoId, status, contrato].filter((f) => f.length).length;

  return (
    <PainelShell>
      <div className="p-4 md:p-8">
        <CabecalhoPagina titulo="Relatórios" subtitulo="Orçado × realizado de cada PI e controle das horas lançadas."
          acoes={visao === "lancadas" && <button onClick={exportar} disabled={!filtradas.length || exportando} className="btn btn-contorno"><Icone nome="download" className="w-4 h-4" /> {exportando ? "Gerando..." : "Exportar Excel"}</button>} />
        <AbasRelatorios />
        <div className="max-w-3xl mb-4">
          <Segmentado valor={visao} onChange={setVisao} opcoes={[["lancadas", "Horas lançadas"], ["orcadas", "Horas orçadas"], ["previsao", "Previsão"], ["comparativo", "Previsto × realizado"]]} />
        </div>

        {visao === "previsao" || visao === "comparativo" ? <RelatorioPrevisao modo={visao} pis={pis} recursos={recursos} empresas={empresas} usuarios={usuarios} apontamentos={apontamentos} /> : visao === "orcadas" ? <HorasOrcadas pis={pis} /> : <>
        {/* ---------- filtros ---------- */}
        <div className="cartao p-4 mb-4">
          <div className="grid grid-cols-2 md:grid-cols-4 xl:grid-cols-7 gap-3">
            <Campo rotulo="De"><input type="date" value={de} max={ate} onChange={(e) => setDe(e.target.value)} className="input" /></Campo>
            <Campo rotulo="Até"><input type="date" value={ate} min={de} onChange={(e) => setAte(e.target.value)} className="input" /></Campo>
            <Campo rotulo="PI">
              <FiltroMulti opcoes={disponiveis(listaPis(pis), exceto("pi"), piId)} valor={piId} onChange={setPiId} ariaLabel="Filtrar PI" />
            </Campo>
            <Campo rotulo="Cliente">
              <FiltroMulti opcoes={disponiveis(clientes.map((c) => [c, c]), exceto("cliente"), cliente)} valor={cliente} onChange={setCliente} ariaLabel="Filtrar cliente" />
            </Campo>
            {contratos.length > 0 && (
              <Campo rotulo="Contrato (PI Pai)">
                <FiltroMulti todos="Todos" opcoes={disponiveis(contratos.map((p) => [p.id, `${p.codigo} — ${p.cliente || ""}`, p.projeto]), exceto("contrato"), contrato)} valor={contrato} onChange={setContrato} ariaLabel="Filtrar contrato" />
              </Campo>
            )}
            <Campo rotulo="Empresa terceira">
              <FiltroMulti todos="Todas" valor={empresaId} onChange={setEmpresaId} ariaLabel="Filtrar empresa"
                opcoes={disponiveis([[PROPRIA, "Contric (mão de obra própria)"], ...empresas.map((e) => [e.id, `${e.nome}${e.ativa ? "" : " (inativa)"}`])], exceto("empresa"), empresaId)} />
            </Campo>
            <Campo rotulo="Recurso">
              <FiltroMulti opcoes={disponiveis(recursosMaoDeObra.map((r) => [r.id, r.nome]), exceto("recurso"), recursoId)} valor={recursoId} onChange={setRecursoId} ariaLabel="Filtrar recurso" />
            </Campo>
            <Campo rotulo="Situação">
              <FiltroMulti todos="Aprovadas e pendentes" opcoes={disponiveis([["aprovado", "Aprovadas"], ["pendente", "Pendentes"]], exceto("status"), status)} valor={status} onChange={setStatus} ariaLabel="Filtrar situação" />
            </Campo>
          </div>
          <div className="flex flex-wrap items-center gap-2 mt-3">
            <span className="text-xs text-muted">Período rápido:</span>
            {[["semana", "Esta semana"], ["mes", "Este mês"], ["mes_passado", "Mês passado"], ["30", "Últimos 30 dias"]].map(([v, l]) => (
              <button key={v} onClick={() => { const [a, b] = periodoRapido(v); setDe(a); setAte(b); }} className="chip">{l}</button>
            ))}
            <BotaoLimpar qtd={filtrosAtivos} onClick={limpar} className="ml-auto" />
          </div>
        </div>

        {/* ---------- resumo ---------- */}
        <div className="grid grid-cols-2 md:grid-cols-5 gap-3 mb-4">
          {[["Horas totais", fmtH(totais.total)], ["Normais", fmtH(totais.normais)], ["Extras", fmtH(totais.extras)], ["Lançamentos", filtradas.length], ["Pessoas", pessoasDistintas]].map(([t, v]) => (
            <div key={t} className="cartao p-3.5"><div className="text-xs text-muted">{t}</div><div className="font-head font-bold text-2xl">{v}</div></div>
          ))}
        </div>

        {/* ---------- agrupar / somar ---------- */}
        <div className="flex flex-wrap items-center gap-2 mb-3">
          <span className="text-sm font-semibold">Agrupar por:</span>
          {AGRUPAR.map(([v, l]) => <button key={v} onClick={() => setAgrupar(v)} className={`chip ${agrupar === v ? "chip-ativo" : ""}`}>{l}</button>)}
          <span className="w-px h-5 bg-line mx-1" />
          <span className="text-sm font-semibold">Somar:</span>
          {SOMAR.map(([v, l]) => <button key={v} onClick={() => setSomar(v)} className={`chip ${somar === v ? "chip-ativo" : ""}`}>{l}</button>)}
        </div>

        {carregando && <Esqueleto linhas={4} altura={48} />}
        {!carregando && filtradas.length === 0 && <EstadoVazio icone="relogio" titulo="Nenhum lançamento" texto="Nada encontrado com esses filtros e período." />}

        {filtradas.length > 0 && (
          <>
            {/* ---------- linha do tempo dia a dia ---------- */}
            <section className="cartao mb-6 overflow-hidden">
              <div className="px-4 py-3 border-b border-line flex flex-wrap items-center justify-between gap-2">
                <h2 className="titulo-quadro text-cyan">Dia a dia — horas {SOMAR.find(([v]) => v === somar)[1].toLowerCase()} por dia</h2>
                <span className="text-xs text-muted">{dias.length} dia(s) · passe o mouse numa célula para ver o detalhe</span>
              </div>
              <div className="overflow-auto rolagem-linha-tempo" style={{ maxHeight: "60vh" }}>
                <table className="text-xs border-separate border-spacing-0">
                  <thead className="sticky top-0 z-20 bg-white">
                    <tr>
                      <th className="sticky left-0 z-30 bg-white px-3 py-2 text-left titulo-secao border-b border-r border-line min-w-[220px]">{AGRUPAR.find(([v]) => v === (agrupar || "pessoa"))?.[1] || "Pessoa"}</th>
                      {dias.map((d) => {
                        const dt = dataLocal(d); const fds = dt.getDay() === 0 || dt.getDay() === 6;
                        return (
                          <th key={d} className={`px-1 py-1.5 font-mono font-medium text-center border-b border-line min-w-[44px] ${fds ? "bg-panel text-muteddim" : "text-muted"} ${d === hojeISO() ? "!text-red" : ""}`}>
                            <div className="text-[10px]">{DIAS_SEMANA[dt.getDay()]}</div>
                            <div>{String(dt.getDate()).padStart(2, "0")}/{String(dt.getMonth() + 1).padStart(2, "0")}</div>
                          </th>
                        );
                      })}
                      <th className="sticky right-0 z-30 bg-white px-3 py-2 text-right titulo-secao border-b border-l border-line">Total</th>
                    </tr>
                  </thead>
                  <tbody>
                    {grupos.map((g) => (
                      <tr key={g.chave} className="hover:bg-cyan/[0.03]">
                        <td className="sticky left-0 z-10 bg-white px-3 py-2 border-b border-r border-line/70 max-w-[260px]">
                          <div className="font-semibold text-sm truncate">{g.chave}</div>
                          {g.detalhe && <div className="text-[11px] text-muted truncate">{g.detalhe}</div>}
                        </td>
                        {dias.map((d) => {
                          const doDia = g.itens.filter((l) => l.data === d);
                          const v = soma(doDia);
                          const fds = [0, 6].includes(dataLocal(d).getDay());
                          const titulo = doDia.map((l) => `${l.pessoa?.nome} · ${l.pi?.codigo} · ${num(l.normais)}h N + ${num(l.extras)}h E`).join("\n");
                          return (
                            <td key={d} title={titulo} className={`text-center font-mono border-b border-line/50 px-1 py-2 ${fds ? "bg-panel/70" : ""}`}>
                              {v > 0 ? <span className={`inline-block min-w-[34px] rounded-md px-1 py-0.5 font-semibold ${v > 10 ? "bg-amber/15 text-[#9a5a14]" : "bg-cyan/10 text-cyan"}`}>{num(v)}</span> : <span className="text-line">·</span>}
                            </td>
                          );
                        })}
                        <td className="sticky right-0 z-10 bg-white px-3 py-2 text-right font-mono font-bold border-b border-l border-line/70">{num(soma(g.itens))}</td>
                      </tr>
                    ))}
                  </tbody>
                  <tfoot className="sticky bottom-0 z-20 bg-panel">
                    <tr>
                      <td className="sticky left-0 z-30 bg-panel px-3 py-2 font-head font-bold border-t-2 border-r border-line">Total do dia</td>
                      {dias.map((d) => {
                        const v = soma(filtradas.filter((l) => l.data === d));
                        return <td key={d} className="text-center font-mono font-bold border-t-2 border-line px-1 py-2">{v > 0 ? num(v) : ""}</td>;
                      })}
                      <td className="sticky right-0 z-30 bg-panel px-3 py-2 text-right font-mono font-bold border-t-2 border-l border-line">{num(soma(filtradas))}</td>
                    </tr>
                  </tfoot>
                </table>
              </div>
            </section>

            {/* ---------- lista de lançamentos ---------- */}
            <section className="cartao overflow-hidden">
              <div className="px-4 py-3 border-b border-line flex items-center justify-between gap-2">
                <h2 className="titulo-quadro text-cyan">Lançamentos ({filtradas.length})</h2>
                {agrupar && <span className="text-xs text-muted">agrupados por {AGRUPAR.find(([v]) => v === agrupar)[1].toLowerCase()}, com subtotal</span>}
              </div>
              <div className="overflow-x-auto">
                <table className="w-full text-sm min-w-[1000px]">
                  <thead>
                    <tr className="bg-panel text-left">
                      {["Data", "Nome", "Função", "Empresa", "PI", "Cliente", "Início", "Fim"].map((t) => <th key={t} className="px-3 py-2.5 titulo-secao">{t}</th>)}
                      {["Normais", "Extras", "Total"].map((t) => <th key={t} className="px-3 py-2.5 titulo-secao text-right">{t}</th>)}
                    </tr>
                  </thead>
                  <tbody>
                    {(agrupar ? grupos : [{ chave: "", itens: filtradas }]).map((g) => (
                      <Fragment key={g.chave || "todos"}>
                        {agrupar && (
                          <tr className="bg-cyan/5">
                            <td colSpan={8} className="px-3 py-2 font-semibold text-cyan">{g.chave}{g.detalhe ? <span className="text-muted font-normal"> · {g.detalhe}</span> : ""}</td>
                            <td className="px-3 py-2 text-right font-mono font-semibold">{num(soma(g.itens, "normais"))}</td>
                            <td className="px-3 py-2 text-right font-mono font-semibold">{num(soma(g.itens, "extras"))}</td>
                            <td className="px-3 py-2 text-right font-mono font-bold">{num(soma(g.itens, "total"))}</td>
                          </tr>
                        )}
                        {g.itens.map((l) => (
                          <tr key={l.id} className="border-t border-line/60 hover:bg-panel/50">
                            <td className="px-3 py-2 whitespace-nowrap">{formatarData(l.data)}</td>
                            <td className="px-3 py-2 font-medium">
                              {l.pessoa?.nome || "—"}
                              {l.status === "pendente" && <span className="selo bg-amber/10 text-amber ml-1.5">pendente</span>}
                            </td>
                            <td className="px-3 py-2 text-muted">{l.pessoa?.funcao || "—"}</td>
                            <td className="px-3 py-2 text-muted">{l.nomeEmpresa}</td>
                            <td className="px-3 py-2 font-mono text-cyan font-semibold">{l.pi?.codigo || "—"}</td>
                            <td className="px-3 py-2">{l.pi?.cliente || "—"}</td>
                            <td className="px-3 py-2 font-mono text-xs">{l.entrada ? horaCurta(l.entrada) : l.hora_inicio || "—"}</td>
                            <td className="px-3 py-2 font-mono text-xs">{l.saida ? horaCurta(l.saida) : l.entrada ? "em aberto" : l.hora_fim || "—"}</td>
                            <td className="px-3 py-2 text-right font-mono">{num(l.normais)}</td>
                            <td className="px-3 py-2 text-right font-mono">{num(l.extras)}</td>
                            <td className="px-3 py-2 text-right font-mono font-semibold">{num(l.total)}</td>
                          </tr>
                        ))}
                      </Fragment>
                    ))}
                  </tbody>
                  <tfoot>
                    <tr className="bg-panel border-t-2 border-line">
                      <td colSpan={8} className="px-3 py-3 font-head font-bold">Total geral</td>
                      <td className="px-3 py-3 text-right font-mono font-bold">{num(totais.normais)}</td>
                      <td className="px-3 py-3 text-right font-mono font-bold">{num(totais.extras)}</td>
                      <td className="px-3 py-3 text-right font-mono font-bold">{num(totais.total)}</td>
                    </tr>
                  </tfoot>
                </table>
              </div>
            </section>
          </>
        )}
        </>}
      </div>
    </PainelShell>
  );
}

// ---------------- Horas orçadas: tipos de hora (MOI + Contric da abertura do PI) × PIs ----------------
// Orçamento não tem data, pessoa nem aprovação: valem só os filtros de PI, cliente e status do PI.
const STATUS_PI = [["ativo", "Ativos"], ["concluido", "Concluídos"], ["cancelado", "Cancelados"]];
const OPS_PI = Object.entries(STATUS_OPERACIONAL);
function HorasOrcadas({ pis }) {
  const { dados: categorias, carregando } = useTabela("categorias_orcamento", { order: { coluna: "ordem" } });
  const { dados: orcamentos } = useTabela("orcamento_pi_item");
  const [piId, setPiId] = useState([]);
  const [cliente, setCliente] = useState([]);
  const [statusPi, setStatusPi] = useState(["ativo"]);
  const [opOper, setOpOper] = useState([]); // status operacional
  const [agrupar, setAgrupar] = useState("pi"); // pi | cliente
  const [exportando, setExportando] = useState(false);

  const tipos = categorias.filter((c) => c.grupo === "moi_horas");
  const clientes = [...new Set(pis.map((p) => p.cliente).filter(Boolean))].sort();
  // contrato: o PI Pai não tem orçamento próprio — escolher o contrato mostra as obras dele
  const [contrato, setContrato] = useState([]);
  const contratos = pis.filter((p) => pis.some((f) => f.pi_pai_id === p.id));
  const pisFiltrados = pis.filter((p) => passa(piId, p.id) && passa(cliente, p.cliente) && passa(statusPi, statusDoPi(p)) && passa(opOper, operacionalDoPi(p)) && passa(contrato, p.pi_pai_id));
  // encadeados: opções de cada filtro respeitam os outros dois
  const existe = (fn, campo) => new Set(pis.filter(fn).map(campo));
  const opPi = existe((p) => passa(cliente, p.cliente) && passa(statusPi, statusDoPi(p)) && passa(opOper, operacionalDoPi(p)), (p) => p.id);
  const opCliente = existe((p) => passa(piId, p.id) && passa(statusPi, statusDoPi(p)) && passa(opOper, operacionalDoPi(p)), (p) => p.cliente);
  const opStatus = existe((p) => passa(piId, p.id) && passa(cliente, p.cliente), (p) => statusDoPi(p));
  const qtdFiltros = [piId, cliente, statusPi, contrato, opOper].filter((f) => f.length).length;
  // colunas: um PI cada, ou um cliente somando os PIs dele
  const colunas = agrupar === "cliente"
    ? [...new Set(pisFiltrados.map((p) => p.cliente || "—"))].sort().map((c) => ({ chave: c, titulo: c, sub: `${pisFiltrados.filter((p) => (p.cliente || "—") === c).length} PI(s)`, ids: pisFiltrados.filter((p) => (p.cliente || "—") === c).map((p) => p.id) }))
    : pisFiltrados.map((p) => ({ chave: p.id, titulo: p.codigo, sub: p.cliente || "", ids: [p.id],
        dica: [p.codigo, p.cliente, p.projeto].filter(Boolean).join(" · ") }));
  // no agrupamento por cliente, a dica lista os PIs somados na coluna
  colunas.forEach((c) => { if (!c.dica) c.dica = pisFiltrados.filter((p) => c.ids.includes(p.id)).map((p) => [p.codigo, p.projeto].filter(Boolean).join(" · ")).join("\n"); });
  const valor = (catId, ids) => orcamentos.reduce((s, o) => s + (o.categoria_id === catId && ids.includes(o.pi_id) ? Number(o.valor_orcado) || 0 : 0), 0);
  const todosIds = pisFiltrados.map((p) => p.id);
  const totalCol = (ids) => tipos.reduce((s, c) => s + valor(c.id, ids), 0);
  const fmt = (v) => (v ? `${num(v)} h` : "—");

  const exportar = async () => {
    setExportando(true);
    try {
      const cab = ["Cód.", "Tipo de hora", "Total (h)", ...colunas.map((c) => (agrupar === "cliente" ? c.titulo : `${c.titulo} ${c.sub}`.trim()))];
      const corpo = [...tipos.map((c) => [c.codigo, c.nome, valor(c.id, todosIds), ...colunas.map((col) => valor(c.id, col.ids))]),
        ["", "TOTAL", totalCol(todosIds), ...colunas.map((col) => totalCol(col.ids))]];
      const formatos = Object.fromEntries(cab.slice(2).map((_, i) => [i + 2, "#,##0.##"]));
      const blob = await gerarExcelTabela({ titulo: "HORAS ORÇADAS POR TIPO DE HORA", subtitulo: `${pisFiltrados.length} PI(s) · colunas por ${agrupar === "cliente" ? "cliente" : "PI"}`,
        cabecalho: cab, linhas: corpo, nomeAba: "Horas orçadas", larguras: [8, 30, 12, ...colunas.map(() => 16)], formatos });
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a"); a.href = url; a.download = `horas-orcadas_${hojeISO()}.xlsx`; a.click();
      setTimeout(() => URL.revokeObjectURL(url), 2000);
    } catch (e) { window.alert(`Não foi possível exportar: ${e.message}`); }
    setExportando(false);
  };

  return (
    <>
      <div className="cartao p-4 mb-4">
        <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
          <Campo rotulo="PI"><FiltroMulti opcoes={disponiveis(listaPis(pis), opPi, piId)} valor={piId} onChange={setPiId} ariaLabel="Filtrar PI" /></Campo>
          <Campo rotulo="Cliente"><FiltroMulti opcoes={disponiveis(clientes.map((c) => [c, c]), opCliente, cliente)} valor={cliente} onChange={setCliente} ariaLabel="Filtrar cliente" /></Campo>
          {contratos.length > 0 && <Campo rotulo="Contrato (PI Pai)"><FiltroMulti todos="Todos" opcoes={contratos.map((p) => [p.id, `${p.codigo} — ${p.cliente || ""}`, p.projeto])} valor={contrato} onChange={setContrato} ariaLabel="Filtrar contrato" /></Campo>}
          <Campo rotulo="Status do PI"><FiltroMulti opcoes={disponiveis(STATUS_PI, opStatus, statusPi)} valor={statusPi} onChange={setStatusPi} ariaLabel="Filtrar status do PI" /></Campo>
          <Campo rotulo="Status operacional"><FiltroMulti opcoes={OPS_PI} valor={opOper} onChange={setOpOper} ariaLabel="Filtrar status operacional" /></Campo>
        </div>
        <div className="flex justify-end mt-3"><BotaoLimpar qtd={qtdFiltros} onClick={() => { setPiId([]); setCliente([]); setStatusPi([]); setContrato([]); setOpOper([]); }} /></div>
      </div>
      <div className="flex flex-wrap items-center gap-2 mb-3">
        <span className="text-sm font-semibold">Colunas por:</span>
        {[["pi", "PI"], ["cliente", "Cliente"]].map(([v, l]) => <button key={v} onClick={() => setAgrupar(v)} className={`chip ${agrupar === v ? "chip-ativo" : ""}`}>{l}</button>)}
        <button onClick={exportar} disabled={!colunas.length || exportando} className="btn btn-contorno btn-sm ml-auto"><Icone nome="download" className="w-4 h-4" /> {exportando ? "Gerando..." : "Exportar Excel"}</button>
      </div>

      {carregando ? <Esqueleto linhas={4} altura={48} /> : !colunas.length || !tipos.length ? (
        <EstadoVazio icone="relogio" titulo="Nada para mostrar" texto={!tipos.length ? "Nenhum tipo de hora cadastrado no orçamento." : "Nenhum PI com esses filtros."} />
      ) : (
        <section className="cartao overflow-hidden">
          <div className="px-4 py-3 border-b border-line flex flex-wrap items-center justify-between gap-2">
            <h2 className="titulo-quadro text-cyan">Horas orçadas por tipo de hora</h2>
            <span className="text-xs text-muted">{pisFiltrados.length} PI(s) · valores da abertura do PI</span>
          </div>
          <div className="overflow-auto rolagem-linha-tempo" style={{ maxHeight: "70vh" }}>
            <table className="text-sm border-separate border-spacing-0">
              <thead className="sticky top-0 z-20 bg-white">
                <tr>
                  <th className="sticky left-0 z-30 bg-white px-3 py-2 text-left titulo-secao border-b border-r border-line w-[150px] min-w-[150px] max-w-[150px] md:w-[240px] md:min-w-[240px] md:max-w-[240px]">Tipo de hora</th>
                  <th className="sticky left-[150px] md:left-[240px] z-30 bg-cyan/10 px-3 py-2 text-right titulo-secao !text-cyan border-b border-r border-line min-w-[100px]">Total</th>
                  {colunas.map((c) => (
                    <th key={c.chave} title={c.dica} className="px-3 py-2 text-right border-b border-line min-w-[110px] align-bottom cursor-help">
                      <div className="font-mono font-bold text-xs text-textmain">{c.titulo}</div>
                      {c.sub && <div className="text-[11px] font-normal text-muted truncate max-w-[140px] ml-auto">{c.sub}</div>}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {tipos.map((c) => (
                  <tr key={c.id} className="hover:bg-cyan/[0.03]">
                    <td className="sticky left-0 z-10 bg-white px-3 py-2 border-b border-r border-line/70 w-[150px] min-w-[150px] max-w-[150px] md:w-[240px] md:min-w-[240px] md:max-w-[240px] truncate" title={c.nome}>
                      <span className="font-mono text-xs text-muted inline-block w-10">{c.codigo}</span>{c.nome}
                    </td>
                    <td className="sticky left-[150px] md:left-[240px] z-10 bg-white px-3 py-2 text-right font-mono font-bold border-b border-r border-line/70">{fmt(valor(c.id, todosIds))}</td>
                    {colunas.map((col) => { const v = valor(c.id, col.ids); return <td key={col.chave} className={`px-3 py-2 text-right font-mono border-b border-line/50 whitespace-nowrap ${v ? "" : "text-muteddim"}`}>{fmt(v)}</td>; })}
                  </tr>
                ))}
              </tbody>
              <tfoot className="sticky bottom-0 z-20 bg-panel">
                <tr>
                  <td className="sticky left-0 z-30 bg-panel px-3 py-2.5 font-head font-bold border-t-2 border-r border-line">Total</td>
                  <td className="sticky left-[150px] md:left-[240px] z-30 bg-panel px-3 py-2.5 text-right font-mono font-bold border-t-2 border-r border-line whitespace-nowrap">{fmt(totalCol(todosIds))}</td>
                  {colunas.map((col) => <td key={col.chave} className="px-3 py-2.5 text-right font-mono font-bold border-t-2 border-line whitespace-nowrap">{fmt(totalCol(col.ids))}</td>)}
                </tr>
              </tfoot>
            </table>
          </div>
        </section>
      )}
    </>
  );
}

// ---------------- Previsão de horas e Previsto × Realizado (por cliente, empresa terceira, equipe própria, recurso) ----------------
// Previsto: Recursos › Previsão de horas. Realizado: horas lançadas (exceto reprovadas), nas mesmas faixas:
// sábado → extras sábado; domingo e feriado → extras dom./feriado. R$ só para Master, Diretor e Gerentes.
const AGRUPAR_PREV = [["cliente", "Cliente"], ["empresa", "Empresa terceira"], ["propria", "Equipe própria (função)"], ["recurso", "Recurso"]];
function RelatorioPrevisao({ modo, pis, recursos, empresas, usuarios, apontamentos }) {
  const { usuario } = useAuth();
  const verR$ = podeVerCustos(usuario);
  const { dados: previsoes, carregando, erro } = useTabela("previsao_horas");
  const { dados: custos } = useTabela("custos_hora"); // o banco só devolve para quem pode ver
  const hoje = new Date();
  const [de, setDe] = useState(isoLocal(new Date(hoje.getFullYear(), hoje.getMonth(), 1)));
  const [ate, setAte] = useState(isoLocal(new Date(hoje.getFullYear(), hoje.getMonth() + 1, 0)));
  const [agrupar, setAgrupar] = useState("cliente");
  const [cliente, setCliente] = useState([]);
  const [equipe, setEquipe] = useState([]); // "__propria" | empresa id
  const [exportando, setExportando] = useState(false);
  const nomeEmp = (id) => empresas.find((e) => e.id === id)?.nome || "Terceira (sem empresa)";
  const infoRec = (r) => { const u = usuarios.find((x) => x.id === r?.usuario_id); return { tipo: r?.tipo === "mao_obra_terceira" || u?.perfil === "terceiro" ? "terceira" : "propria", empresaId: r?.empresa_terceira_id || null, funcao: r?.atributos?.funcao || u?.funcao || "" }; };

  const itens = useMemo(() => {
    const out = [];
    previsoes.filter((p) => p.inicio <= ate && p.fim >= de).forEach((p) => {
      const r = recursos.find((x) => x.id === p.recurso_id);
      const fx = horasDaPrevisao(p, de, ate);
      const info = { tipo: p.tipo || "propria", empresaId: p.empresa_terceira_id || null, funcao: p.funcao || infoRec(r).funcao };
      out.push({ lado: "prev", cliente: p.cliente || "—", ...info, nome: r ? r.nome : `${p.quantidade} × ${info.funcao || "função"}`, fx, custo: custoDasFaixas(fx, valorHora(custos, info)) });
    });
    apontamentos.filter((a) => a.status !== "rejeitado" && a.data >= de && a.data <= ate).forEach((a) => {
      const r = (a.recurso_id && recursos.find((x) => x.id === a.recurso_id)) || (a.usuario_id ? recursos.find((x) => x.usuario_id === a.usuario_id) : null);
      if (r && r.tipo !== "mao_obra_propria" && r.tipo !== "mao_obra_terceira") return; // equipamento/veículo fora
      const u = usuarios.find((x) => x.id === a.usuario_id);
      const info = r ? infoRec(r) : { tipo: u?.perfil === "terceiro" ? "terceira" : "propria", empresaId: null, funcao: u?.funcao || "" };
      const fx = faixasDoLancamento(a);
      out.push({ lado: "real", cliente: pis.find((p) => p.id === a.pi_id)?.cliente || "—", ...info, nome: r?.nome || u?.nome || "—", fx, custo: custoDasFaixas(fx, valorHora(custos, info)) });
    });
    return out;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [previsoes, apontamentos, recursos, usuarios, pis, custos, de, ate]);

  const chaveEquipe = (i) => (i.tipo === "propria" ? "__propria" : i.empresaId || "__sem");
  const filtrados = itens.filter((i) => passa(cliente, i.cliente) && passa(equipe, chaveEquipe(i)) && (agrupar !== "empresa" || i.tipo === "terceira") && (agrupar !== "propria" || i.tipo === "propria"));
  const chave = (i) => (agrupar === "cliente" ? i.cliente : agrupar === "empresa" ? nomeEmp(i.empresaId) : agrupar === "propria" ? i.funcao || "Sem função" : i.nome);
  const somaFx = (lista) => FAIXAS_HORA.reduce((o, [k]) => ({ ...o, [k]: lista.reduce((s, i) => s + (i.fx[k] || 0), 0) }), {});
  const tot = (fx) => FAIXAS_HORA.reduce((s, [k]) => s + fx[k], 0);
  const ext = (fx) => fx.extrasUtil + fx.extrasSab + fx.extrasDom;
  const somaR$ = (lista) => (lista.some((i) => i.custo !== null) ? lista.reduce((s, i) => s + (i.custo || 0), 0) : null);
  const semCusto = filtrados.filter((i) => i.custo === null).length;
  const grupos = [...new Set(filtrados.map(chave))].sort((a, b) => a.localeCompare(b, "pt-BR")).map((k) => {
    const l = filtrados.filter((i) => chave(i) === k), p = l.filter((i) => i.lado === "prev"), r = l.filter((i) => i.lado === "real");
    return { k, prev: somaFx(p), real: somaFx(r), prevR$: somaR$(p), realR$: somaR$(r) };
  }).filter((g) => modo === "comparativo" || tot(g.prev) > 0);
  const geral = { prev: somaFx(filtrados.filter((i) => i.lado === "prev")), real: somaFx(filtrados.filter((i) => i.lado === "real")), prevR$: somaR$(filtrados.filter((i) => i.lado === "prev")), realR$: somaR$(filtrados.filter((i) => i.lado === "real")) };
  const h = (v) => (v ? `${num(v)} h` : "—");
  const pct = (p, r) => (p ? `${Math.round((r / p) * 100)}%` : "—");
  const corDesvio = (p, r) => (!p ? "" : r > p * 1.05 ? "text-red" : r < p * 0.8 ? "text-amber" : "text-green");
  const comR$ = verR$ && custos.length > 0;

  const colunas = modo === "previsao"
    ? [...FAIXAS_HORA.map(([k, l]) => [l, (g) => g.prev[k], "h"]), ["Total", (g) => tot(g.prev), "h"], ...(comR$ ? [["Custo previsto", (g) => g.prevR$, "r"]] : [])]
    : [["Prev. normais", (g) => g.prev.normais, "h"], ["Real normais", (g) => g.real.normais, "h"], ["Prev. extras", (g) => ext(g.prev), "h"], ["Real extras", (g) => ext(g.real), "h"],
       ["Prev. total", (g) => tot(g.prev), "h"], ["Real total", (g) => tot(g.real), "h"], ["Desvio", (g) => tot(g.real) - tot(g.prev), "d"], ["Real ÷ prev.", (g) => pct(tot(g.prev), tot(g.real)), "t"],
       ...(comR$ ? [["Prev. R$", (g) => g.prevR$, "r"], ["Real R$", (g) => g.realR$, "r"], ["Desvio R$", (g) => (g.prevR$ === null && g.realR$ === null ? null : (g.realR$ || 0) - (g.prevR$ || 0)), "r"]] : [])];
  const fmtCel = (v, t) => (t === "h" ? h(v) : t === "d" ? (v ? `${v > 0 ? "+" : ""}${num(v)} h` : "—") : t === "r" ? fmtR$(v) : v);

  const exportar = async () => {
    setExportando(true);
    try {
      const cab = [AGRUPAR_PREV.find(([v]) => v === agrupar)[1], ...colunas.map(([l]) => l)];
      const corpo = [...grupos, { k: "TOTAL", ...geral }].map((g) => [g.k, ...colunas.map(([, fn, t]) => { const v = fn(g); return t === "t" ? v : v ?? 0; })]);
      const blob = await gerarExcelTabela({ titulo: modo === "previsao" ? "PREVISÃO DE HORAS" : "PREVISTO × REALIZADO — HORAS", subtitulo: `${formatarData(de)} a ${formatarData(ate)} · por ${cab[0].toLowerCase()}`,
        cabecalho: cab, linhas: corpo, nomeAba: modo === "previsao" ? "Previsão" : "Previsto x realizado", larguras: [30, ...colunas.map(() => 14)],
        formatos: Object.fromEntries(colunas.map(([, , t], i) => [i + 1, t === "r" ? "R$ #,##0.00" : "#,##0.##"]).filter((_, i) => colunas[i][2] !== "t")) });
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a"); a.href = url; a.download = `${modo === "previsao" ? "previsao-horas" : "previsto-x-realizado"}_${de}_a_${ate}.xlsx`; a.click();
      setTimeout(() => URL.revokeObjectURL(url), 2000);
    } catch (e) { window.alert(`Não foi possível exportar: ${e.message}`); }
    setExportando(false);
  };

  const clientesOp = [...new Set(itens.map((i) => i.cliente))].sort().map((c) => [c, c]);
  const equipesOp = [["__propria", "Contric (própria)"], ...empresas.map((e) => [e.id, e.nome])];
  return (
    <>
      {erro && <div className="cartao p-3 mb-3 text-sm text-red">A previsão ainda não existe no banco. Rode o script <strong>previsao-horas.sql</strong>.</div>}
      <div className="cartao p-4 mb-4">
        <div className="grid grid-cols-2 md:grid-cols-4 gap-3">
          <Campo rotulo="De"><input type="date" value={de} onChange={(e) => setDe(e.target.value)} className="input" /></Campo>
          <Campo rotulo="Até"><input type="date" value={ate} onChange={(e) => setAte(e.target.value)} className="input" /></Campo>
          <Campo rotulo="Cliente"><FiltroMulti opcoes={clientesOp} valor={cliente} onChange={setCliente} ariaLabel="Filtrar cliente" /></Campo>
          <Campo rotulo="Equipe"><FiltroMulti todos="Todas as equipes" opcoes={equipesOp} valor={equipe} onChange={setEquipe} ariaLabel="Filtrar equipe" /></Campo>
        </div>
        <div className="flex justify-end mt-3"><BotaoLimpar qtd={[cliente, equipe].filter((f) => f.length).length} onClick={() => { setCliente([]); setEquipe([]); }} /></div>
      </div>
      <div className="flex flex-wrap items-center gap-2 mb-3">
        <span className="text-sm font-semibold">Por:</span>
        {AGRUPAR_PREV.map(([v, l]) => <button key={v} onClick={() => setAgrupar(v)} className={`chip ${agrupar === v ? "chip-ativo" : ""}`}>{l}</button>)}
        <a href="/recursos?aba=previsao" className="btn btn-fantasma btn-sm ml-auto">Editar previsão ›</a>
        <button onClick={exportar} disabled={!grupos.length || exportando} className="btn btn-contorno btn-sm"><Icone nome="download" className="w-4 h-4" /> {exportando ? "Gerando..." : "Exportar Excel"}</button>
      </div>
      {comR$ && semCusto > 0 && <div className="texto-apoio mb-2 text-amber">⚠ {semCusto} item(ns) sem custo cadastrado para a função/empresa (ficam fora do R$). Cadastre em Recursos › Custos por hora.</div>}
      {carregando ? <Esqueleto linhas={4} altura={48} /> : !grupos.length ? (
        <EstadoVazio icone="relogio" titulo="Nada no período" texto={modo === "previsao" ? "Nenhuma previsão neste período. Aloque em Recursos › Previsão de horas." : "Sem previsão nem horas lançadas neste período."} />
      ) : (
        <section className="cartao overflow-auto">
          <table className="w-full text-sm min-w-[760px]">
            <thead className="sticky top-0 bg-white"><tr className="border-b border-line">
              <th className="px-3 py-2 text-left titulo-secao">{AGRUPAR_PREV.find(([v]) => v === agrupar)[1]}</th>
              {colunas.map(([l]) => <th key={l} className="px-3 py-2 text-right titulo-secao whitespace-nowrap">{l}</th>)}
            </tr></thead>
            <tbody>{grupos.map((g) => (
              <tr key={g.k} className="border-b border-line/60 hover:bg-cyan/[0.03]">
                <td className="px-3 py-2 font-semibold">{g.k}</td>
                {colunas.map(([l, fn, t]) => <td key={l} className={`px-3 py-2 text-right font-mono whitespace-nowrap ${t === "d" || t === "t" ? corDesvio(tot(g.prev), tot(g.real)) : ""}`}>{fmtCel(fn(g), t)}</td>)}
              </tr>
            ))}</tbody>
            <tfoot className="bg-panel"><tr>
              <td className="px-3 py-2.5 font-head font-bold">Total</td>
              {colunas.map(([l, fn, t]) => <td key={l} className={`px-3 py-2.5 text-right font-mono font-bold whitespace-nowrap ${t === "d" || t === "t" ? corDesvio(tot(geral.prev), tot(geral.real)) : ""}`}>{fmtCel(fn(geral), t)}</td>)}
            </tr></tfoot>
          </table>
        </section>
      )}
      <div className="texto-apoio mt-2">Normais = dias úteis na jornada · extras em dia útil e sábado = HE 50% · domingo e feriado = HE 100%.{modo === "comparativo" ? " Desvio verde: até 5% acima do previsto; vermelho: mais de 5% acima; âmbar: abaixo de 80% do previsto." : ""}</div>
    </>
  );
}