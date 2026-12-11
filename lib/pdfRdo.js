"use client";

import { supabase } from "./supabase";
import { avancoPonderado, STATUS_ETAPA, consolidarMacros } from "./constantes";
import { chamarApi, gravarTolerante } from "./dados";
import { horasComAlmoco } from "./horas";

// Gera o PDF de um RDO e salva no Storage (bucket "documentos", pasta do PI).
// Nome: RDO_AAAAMMDD_PI_CLIENTE.pdf (ex: RDO_20260924_PI-2041_AMBEV-JAGUARIUNA.pdf)

export const BUCKET_DOCUMENTOS = "documentos";

function limparNome(texto) {
  return String(texto || "SEM-NOME")
    .normalize("NFD").replace(/[̀-ͯ]/g, "")
    .replace(/[^A-Za-z0-9]+/g, "-").replace(/^-+|-+$/g, "")
    .toUpperCase() || "SEM-NOME";
}

export function baseNomeRdo(rdo, pi) {
  const data = String(rdo.data || "").replace(/-/g, "").slice(0, 8) || "SEMDATA";
  return `RDO_${data}_${limparNome(pi?.codigo)}_${limparNome(pi?.cliente)}${rdo.modelo === "tecnico" ? "_TECNICO" : ""}`;
}

// ---------------- RDO Técnico: layout do modelo "RELATÓRIO DIÁRIO DE OBRA · RDO TÉCNICO" ----------------
const STATUS_FINAL_PDF = { liberada: "Liberada para produção", restricao: "Liberada com restrições", parada: "Parada / aguardando" };
async function montarPdfTecnico({ rdo, pi, pessoas }) {
  const [{ jsPDF }, { autoTable }] = await Promise.all([import("jspdf"), import("jspdf-autotable")]);
  const doc = new jsPDF({ unit: "mm", format: "a4", compress: true });
  const L = 210, M = 14, largura = L - 2 * M, ALTURA_UTIL = 297 - 18;
  const NAVY = [16, 37, 66], VERMELHO = [200, 30, 30], CINZA = [120, 128, 140], TEXTO = [25, 30, 40], BORDA = [140, 146, 156];
  const t = rdo.tecnico || {};
  const nome = (id) => pessoas.find((p) => p.id === id)?.nome || "—";
  const garantir = (y, precisa) => (y + precisa > ALTURA_UTIL ? (doc.addPage(), 18) : y);

  // cabeçalho: logo à esquerda, título à direita (fundo branco, como o modelo)
  const logo = await carregarLogo();
  if (logo) doc.addImage(logo, "JPEG", M, 8, 30, 21.9, "logo-contric");
  doc.setFont("helvetica", "bold"); doc.setFontSize(15); doc.setTextColor(...NAVY);
  doc.text("RELATÓRIO DIÁRIO DE OBRA", L - M, 15, { align: "right" });
  doc.setFontSize(12); doc.setTextColor(...VERMELHO);
  doc.text("RDO TÉCNICO", L - M, 21.5, { align: "right" });
  doc.setFontSize(7); doc.setTextColor(...NAVY);
  doc.text("AUTOMAÇÃO INDUSTRIAL & SEGURANÇA OPERACIONAL", M, 34);
  doc.setFontSize(7.5); doc.setTextColor(...CINZA);
  doc.text(`${STATUS_RDO[rdo.status] || String(rdo.status || "").toUpperCase()}${rdo.decidido_por ? ` · ${nome(rdo.decidido_por)} em ${dataHoraBR(rdo.decidido_em)}` : ""}`, L - M, 27, { align: "right" });

  // caixas de identificação (rótulo pequeno em cima, valor embaixo)
  const caixa = (x, y, w, h, rotulo, valor, valorNegrito = false, sub = "") => {
    doc.setDrawColor(...BORDA); doc.setLineWidth(0.25); doc.rect(x, y, w, h);
    doc.setFont("helvetica", "bold"); doc.setFontSize(6.8); doc.setTextColor(...NAVY);
    doc.text(rotulo.toUpperCase(), x + 2.5, y + 4.2);
    doc.setFont("helvetica", valorNegrito ? "bold" : "normal"); doc.setFontSize(valorNegrito ? 9.5 : 9.5); doc.setTextColor(...TEXTO);
    doc.text(doc.splitTextToSize(String(valor || "—"), w - 5)[0], x + 2.5, y + 9);
    if (sub) { doc.setFont("helvetica", "normal"); doc.setFontSize(7.5); doc.setTextColor(...CINZA); doc.text(doc.splitTextToSize(sub, w - 5).slice(0, 2), x + 2.5, y + 13); }
  };
  const meia = (largura - 4) / 2;
  caixa(M, 38, meia, 11, "Cliente", pi?.cliente);
  caixa(M + meia + 4, 38, meia, 11, "Data", dataBR(rdo.data));
  caixa(M, 51, meia, 11, "Projeto", pi?.projeto);
  caixa(M + meia + 4, 51, meia, 11, "PI do projeto", pi?.codigo);

  const faixa = (texto, y) => {
    doc.setFillColor(...NAVY); doc.rect(M, y, largura, 6.5, "F");
    doc.setFont("helvetica", "bold"); doc.setFontSize(8.5); doc.setTextColor(255, 255, 255);
    doc.text(texto.toUpperCase(), M + 2.5, y + 4.5);
    return y + 10;
  };

  // 1. jornada
  let y = faixa("1. Registro de jornada e deslocamento", 66);
  const h = t.inicio && t.fim ? horasComAlmoco(t.inicio, t.fim) : { brutas: 0, almoco: 0, liquidas: 0 };
  const terco = (largura - 8) / 3;
  const fmtH = (n) => `${String(n).replace(".", ",")} h`;
  caixa(M, y, terco, 17, "Horário de atuação", `${t.inicio || "—"}-${t.fim || "—"}`, true, `${fmtH(h.brutas)} total registradas`);
  caixa(M + terco + 4, y, terco, 17, "Execução técnica em campo", fmtH(h.liquidas), true, `${t.inicio || ""} às ${t.fim || ""}${h.almoco ? ` (${fmtH(h.almoco)} de almoço)` : ""}`);
  caixa(M + 2 * (terco + 4), y, terco, 17, "Trânsito/deslocamento", (t.deslocamento || [])[0] || "—", false,
    [...(t.deslocamento || []).slice(1), t.horasDeslocamento ? `${t.horasDeslocamento} h de deslocamento` : ""].filter(Boolean).join(" · "));
  y += 22;

  // 2. intervenções
  y = faixa("2. Intervenções técnicas em CLP e segurança (NR12)", y);
  const ints = t.intervencoes || [];
  autoTable(doc, {
    startY: y, margin: { left: M, right: M },
    head: [["SUBSISTEMA/ITEM", "AÇÃO TÉCNICA EXECUTADA"]],
    body: ints.length ? ints.map((i) => [i.item || "—", i.acao || ""]) : [["—", "Nenhuma intervenção registrada."]],
    theme: "grid",
    styles: { fontSize: 8.3, cellPadding: 2.3, textColor: TEXTO, lineColor: BORDA, lineWidth: 0.25, valign: "top" },
    headStyles: { fillColor: NAVY, textColor: 255, fontStyle: "bold", fontSize: 7.5 },
    columnStyles: { 0: { cellWidth: 62 } },
  });
  y = doc.lastAutoTable.finalY + 6;

  // 3. acompanhamento
  y = garantir(y, 30);
  y = faixa("3. Acompanhamento operacional e status da máquina", y);
  const blocos = [
    ["Acompanhamento Técnico em Campo:", t.acompanhamento],
    ["Custódia do Componente:", t.custodia],
  ].filter(([, v]) => v);
  // rótulo em negrito + texto normal na mesma linha: a 1ª linha do texto usa só o espaço que sobra
  // depois do rótulo (medido em negrito); as seguintes usam a largura toda
  const linhas = [];
  doc.setFontSize(8.5);
  const larguraUtil = largura - 6;
  blocos.forEach(([r, v]) => {
    doc.setFont("helvetica", "bold");
    const lr = doc.getTextWidth(r) + 1.6; // + espaço visível entre rótulo e texto
    doc.setFont("helvetica", "normal");
    const palavras = String(v).replace(/\s+/g, " ").trim().split(" ");
    let primeira = "";
    while (palavras.length && doc.getTextWidth(`${primeira}${primeira ? " " : ""}${palavras[0]}`) <= larguraUtil - lr) primeira += `${primeira ? " " : ""}${palavras.shift()}`;
    const resto = palavras.length ? doc.splitTextToSize(palavras.join(" "), larguraUtil) : [];
    linhas.push({ r, lr, primeira, resto });
  });
  const status = STATUS_FINAL_PDF[t.status] || "";
  const txtStatus = doc.splitTextToSize([status, t.statusTexto].filter(Boolean).join(" — ") || "—", largura - 6);
  const altura = 6 + linhas.reduce((s, l) => s + (1 + l.resto.length) * 4 + 2, 0) + 5 + txtStatus.length * 4 + 3;
  y = garantir(y, altura);
  doc.setDrawColor(...BORDA); doc.setLineWidth(0.25); doc.rect(M, y, largura, altura);
  let yy = y + 5.5;
  doc.setTextColor(...TEXTO);
  linhas.forEach(({ r, lr, primeira, resto }) => {
    doc.setFont("helvetica", "bold"); doc.text(r, M + 3, yy);
    doc.setFont("helvetica", "normal");
    if (primeira) doc.text(primeira, M + 3 + lr, yy);
    yy += 4;
    resto.forEach((linha) => { doc.text(linha, M + 3, yy); yy += 4; });
    yy += 2;
  });
  doc.setFont("helvetica", "bold"); doc.setTextColor(...TEXTO);
  doc.text("▲ Status de Partida da Produção / Finalização".replace("▲", ">"), M + 3, yy); yy += 4.5;
  doc.setFont("helvetica", "normal");
  txtStatus.forEach((l) => { doc.text(l, M + 3, yy); yy += 4; });
  y = y + altura + 6;

  // fotos e evidências (2 por linha)
  const fotos = (t.midias || []).filter((m) => m.tipo === "foto");
  const videos = (t.midias || []).filter((m) => m.tipo !== "foto");
  if (fotos.length || videos.length) {
    y = garantir(y, 20);
    y = faixa("4. Registro fotográfico", y);
    const lf = (largura - 6) / 2;
    for (let k = 0; k < fotos.length; k += 2) {
      const par = [];
      for (const f of fotos.slice(k, k + 2)) { try { par.push(await carregarImagem(f.url)); } catch { par.push(null); } }
      const alts = par.map((img) => (img ? Math.min(70, lf * (img.h / img.w)) : 10));
      const alt = Math.max(...alts);
      y = garantir(y, alt + 3);
      par.forEach((img, j) => {
        const x = M + j * (lf + 6);
        if (!img) { doc.setFontSize(8); doc.setTextColor(...CINZA); doc.text("(foto indisponível)", x, y + 5); return; }
        const w = Math.min(lf, alts[j] * (img.w / img.h));
        doc.addImage(img.dados, "JPEG", x, y, w, alts[j]); doc.setDrawColor(...BORDA); doc.rect(x, y, w, alts[j]);
      });
      y += alt + 4;
    }
    for (const v of videos) { y = garantir(y, 6); doc.setFontSize(8.5); doc.setTextColor(23, 128, 174); doc.textWithLink(`Vídeo: ${v.nome || "abrir"} (link)`, M, y + 3, { url: v.url }); y += 6; }
  }

  // responsável e assinatura do cliente
  y = garantir(y + 2, 40);
  doc.setFontSize(8.5); doc.setTextColor(...CINZA); doc.setFont("helvetica", "normal");
  doc.text(`Técnico responsável: ${nome(rdo.lider_id)} · enviado em ${dataHoraBR(rdo.created_at)}`, M, y + 3);
  if (rdo.editado_por) doc.text(`Editado por ${nome(rdo.editado_por)} em ${dataHoraBR(rdo.editado_em)}`, M, y + 7);
  if (rdo.motivo_rejeicao) { doc.setTextColor(...VERMELHO); doc.text(`Motivo da reprovação: ${rdo.motivo_rejeicao}`, M, y + 11); }
  y += 15;
  if (rdo.assinatura_cliente && rdo.assinatura_cliente_imagem) {
    const assin = await carregarImagem(rdo.assinatura_cliente_imagem, 700).catch(() => null);
    const { w, h: ha } = assin || await tamanhoDataUrl(rdo.assinatura_cliente_imagem);
    const aw = 70, ah = Math.min(30, aw * (ha / w));
    y = garantir(y, ah + 14);
    doc.addImage(assin ? assin.dados : rdo.assinatura_cliente_imagem, assin ? "JPEG" : "PNG", M, y, aw, ah);
    doc.setDrawColor(...CINZA); doc.line(M, y + ah + 1, M + aw, y + ah + 1);
    doc.setFont("helvetica", "bold"); doc.setFontSize(9); doc.setTextColor(...TEXTO);
    doc.text(`Assinado por: ${rdo.assinatura_cliente_nome || "(nome não informado)"} — ${pi?.cliente || "Cliente"}`, M, y + ah + 5.5);
  }

  // rodapé como no modelo
  const total = doc.getNumberOfPages();
  for (let p = 1; p <= total; p++) {
    doc.setPage(p); doc.setFont("helvetica", "normal"); doc.setFontSize(7.5); doc.setTextColor(...CINZA);
    doc.text(`Relatório Diário de Obra (RDO)-${pi?.codigo || ""}-${pi?.cliente || ""}`, M, 290);
    doc.text(`Página ${p} de ${total}`, L - M, 290, { align: "right" });
  }
  return doc.output("blob");
}

const dataBR = (iso) => (iso ? new Date(String(iso).slice(0, 10) + "T00:00:00").toLocaleDateString("pt-BR") : "—");
const dataHoraBR = (ts) => (ts ? new Date(ts).toLocaleString("pt-BR", { dateStyle: "short", timeStyle: "short" }) : "—");
const STATUS_RDO = { pendente: "PENDENTE DE VALIDAÇÃO", aprovado: "APROVADO", rejeitado: "REPROVADO" };

// Baixa uma imagem e reduz para no máximo `maxLado` px (fotos de celular têm 4000px+ e deixariam o PDF enorme).
// 1100 px em JPEG 70% ≈ 100–150 KB por foto: no A4 a foto ocupa até ~9 cm, ainda com ~300 dpi.
async function carregarImagem(url, maxLado = 1100, qualidade = 0.7) {
  const resp = await fetch(url);
  if (!resp.ok) throw new Error("imagem indisponível");
  const blob = await resp.blob();
  let origem;
  try {
    origem = await createImageBitmap(blob);
  } catch {
    origem = await new Promise((ok, erro) => {
      const img = new Image();
      img.onload = () => ok(img);
      img.onerror = erro;
      img.src = URL.createObjectURL(blob);
    });
  }
  const w0 = origem.width, h0 = origem.height;
  const escala = Math.min(1, maxLado / Math.max(w0, h0));
  const canvas = document.createElement("canvas");
  canvas.width = Math.round(w0 * escala);
  canvas.height = Math.round(h0 * escala);
  const ctx = canvas.getContext("2d");
  ctx.fillStyle = "#FFFFFF";
  ctx.fillRect(0, 0, canvas.width, canvas.height);
  ctx.drawImage(origem, 0, 0, canvas.width, canvas.height);
  return { dados: canvas.toDataURL("image/jpeg", qualidade), w: canvas.width, h: canvas.height };
}

function tamanhoDataUrl(dataUrl) {
  return new Promise((ok) => {
    const img = new Image();
    img.onload = () => ok({ w: img.width, h: img.height });
    img.onerror = () => ok({ w: 3, h: 1 });
    img.src = dataUrl;
  });
}

// logo oficial (public/logo.png) — carregado uma vez e reutilizado em todos os PDFs.
// Vai reduzido (420 px) e em JPEG sobre fundo branco: o PNG original (1005 px, com transparência)
// acrescentava centenas de KB a CADA PDF.
// OBRIGATÓRIO: todo PDF/Excel gerado pelo SGO leva o logo. Tenta 3 vezes; se não carregar,
// o documento NÃO é gerado (erro com explicação) — nunca sai um documento sem logo.
let logoCache = null;
export async function carregarLogo() {
  if (logoCache) return logoCache;
  let ultimoErro = null;
  for (let tentativa = 0; tentativa < 3; tentativa++) {
    try {
      logoCache = (await carregarImagem(`/logo.png${tentativa ? `?t=${Date.now()}` : ""}`, 420, 0.88)).dados; // logo pede mais nitidez que as fotos
      if (logoCache) return logoCache;
    } catch (e) { ultimoErro = e; await new Promise((ok) => setTimeout(ok, 400)); }
  }
  throw new Error(`não foi possível carregar o logo da Contric (${ultimoErro?.message || "sem resposta"}). Verifique a conexão e tente de novo`);
}
// faixa do cabeçalho: logo num quadro branco à esquerda, título ao lado
async function cabecalhoPdf(doc, cor, L) {
  doc.setFillColor(...cor); doc.rect(0, 0, L, 30, "F");
  const logo = await carregarLogo();
  if (logo) {
    doc.setFillColor(255, 255, 255); doc.roundedRect(8, 3.5, 32, 23, 2, 2, "F");
    doc.addImage(logo, "JPEG", 10, 5, 28, 20.4, "logo-contric"); // apelido: reaproveitado se o PDF tiver mais páginas
  }
  return logo ? 46 : 14;
}

async function montarPdf({ rdo, pi, pessoas, ocorrencias, etapas }) {
  const [{ jsPDF }, { autoTable }] = await Promise.all([import("jspdf"), import("jspdf-autotable")]);
  const doc = new jsPDF({ unit: "mm", format: "a4", compress: true });
  const L = 210, M = 14, largura = L - 2 * M, ALTURA_UTIL = 297 - 16;
  const NAVY = [11, 46, 68], CYAN = [23, 128, 174], MUTED = [91, 107, 133], AMBER = [201, 122, 33];
  const nome = (id) => pessoas.find((p) => p.id === id)?.nome || "—";

  // ---- cabeçalho ----
  const xT = await cabecalhoPdf(doc, NAVY, L);
  doc.setTextColor(255, 255, 255);
  doc.setFont("helvetica", "bold"); doc.setFontSize(14);
  doc.text("RELATÓRIO DIÁRIO DE OBRA (RDO)", xT, 14);
  doc.setFont("helvetica", "normal"); doc.setFontSize(9);
  doc.text("Gestão de Obras", xT, 21);
  doc.setFont("helvetica", "bold"); doc.setFontSize(11);
  doc.text(`${pi?.codigo || ""}  ·  ${dataBR(rdo.data)}`, L - M, 14, { align: "right" });
  doc.setFontSize(8.5);
  const corStatus = rdo.status === "aprovado" ? [120, 220, 140] : rdo.status === "rejeitado" ? [255, 150, 150] : [255, 205, 140];
  doc.setTextColor(...corStatus);
  doc.text(STATUS_RDO[rdo.status] || String(rdo.status || "").toUpperCase(), L - M, 21, { align: "right" });

  // ---- dados gerais ----
  const info = [
    ["PI", pi?.codigo || "—", "Data do RDO", dataBR(rdo.data)],
    ["Cliente", pi?.cliente || "—", "Horário do envio", dataHoraBR(rdo.created_at)],
    ["Projeto", pi?.projeto || "—", "Responsável", nome(rdo.lider_id)],
    ["Status", STATUS_RDO[rdo.status] || rdo.status, "Decidido por", rdo.decidido_por ? `${nome(rdo.decidido_por)} em ${dataHoraBR(rdo.decidido_em)}` : "—"],
  ];
  if (rdo.editado_por) info.push(["Editado por", `${nome(rdo.editado_por)} em ${dataHoraBR(rdo.editado_em)}`, "", ""]);
  if (rdo.motivo_rejeicao) info.push(["Motivo da reprovação", rdo.motivo_rejeicao, "", ""]);
  autoTable(doc, {
    startY: 36, body: info, theme: "grid", margin: { left: M, right: M },
    styles: { fontSize: 9, cellPadding: 2.2, lineColor: [215, 224, 236], textColor: [15, 42, 68] },
    columnStyles: {
      0: { fontStyle: "bold", fillColor: [244, 247, 251], cellWidth: 32, textColor: MUTED },
      1: { cellWidth: 60 },
      2: { fontStyle: "bold", fillColor: [244, 247, 251], cellWidth: 32, textColor: MUTED },
    },
  });

  const titulo = (texto, y) => {
    doc.setTextColor(...CYAN); doc.setFont("helvetica", "bold"); doc.setFontSize(11);
    doc.text(texto.toUpperCase(), M, y);
    doc.setDrawColor(...CYAN); doc.setLineWidth(0.4); doc.line(M, y + 1.5, M + largura, y + 1.5);
    return y + 6;
  };
  const garantirEspaco = (y, precisa) => {
    if (y + precisa > ALTURA_UTIL) { doc.addPage(); return 18; }
    return y;
  };

  // ---- cronograma / atividades ----
  let y = titulo("Andamento do cronograma", doc.lastAutoTable.finalY + 10);
  const atividades = rdo.atividades || [];
  autoTable(doc, {
    startY: y, margin: { left: M, right: M },
    head: [["Etapa", "Status informado", "%", "Início previsto", "Término previsto"]],
    body: atividades.length ? atividades.map((a) => {
      const e = etapas.find((x) => x.id === a.etapa_id);
      const sub = e?.parent_etapa_id;
      return [
        `${sub ? "    · " : ""}${a.nome}`,
        STATUS_ETAPA[a.status]?.rotulo || a.status,
        a.status === "concluida" ? "100%" : `${a.percentual ?? 0}%`,
        dataBR(e?.data_prevista_inicio), dataBR(e?.data_prevista_fim),
      ];
    }) : [["Nenhuma atividade registrada", "", "", "", ""]],
    theme: "striped",
    styles: { fontSize: 8.5, cellPadding: 1.8, textColor: [15, 42, 68] },
    headStyles: { fillColor: NAVY, textColor: 255, fontStyle: "bold" },
    columnStyles: { 1: { cellWidth: 32 }, 2: { cellWidth: 14, halign: "right" }, 3: { cellWidth: 26 }, 4: { cellWidth: 28 } },
    didParseCell: (d) => {
      if (d.section === "body" && d.column.index === 1) {
        const a = atividades[d.row.index];
        const hex = STATUS_ETAPA[a?.status]?.barra;
        if (hex) d.cell.styles.textColor = [parseInt(hex.slice(1, 3), 16), parseInt(hex.slice(3, 5), 16), parseInt(hex.slice(5, 7), 16)];
        d.cell.styles.fontStyle = "bold";
      }
    },
  });

  // ---- ocorrências ----
  y = garantirEspaco(doc.lastAutoTable.finalY + 10, 20);
  y = titulo(`Ocorrências (${ocorrencias.length})`, y);
  doc.setFontSize(9.5);
  if (ocorrencias.length === 0) {
    doc.setTextColor(...MUTED); doc.setFont("helvetica", "normal");
    doc.text("Nenhuma ocorrência relatada.", M, y + 2);
    y += 8;
  }
  for (const [i, o] of ocorrencias.entries()) {
    y = garantirEspaco(y, 16);
    doc.setFont("helvetica", "bold"); doc.setTextColor(...AMBER);
    doc.text(`${i + 1}. ${o.categoria}`, M, y + 2);
    doc.setFont("helvetica", "normal"); doc.setTextColor(...MUTED); doc.setFontSize(8);
    doc.text(`Registrado por ${nome(o.registrado_por)} em ${dataHoraBR(o.created_at)}`, L - M, y + 2, { align: "right" });
    y += 7;
    doc.setFontSize(9.5); doc.setTextColor(15, 42, 68);
    if (o.descricao) {
      const linhas = doc.splitTextToSize(o.descricao, largura);
      for (const linha of linhas) { y = garantirEspaco(y, 5); doc.text(linha, M, y); y += 4.6; }
    }
    // fotos (2 por linha) e links dos vídeos
    const midias = o.midias || [];
    const fotos = midias.filter((m) => m.tipo === "foto");
    const videos = midias.filter((m) => m.tipo !== "foto");
    const larguraFoto = (largura - 6) / 2;
    for (let k = 0; k < fotos.length; k += 2) {
      const par = [];
      for (const f of fotos.slice(k, k + 2)) {
        try { par.push(await carregarImagem(f.url)); } catch { par.push(null); }
      }
      const alturas = par.map((img) => (img ? Math.min(75, larguraFoto * (img.h / img.w)) : 10));
      const alturaLinha = Math.max(...alturas);
      y = garantirEspaco(y + 2, alturaLinha + 2);
      par.forEach((img, j) => {
        const x = M + j * (larguraFoto + 6);
        if (!img) { doc.setTextColor(...MUTED); doc.text("(foto indisponível)", x, y + 5); return; }
        const h = alturas[j];
        const w = Math.min(larguraFoto, h * (img.w / img.h));
        doc.addImage(img.dados, "JPEG", x, y, w, h);
        doc.setDrawColor(215, 224, 236); doc.rect(x, y, w, h);
      });
      y += alturaLinha + 3;
    }
    for (const v of videos) {
      y = garantirEspaco(y, 6);
      doc.setTextColor(...CYAN); doc.setFontSize(8.5);
      doc.textWithLink(`Vídeo: ${v.nome || "abrir"} (link)`, M, y + 3, { url: v.url });
      y += 6;
    }
    y += 3;
  }

  // ---- assinatura ----
  y = garantirEspaco(y + 4, 45);
  y = titulo("Assinatura do cliente", y);
  if (rdo.assinatura_cliente && rdo.assinatura_cliente_imagem) {
    // assinatura reduzida e em JPEG: o PNG original em alta resolução deixava o PDF com ~1 MB
    const assin = await carregarImagem(rdo.assinatura_cliente_imagem, 700).catch(() => null);
    const { w, h } = assin || await tamanhoDataUrl(rdo.assinatura_cliente_imagem);
    const aw = 80, ah = Math.min(35, aw * (h / w));
    doc.addImage(assin ? assin.dados : rdo.assinatura_cliente_imagem, assin ? "JPEG" : "PNG", M, y, aw, ah);
    doc.setDrawColor(...MUTED); doc.line(M, y + ah + 1, M + aw, y + ah + 1);
    doc.setFontSize(8.5); doc.setTextColor(...MUTED);
    doc.setFont("helvetica", "bold"); doc.setTextColor(15, 42, 68); doc.setFontSize(9.5);
    doc.text(`Assinado por: ${rdo.assinatura_cliente_nome || "(nome não informado)"}`, M, y + ah + 5.5);
    doc.setFont("helvetica", "normal"); doc.setTextColor(...MUTED); doc.setFontSize(8.5);
    doc.text(`${pi?.cliente || "Cliente"} — assinado no envio do RDO`, M, y + ah + 10);
  } else {
    doc.setFontSize(9.5); doc.setTextColor(...MUTED);
    doc.text("Assinatura do cliente não coletada neste RDO.", M, y + 2);
  }

  // ---- rodapé em todas as páginas ----
  const total = doc.getNumberOfPages();
  for (let p = 1; p <= total; p++) {
    doc.setPage(p);
    doc.setFontSize(7.5); doc.setTextColor(...MUTED);
    doc.text(`${baseNomeRdo(rdo, pi)}.pdf  ·  gerado em ${new Date().toLocaleString("pt-BR")}`, M, 291);
    doc.text(`Página ${p} de ${total}`, L - M, 291, { align: "right" });
  }
  return doc.output("blob");
}

// escolhe um nome livre na pasta do PI (se já houver outro RDO no mesmo dia, acrescenta _2, _3...)
async function caminhoParaRdo(rdo, pi) {
  const base = baseNomeRdo(rdo, pi);
  const pasta = pi.id;
  if (rdo.pdf_path && rdo.pdf_path.startsWith(`${pasta}/${base}`)) return rdo.pdf_path;
  const { data } = await supabase.storage.from(BUCKET_DOCUMENTOS).list(pasta, { limit: 1000, search: `RDO_` });
  const existentes = new Set((data || []).map((f) => f.name));
  let nome = `${base}.pdf`;
  for (let n = 2; existentes.has(nome); n++) nome = `${base}_${n}.pdf`;
  return `${pasta}/${nome}`;
}

export async function gerarPdfRdo(rdoId) {
  const { data: rdo, error } = await supabase.from("rdos").select("*").eq("id", rdoId).single();
  if (error || !rdo) throw new Error(error?.message || "RDO não encontrado");
  const [{ data: pi }, { data: pessoas }, { data: ocorrencias }] = await Promise.all([
    supabase.from("pis").select("*").eq("id", rdo.pi_id).single(),
    supabase.from("usuarios").select("id,nome"),
    supabase.from("ocorrencias").select("*").eq("rdo_id", rdo.id).order("created_at"),
  ]);
  const idsEtapas = (rdo.atividades || []).map((a) => a.etapa_id).filter(Boolean);
  const { data: etapas } = idsEtapas.length
    ? await supabase.from("etapas").select("id,parent_etapa_id,data_prevista_inicio,data_prevista_fim").in("id", idsEtapas)
    : { data: [] };

  const blob = rdo.modelo === "tecnico"
    ? await montarPdfTecnico({ rdo, pi, pessoas: pessoas || [] })
    : await montarPdf({ rdo, pi, pessoas: pessoas || [], ocorrencias: ocorrencias || [], etapas: etapas || [] });
  const caminho = await caminhoParaRdo(rdo, pi);
  const { error: erroUpload } = await supabase.storage.from(BUCKET_DOCUMENTOS)
    .upload(caminho, blob, { upsert: true, contentType: "application/pdf" });
  if (erroUpload) throw new Error(erroUpload.message);
  // se a data mudou (edição), o nome mudou: remove o arquivo antigo
  if (rdo.pdf_path && rdo.pdf_path !== caminho) {
    await supabase.storage.from(BUCKET_DOCUMENTOS).remove([rdo.pdf_path]);
  }
  // antes o erro aqui era ignorado: o PDF existia, mas o aviso "sem PDF" nunca saía
  const { error: erroVinculo } = await gravarTolerante({ pdf_path: caminho, pdf_dispensado: false }, (d) => supabase.from("rdos").update(d).eq("id", rdo.id));
  if (erroVinculo) throw new Error(`PDF criado, mas não foi possível ligá-lo ao RDO: ${erroVinculo.message}`);
  // RDO com assinatura do cliente: avisa os clientes que têm acesso a esse tipo de documento
  if (rdo.assinatura_cliente && rdo.status !== "rejeitado") {
    chamarApi("/api/alertas", { acao: "cliente", piId: rdo.pi_id, tipo: "rdo", detalhe: `RDO de ${dataBR(rdo.data)} (${STATUS_RDO[rdo.status] || rdo.status}).` }).catch(() => {});
  }
  return caminho;
}

// versão que nunca lança erro — o RDO já foi salvo; o PDF pode ser gerado de novo em Documentos
export async function gerarPdfRdoSeguro(rdoId, avisar) {
  try {
    const caminho = await gerarPdfRdo(rdoId);
    return caminho;
  } catch (e) {
    avisar?.(`RDO salvo, mas o PDF não foi gerado (${e.message}). Gere de novo em Documentos.`, "erro", 8000);
    return null;
  }
}

export async function linkTemporario(caminho, segundos = 3600, baixar = false) {
  const { data, error } = await supabase.storage.from(BUCKET_DOCUMENTOS)
    .createSignedUrl(caminho, segundos, baixar ? { download: caminho.split("/").pop() } : undefined);
  if (error) throw new Error(error.message);
  return data.signedUrl;
}

// ======================= PDF da OCORRÊNCIA =======================
// Nome: OCORRENCIA_AAAAMMDD_PI_CLIENTE.pdf
const STATUS_OC = { pendente: "PENDENTE DE APROVAÇÃO", aprovada: "APROVADA", rejeitada: "REPROVADA" };

export function baseNomeOcorrencia(oc, pi) {
  const d = new Date(oc.created_at || Date.now());
  const data = `${d.getFullYear()}${String(d.getMonth() + 1).padStart(2, "0")}${String(d.getDate()).padStart(2, "0")}`;
  return `OCORRENCIA_${data}_${limparNome(pi?.codigo)}_${limparNome(pi?.cliente)}`;
}

async function montarPdfOcorrencia({ oc, pi, pessoas }) {
  const [{ jsPDF }, { autoTable }] = await Promise.all([import("jspdf"), import("jspdf-autotable")]);
  const doc = new jsPDF({ unit: "mm", format: "a4", compress: true });
  const L = 210, M = 14, largura = L - 2 * M, ALTURA_UTIL = 297 - 16;
  const NAVY = [11, 46, 68], CYAN = [23, 128, 174], MUTED = [91, 107, 133], AMBER = [201, 122, 33];
  const nome = (id) => pessoas.find((p) => p.id === id)?.nome || "—";
  const funcao = (id) => pessoas.find((p) => p.id === id)?.funcao;

  const xT = await cabecalhoPdf(doc, AMBER, L);
  doc.setTextColor(255, 255, 255); doc.setFont("helvetica", "bold"); doc.setFontSize(14);
  doc.text("REGISTRO DE OCORRÊNCIA", xT, 14);
  doc.setFont("helvetica", "normal"); doc.setFontSize(9); doc.text("Gestão de Obras", xT, 21);
  doc.setFont("helvetica", "bold"); doc.setFontSize(11);
  doc.text(`${pi?.codigo || ""}  ·  ${dataHoraBR(oc.created_at)}`, L - M, 14, { align: "right" });
  doc.setFontSize(8.5); doc.text(STATUS_OC[oc.status] || String(oc.status || "").toUpperCase(), L - M, 21, { align: "right" });

  const info = [
    ["PI", pi?.codigo || "—", "Data / hora", dataHoraBR(oc.created_at)],
    ["Cliente", pi?.cliente || "—", "Categoria", oc.categoria],
    ["Projeto", pi?.projeto || "—", "Registrado por", `${nome(oc.registrado_por)}${funcao(oc.registrado_por) ? ` (${funcao(oc.registrado_por)})` : ""}`],
    ["Status", STATUS_OC[oc.status] || oc.status || "—", "Decidido por", oc.decidido_por ? `${nome(oc.decidido_por)} em ${dataHoraBR(oc.decidido_em)}` : "—"],
  ];
  if (oc.editado_por) info.push(["Editado por", `${nome(oc.editado_por)} em ${dataHoraBR(oc.editado_em)}`, "", ""]);
  if (oc.motivo_rejeicao) info.push(["Motivo da reprovação", oc.motivo_rejeicao, "", ""]);
  autoTable(doc, {
    startY: 36, body: info, theme: "grid", margin: { left: M, right: M },
    styles: { fontSize: 9, cellPadding: 2.2, lineColor: [215, 224, 236], textColor: [15, 42, 68] },
    columnStyles: { 0: { fontStyle: "bold", fillColor: [244, 247, 251], cellWidth: 32, textColor: MUTED }, 1: { cellWidth: 60 }, 2: { fontStyle: "bold", fillColor: [244, 247, 251], cellWidth: 32, textColor: MUTED } },
  });

  const titulo = (texto, y) => {
    doc.setTextColor(...CYAN); doc.setFont("helvetica", "bold"); doc.setFontSize(11);
    doc.text(texto.toUpperCase(), M, y);
    doc.setDrawColor(...CYAN); doc.setLineWidth(0.4); doc.line(M, y + 1.5, M + largura, y + 1.5);
    return y + 6;
  };
  const garantir = (y, precisa) => (y + precisa > ALTURA_UTIL ? (doc.addPage(), 18) : y);

  let y = titulo("Descrição", doc.lastAutoTable.finalY + 10);
  doc.setFont("helvetica", "normal"); doc.setFontSize(10); doc.setTextColor(15, 42, 68);
  for (const linha of doc.splitTextToSize(oc.descricao || "Sem descrição.", largura)) { y = garantir(y, 5); doc.text(linha, M, y + 1); y += 5; }

  const midias = oc.midias || [];
  const fotos = midias.filter((m) => m.tipo === "foto"), videos = midias.filter((m) => m.tipo !== "foto");
  if (midias.length) {
    y = titulo(`Fotos e vídeos (${midias.length})`, garantir(y + 6, 20));
    const lf = (largura - 6) / 2;
    for (let k = 0; k < fotos.length; k += 2) {
      const par = [];
      for (const f of fotos.slice(k, k + 2)) { try { par.push(await carregarImagem(f.url)); } catch { par.push(null); } }
      const alts = par.map((img) => (img ? Math.min(85, lf * (img.h / img.w)) : 10));
      const alt = Math.max(...alts);
      y = garantir(y + 2, alt + 2);
      par.forEach((img, j) => {
        const x = M + j * (lf + 6);
        if (!img) { doc.setTextColor(...MUTED); doc.text("(foto indisponível)", x, y + 5); return; }
        const w = Math.min(lf, alts[j] * (img.w / img.h));
        doc.addImage(img.dados, "JPEG", x, y, w, alts[j]); doc.setDrawColor(215, 224, 236); doc.rect(x, y, w, alts[j]);
      });
      y += alt + 3;
    }
    for (const v of videos) { y = garantir(y, 6); doc.setTextColor(...CYAN); doc.setFontSize(9); doc.textWithLink(`Vídeo: ${v.nome || "abrir"} (link)`, M, y + 3, { url: v.url }); y += 6; }
  }

  y = titulo("Assinatura do cliente", garantir(y + 6, 50));
  if (oc.assinatura_cliente && oc.assinatura_cliente_imagem) {
    // assinatura reduzida e em JPEG: o PNG original em alta resolução deixava o PDF com ~1 MB
    const assin = await carregarImagem(oc.assinatura_cliente_imagem, 700).catch(() => null);
    const { w, h } = assin || await tamanhoDataUrl(oc.assinatura_cliente_imagem);
    const aw = 80, ah = Math.min(35, aw * (h / w));
    doc.addImage(assin ? assin.dados : oc.assinatura_cliente_imagem, assin ? "JPEG" : "PNG", M, y, aw, ah);
    doc.setDrawColor(...MUTED); doc.line(M, y + ah + 1, M + aw, y + ah + 1);
    doc.setFont("helvetica", "bold"); doc.setTextColor(15, 42, 68); doc.setFontSize(9.5);
    doc.text(`Assinado por: ${oc.assinatura_cliente_nome || "(nome não informado)"}`, M, y + ah + 5.5);
  } else {
    doc.setFontSize(9.5); doc.setTextColor(...MUTED); doc.text("Assinatura do cliente não coletada nesta ocorrência.", M, y + 2);
  }

  const total = doc.getNumberOfPages();
  for (let p = 1; p <= total; p++) {
    doc.setPage(p); doc.setFont("helvetica", "normal"); doc.setFontSize(7.5); doc.setTextColor(...MUTED);
    doc.text(`${baseNomeOcorrencia(oc, pi)}.pdf  ·  gerado em ${new Date().toLocaleString("pt-BR")}`, M, 291);
    doc.text(`Página ${p} de ${total}`, L - M, 291, { align: "right" });
  }
  return doc.output("blob");
}

export async function gerarPdfOcorrencia(ocId) {
  const { data: oc, error } = await supabase.from("ocorrencias").select("*").eq("id", ocId).single();
  if (error || !oc) throw new Error(error?.message || "Ocorrência não encontrada");
  const [{ data: pi }, { data: pessoas }] = await Promise.all([
    supabase.from("pis").select("*").eq("id", oc.pi_id).single(),
    supabase.from("usuarios").select("id,nome,funcao"),
  ]);
  const blob = await montarPdfOcorrencia({ oc, pi, pessoas: pessoas || [] });
  const base = baseNomeOcorrencia(oc, pi);
  let caminho = oc.pdf_path;
  if (!caminho) {
    const { data } = await supabase.storage.from(BUCKET_DOCUMENTOS).list(pi.id, { limit: 1000, search: "OCORRENCIA_" });
    const existentes = new Set((data || []).map((f) => f.name));
    let nome = `${base}.pdf`;
    for (let n = 2; existentes.has(nome); n++) nome = `${base}_${n}.pdf`;
    caminho = `${pi.id}/${nome}`;
  }
  const { error: erroUpload } = await supabase.storage.from(BUCKET_DOCUMENTOS).upload(caminho, blob, { upsert: true, contentType: "application/pdf" });
  if (erroUpload) throw new Error(erroUpload.message);
  const { error: erroVinculo } = await gravarTolerante({ pdf_path: caminho, pdf_dispensado: false }, (d) => supabase.from("ocorrencias").update(d).eq("id", oc.id));
  if (erroVinculo) throw new Error(`PDF criado, mas não foi possível ligá-lo à ocorrência: ${erroVinculo.message}`);
  // ocorrência assinada pelo cliente: avisa os clientes com acesso a ocorrências assinadas (só na 1ª geração do PDF)
  if (oc.assinatura_cliente && !oc.pdf_path && !String(oc.status || "").startsWith("rejeit")) {
    chamarApi("/api/alertas", { acao: "cliente", piId: oc.pi_id || pi.id, tipo: "ocorrencia", detalhe: `Ocorrência: ${oc.categoria || ""}.` }).catch(() => {});
  }
  return caminho;
}

export async function gerarPdfOcorrenciaSeguro(ocId, avisar) {
  try { return await gerarPdfOcorrencia(ocId); } catch (e) {
    avisar?.(`Ocorrência salva, mas o PDF não foi gerado (${e.message}). Gere de novo em Documentos.`, "erro", 8000);
    return null;
  }
}
// Nome-base dos anexos (fotos/vídeos): o mesmo do documento a que pertencem.
// tipo: "RDO" | "OCORRENCIA" | "SOLICITACAO"; data: "AAAA-MM-DD" (ou vazio = hoje)
export function nomeBaseAnexo(tipo, data, pi) {
  if (!pi) return null;
  const hoje = new Date();
  const iso = data || `${hoje.getFullYear()}-${String(hoje.getMonth() + 1).padStart(2, "0")}-${String(hoje.getDate()).padStart(2, "0")}`;
  return `${tipo}_${String(iso).replace(/-/g, "").slice(0, 8)}_${limparNome(pi.codigo)}_${limparNome(pi.cliente)}`;
}

// ---------------- Cronograma do PI em PDF (layout da planilha "CRONO MASTER") ----------------
// A3 paisagem: placar (Total/Closed/On-Time/Delayed), tabela EAP · Atividade · Resp. · Duração ·
// Dias úteis · Evolução · Início · Término · Status e o Gantt (diário; semanal se o projeto for longo).
export function baseNomeCronograma(pi) {
  const h = new Date();
  const data = `${h.getFullYear()}${String(h.getMonth() + 1).padStart(2, "0")}${String(h.getDate()).padStart(2, "0")}`;
  return `CRONOGRAMA_${data}_${limparNome(pi?.codigo)}_${limparNome(pi?.cliente)}`;
}
const tsDia = (iso) => (iso ? new Date(`${String(iso).slice(0, 10)}T12:00:00`).getTime() : null);
const DIA = 86400000;
function diasUteis(ini, fim) {
  if (!ini || !fim || fim < ini) return 0;
  let n = 0;
  for (let t = ini; t <= fim; t += DIA) { const d = new Date(t).getDay(); if (d !== 0 && d !== 6) n++; }
  return n;
}
// nivel: "completo" = todos os níveis (macro › sub › detalhamento, com horário), igual ao Configurar Cronograma
//        "macro"    = só as macro-etapas (cada uma com o resultado das suas sub-etapas)
export async function gerarPdfCronograma({ pi, etapas: etapasBrutas, nivel: nivelArq = "completo" }) {
  const etapas = consolidarMacros(etapasBrutas); // macro = resultado das sub-etapas
  const [{ jsPDF }] = await Promise.all([import("jspdf")]);
  const doc = new jsPDF({ unit: "mm", format: "a3", orientation: "landscape", compress: true });
  const W = 420, H = 297, M = 8;
  const NAVY = [0, 32, 96], AZUL_PI = [0, 176, 240], MACRO = [221, 235, 247], GRADE = [190, 196, 204], TEXTO = [20, 24, 32], CINZA = [110, 118, 130];
  const COR_PLAN = [157, 195, 230], COR_FEITO = [0, 64, 128], COR_ATRASO = [192, 0, 0];
  const hoje = tsDia(new Date().toLocaleDateString("sv-SE"));

  // linhas: PI, macros e sub-etapas com numeração EAP (1, 1.1, 1.2...)
  const ordem = (a, b) => (a.ordem ?? 999999) - (b.ordem ?? 999999) || String(a.created_at || "").localeCompare(String(b.created_at || ""));
  const macros = etapas.filter((e) => !e.parent_etapa_id).sort(ordem);
  const linhas = [];
  const filhosDe = (id) => etapas.filter((s) => s.parent_etapa_id === id).sort(ordem);
  const desce = (e, eap, nv) => {
    const fs = filhosDe(e.id);
    linhas.push({ e, eap, nivel: nv, subs: fs });
    if (nivelArq !== "macro" && nv < 4) fs.forEach((s, k) => desce(s, `${eap}.${k + 1}`, nv + 1));
  };
  macros.forEach((m, i) => desce(m, String(i + 1), 0));
  const horario = (e) => (e.hora_inicio || e.hora_fim ? ` (${String(e.hora_inicio || "?").slice(0, 5)}–${String(e.hora_fim || "?").slice(0, 5)})` : "");
  const pct = (e) => (e.status === "concluida" ? 100 : Math.max(0, Math.min(100, Number(e.percentual) || 0)));
  const statusDe = (e) => {
    const f = tsDia(e.data_prevista_fim);
    if (pct(e) >= 100) return "Closed";
    return f !== null && f < hoje ? "Delayed" : "On-Time";
  };
  const ini = (e) => tsDia(e.data_prevista_inicio), fim = (e) => tsDia(e.data_prevista_fim) ?? tsDia(e.data_prevista_inicio);
  const tempos = etapas.flatMap((e) => [ini(e), fim(e)]).filter(Boolean);
  const piIni = tempos.length ? Math.min(...tempos) : hoje, piFim = tempos.length ? Math.max(...tempos) : hoje + 13 * DIA;
  const evolPi = avancoPonderado(etapas) ?? 0;
  const todas = [{ e: { nome: `${pi?.codigo || ""} - ${pi?.cliente || ""}${pi?.projeto ? ` - ${pi.projeto}` : ""}`, data_prevista_inicio: new Date(piIni).toISOString().slice(0, 10),
    data_prevista_fim: new Date(piFim).toISOString().slice(0, 10), percentual: evolPi, status: evolPi >= 100 ? "concluida" : "" }, eap: "", nivel: -1 }, ...linhas];

  // placar
  const cont = { Closed: 0, "On-Time": 0, Delayed: 0 };
  linhas.forEach((l) => { cont[statusDe(l.e)]++; });

  // escala do Gantt: de segunda a domingo; diário se couber, senão semanal
  const seg = (t) => { const d = new Date(t); const w = (d.getDay() + 6) % 7; return t - w * DIA; };
  const gIni = seg(piIni), gFim = seg(piFim) + 6 * DIA;
  const nDias = Math.round((gFim - gIni) / DIA) + 1;
  const COLS = [["EAP", 11], ["NOME DA ATIVIDADE", 92], ["RESP.", 32], ["DURAÇÃO", 15], ["DIAS\nÚTEIS", 12], ["EVOLUÇÃO", 22], ["INÍCIO", 17], ["TÉRMINO", 17], ["STATUS", 17]];
  const larguraTabela = COLS.reduce((s, [, w]) => s + w, 0);
  const gX = M + larguraTabela, gW = W - M - gX;
  const semanal = gW / nDias < 1.7;
  const unidades = semanal ? Math.ceil(nDias / 7) : nDias;
  const cw = gW / unidades;
  const xDe = (t) => gX + ((t - gIni) / DIA / (semanal ? 7 : 1)) * cw;
  const fmt = (t) => (t ? new Date(t).toLocaleDateString("pt-BR", { day: "2-digit", month: "2-digit", year: "2-digit" }) : "—");
  const MESES = ["JAN", "FEV", "MAR", "ABR", "MAI", "JUN", "JUL", "AGO", "SET", "OUT", "NOV", "DEZ"];
  const logo = await carregarLogo();

  const cabecalho = () => {
    if (logo) doc.addImage(logo, "JPEG", M, 6, 30, 21.9, "logo-contric");
    doc.setFont("helvetica", "bold"); doc.setFontSize(16); doc.setTextColor(...NAVY);
    doc.text(nivelArq === "macro" ? "CRONOGRAMA — MACRO-ETAPAS" : "CRONOGRAMA", M + 36, 13);
    doc.setFontSize(11); doc.setTextColor(...TEXTO);
    doc.text(doc.splitTextToSize(todas[0].e.nome, 180)[0], M + 36, 19.5);
    doc.setFont("helvetica", "normal"); doc.setFontSize(8); doc.setTextColor(...CINZA);
    doc.text(`Emitido em ${new Date().toLocaleDateString("pt-BR")} · Início do projeto ${fmt(piIni)} · Término ${fmt(piFim)}`, M + 36, 25);
    // placar
    const px = 240, py = 5; const itens = [["Total", linhas.length, [255, 255, 255], TEXTO], ["Closed", cont.Closed, [0, 32, 96], [255, 255, 255]], ["On-Time", cont["On-Time"], [0, 200, 80], [255, 255, 255]], ["Delayed", cont.Delayed, [230, 0, 0], [255, 255, 255]]];
    itens.forEach(([r, v, f, c], i) => {
      const y = py + i * 5;
      doc.setFillColor(...f); doc.setDrawColor(...GRADE); doc.rect(px, y, 22, 5, "FD"); doc.rect(px + 22, y, 12, 5, "FD");
      doc.setFont("helvetica", "bold"); doc.setFontSize(8); doc.setTextColor(...c);
      doc.text(r, px + 2, y + 3.6); doc.text(String(v), px + 32, y + 3.6, { align: "right" });
    });
    // legenda
    const lx = 285; const leg = [["Planejado", COR_PLAN], ["% Concluído", COR_FEITO], ["Atraso (além do planejado)", COR_ATRASO], ["Hoje", [255, 192, 0]]];
    leg.forEach(([r, c], i) => {
      const y = 6 + i * 5; doc.setFillColor(...c); doc.rect(lx, y, 6, 3.2, "F");
      doc.setFont("helvetica", "normal"); doc.setFontSize(8); doc.setTextColor(...TEXTO); doc.text(r, lx + 8, y + 2.7);
    });
    // títulos das colunas + régua do Gantt (3 faixas: mês, semana, dia)
    const y0 = 30, hCab = 15;
    let x = M;
    doc.setFillColor(...NAVY); doc.rect(M, y0, larguraTabela, hCab, "F");
    doc.setTextColor(255, 255, 255); doc.setFont("helvetica", "bold"); doc.setFontSize(7.5);
    COLS.forEach(([r, w]) => { const ls = r.split("\n"); ls.forEach((l, k) => doc.text(l, x + w / 2, y0 + hCab / 2 + 1 - (ls.length - 1) * 1.6 + k * 3.2, { align: "center" })); x += w; });
    doc.setFillColor(...NAVY); doc.rect(gX, y0, gW, hCab, "F");
    doc.setFontSize(6.5);
    // meses
    let mesAtual = -1, xm = gX;
    for (let u = 0; u <= unidades; u++) {
      const t = gIni + u * DIA * (semanal ? 7 : 1); const m = new Date(t).getMonth();
      if (m !== mesAtual || u === unidades) {
        if (mesAtual >= 0) { const xf = gX + u * cw; doc.setDrawColor(255, 255, 255); doc.line(xf, y0, xf, y0 + 5); if (xf - xm > 8) doc.text(`${MESES[mesAtual]}/${String(new Date(t - DIA).getFullYear()).slice(2)}`, (xm + xf) / 2, y0 + 3.6, { align: "center" }); }
        mesAtual = m; xm = gX + u * cw;
      }
    }
    // semanas e dias
    for (let u = 0; u < unidades; u++) {
      const t = gIni + u * DIA * (semanal ? 7 : 1), xx = gX + u * cw, d = new Date(t);
      if (semanal || d.getDay() === 1) {
        const larg = semanal ? cw : cw * 7;
        const primeiroJan = new Date(d.getFullYear(), 0, 1); const sem = Math.ceil(((t - primeiroJan.getTime()) / DIA + primeiroJan.getDay() + 1) / 7);
        doc.setDrawColor(255, 255, 255); doc.line(xx, y0 + 5, xx, y0 + hCab);
        if (larg > 5) doc.text(`S${sem}`, xx + larg / 2, y0 + 8.6, { align: "center" });
      }
      if (!semanal && cw >= 3.2) { doc.setFontSize(5.5); doc.text(String(d.getDate()), xx + cw / 2, y0 + 13.4, { align: "center" }); doc.setFontSize(6.5); }
      if (semanal) doc.text(String(d.getDate()).padStart(2, "0"), xx + cw / 2, y0 + 13.4, { align: "center" });
    }
    return y0 + hCab;
  };

  const hL = 5.6, rodapeY = H - 6;
  let y = cabecalho();
  // nome e responsável completos: quebram em quantas linhas precisar e a linha da tabela cresce
  // (antes só a 1ª linha do texto era impressa e o resto do nome sumia)
  const LH = 3.0; // altura de cada linha de texto
  for (const [idx, l] of todas.entries()) {
    doc.setFont("helvetica", l.nivel <= 0 ? "bold" : "normal"); doc.setFontSize(7.3);
    const padNome = 1.2 + Math.max(0, l.nivel) * 3;
    const linhasNome = doc.splitTextToSize(`${l.e.nome || ""}${l.nivel >= 2 ? horario(l.e) : ""}`, COLS[1][1] - padNome - 1);
    const linhasResp = doc.splitTextToSize(String(l.e.responsavel_texto || ""), COLS[2][1] - 2.2);
    const nLin = Math.max(1, linhasNome.length, linhasResp.length);
    const hRow = Math.max(hL, nLin * LH + 2.2);
    const yTxt = (n) => y + hRow / 2 - ((n - 1) * LH) / 2 + 1.1; // 1ª linha, centralizado na vertical
    if (y + hRow > rodapeY - 2) { doc.addPage(); y = cabecalho(); }
    const e = l.e, a = ini(e), f = fim(e), p = pct(e);
    const fundo = l.nivel === -1 ? AZUL_PI : l.nivel === 0 ? MACRO : [255, 255, 255];
    doc.setFillColor(...fundo); doc.rect(M, y, larguraTabela, hRow, "F");
    // fundo do Gantt: fim de semana e hoje
    doc.setFillColor(255, 255, 255); doc.rect(gX, y, gW, hRow, "F");
    if (!semanal) for (let u = 0; u < unidades; u++) { const d = new Date(gIni + u * DIA).getDay(); if (d === 0 || d === 6) { doc.setFillColor(242, 243, 245); doc.rect(gX + u * cw, y, cw, hRow, "F"); } }
    if (hoje >= gIni && hoje <= gFim) { doc.setFillColor(255, 236, 170); doc.rect(xDe(hoje), y, semanal ? cw / 7 : cw, hRow, "F"); }
    // células da tabela
    const st = l.nivel === -1 ? (p >= 100 ? "Closed" : "") : statusDe(e);
    // duração e dias úteis: da própria etapa; na macro com subs, a SOMA das sub-etapas
    const durac = (x) => { const xa = ini(x), xf = fim(x); return xa && xf ? [Math.round((xf - xa) / DIA) + 1, diasUteis(xa, xf)] : [0, 0]; };
    const [dd, du] = l.subs?.length ? l.subs.reduce((s, x) => { const [c, u] = durac(x); return [s[0] + c, s[1] + u]; }, [0, 0]) : (a && f ? durac(e) : [null, null]);
    const valores = [l.eap, e.nome || "", e.responsavel_texto || "", dd === null ? "" : String(dd), du === null ? "" : String(du), null, fmt(a), fmt(f), st];
    let x = M;
    doc.setFont("helvetica", l.nivel <= 0 ? "bold" : "normal"); doc.setFontSize(7.3); doc.setTextColor(...(l.nivel === -1 ? [255, 255, 255] : TEXTO));
    COLS.forEach(([, w], c) => {
      doc.setDrawColor(...GRADE); doc.setLineWidth(0.15); doc.rect(x, y, w, hRow);
      const meio = yTxt(1);
      if (c === 5) {
        // evolução: barra de dados + %
        const hb = hL - 2.4, yb = y + (hRow - hb) / 2;
        doc.setFillColor(...(l.nivel === -1 ? [0, 112, 192] : [189, 215, 238])); doc.rect(x + 1, yb, (w - 2) * (p / 100), hb, "F");
        doc.setTextColor(...(l.nivel === -1 ? [255, 255, 255] : TEXTO)); doc.text(`${p}%`, x + w - 1.2, meio, { align: "right" });
      } else if (c === 8 && st) {
        const cor = st === "Closed" ? [0, 32, 96] : st === "Delayed" ? [230, 0, 0] : [0, 200, 80];
        doc.setFillColor(...cor); doc.rect(x + 0.6, y + 0.6, w - 1.2, hRow - 1.2, "F");
        doc.setTextColor(255, 255, 255); doc.setFont("helvetica", "bold"); doc.text(st, x + w / 2, meio, { align: "center" });
        doc.setFont("helvetica", l.nivel <= 0 ? "bold" : "normal"); doc.setTextColor(...(l.nivel === -1 ? [255, 255, 255] : TEXTO));
      } else if (c === 1 || c === 2) {
        const ls = c === 1 ? linhasNome : linhasResp;
        const pad = c === 1 ? padNome : 1.2;
        ls.forEach((t, k) => doc.text(t, x + pad, yTxt(ls.length) + k * LH));
      } else {
        const txt = doc.splitTextToSize(String(valores[c] ?? ""), w - 2.2)[0] || "";
        doc.text(txt, x + w / 2, meio, { align: "center" });
      }
      x += w;
    });
    // barra no Gantt: planejado (claro) + % concluído (escuro) + atraso (vermelho, do fim até hoje)
    if (a && f) {
      const x1 = xDe(a), x2 = xDe(f + DIA), hb = l.nivel >= 2 ? 2.1 : l.nivel === 1 ? 2.6 : 3.2, yb = y + (hRow - hb) / 2;
      doc.setFillColor(...(l.nivel === -1 ? [0, 120, 200] : COR_PLAN)); doc.rect(x1, yb, Math.max(0.6, x2 - x1), hb, "F");
      doc.setFillColor(...COR_FEITO); doc.rect(x1, yb, Math.max(0, (x2 - x1) * (p / 100)), hb, "F");
      if (p < 100 && hoje > f + DIA - 1) { const xh = Math.min(xDe(hoje + DIA), gX + gW); if (xh > x2) { doc.setFillColor(...COR_ATRASO); doc.rect(x2, yb, xh - x2, hb, "F"); } }
    }
    doc.setDrawColor(...GRADE); doc.rect(gX, y, gW, hRow);
    y += hRow;
    if (idx === todas.length - 1) break;
  }
  const total = doc.getNumberOfPages();
  for (let p = 1; p <= total; p++) {
    doc.setPage(p); doc.setFont("helvetica", "normal"); doc.setFontSize(7.5); doc.setTextColor(...CINZA);
    doc.text(`Cronograma - ${pi?.codigo || ""} - ${pi?.cliente || ""}  ·  gerado pelo SGO Contric em ${new Date().toLocaleString("pt-BR")}`, M, H - 3);
    doc.text(`Página ${p} de ${total}`, W - M, H - 3, { align: "right" });
  }
  return doc.output("blob");
}

// ---------------- Cronograma em Excel (mesmo layout, com fórmulas e Gantt "vivo") ----------------
// Duração, dias úteis, status e as linhas de macro/PI são FÓRMULAS; o Gantt é formatação condicional:
// mudando datas ou % no Excel, barras, status e placar se atualizam sozinhos.
export async function gerarExcelCronograma({ pi, etapas: etapasBrutas, nivel: nivelArq = "completo" }) {
  const ExcelJS = (await import("exceljs")).default;
  const etapas = consolidarMacros(etapasBrutas);
  const ordem = (a, b) => (a.ordem ?? 999999) - (b.ordem ?? 999999) || String(a.created_at || "").localeCompare(String(b.created_at || ""));
  const macros = etapas.filter((e) => !e.parent_etapa_id).sort(ordem);
  const dt = (iso) => (iso ? new Date(`${String(iso).slice(0, 10)}T00:00:00Z`) : null);
  const pct = (e) => (e.status === "concluida" ? 1 : Math.max(0, Math.min(100, Number(e.percentual) || 0)) / 100);

  const wb = new ExcelJS.Workbook();
  wb.creator = "SGO Contric";
  const ws = wb.addWorksheet("CRONO MASTER", { views: [{ state: "frozen", xSplit: 10, ySplit: 7, showGridLines: false }],
    pageSetup: { paperSize: 8, orientation: "landscape", fitToPage: true, fitToWidth: 1, fitToHeight: 0 } });
  const NAVY = "FF002060", AZUL_PI = "FF00B0F0", MACRO = "FFDDEBF7", BRANCO = "FFFFFFFF";
  const borda = { top: { style: "thin", color: { argb: "FFBFC4CC" } }, left: { style: "thin", color: { argb: "FFBFC4CC" } }, bottom: { style: "thin", color: { argb: "FFBFC4CC" } }, right: { style: "thin", color: { argb: "FFBFC4CC" } } };
  const fill = (argb) => ({ type: "pattern", pattern: "solid", fgColor: { argb } });

  // colunas: A margem · B EAP · C atividade · D resp · E duração · F dias úteis · G evolução · H início · I término · J status · K.. Gantt
  [2, 7, 60, 22, 9, 8, 11, 11, 11, 10].forEach((w, i) => { ws.getColumn(i + 1).width = w; });
  // logo da Contric (obrigatório) no canto superior esquerdo; títulos recuados para não ficar embaixo dele
  await inserirLogoExcel(wb, ws, { col: 1, row: 0 });
  ws.getCell("C1").value = nivelArq === "macro" ? "CRONOGRAMA — MACRO-ETAPAS" : "CRONOGRAMA"; ws.getCell("C1").font = { bold: true, size: 16, color: { argb: NAVY } };
  ["C1", "C2", "C3"].forEach((c) => { ws.getCell(c).alignment = { indent: 10, vertical: "middle" }; });
  [1, 2, 3, 4].forEach((r) => { ws.getRow(r).height = 18; });
  ws.getCell("C2").value = `${pi?.codigo || ""} - ${pi?.cliente || ""}${pi?.projeto ? ` - ${pi.projeto}` : ""}`; ws.getCell("C2").font = { bold: true, size: 12 };
  ws.getCell("C3").value = `Emitido pelo SGO Contric em ${new Date().toLocaleDateString("pt-BR")}`; ws.getCell("C3").font = { size: 9, color: { argb: "FF6E7682" } };

  // linhas: PI, macros e subs (EAP 1, 1.1...)
  // completo: macro › sub › detalhamento (grupo = soma/mín/máx dos filhos por fórmula) · macro: só as macros
  const linhas = [{ tipo: "pi" }];
  const filhosDe = (id) => etapas.filter((s) => s.parent_etapa_id === id).sort(ordem);
  const desce = (e, eap, nv) => {
    const fs = filhosDe(e.id), abre = nivelArq !== "macro" && fs.length > 0 && nv < 4;
    const l = { tipo: abre ? "macro" : "folha", e, eap, nv, nivelMacro: nv === 0, filhos: [], subsOcultas: !abre ? fs : [] };
    l.idx = linhas.length; linhas.push(l);
    if (abre) fs.forEach((s, k) => l.filhos.push(desce(s, `${eap}.${k + 1}`, nv + 1)));
    return l;
  };
  macros.forEach((m, i) => desce(m, String(i + 1), 0));
  const tsU = (iso) => (iso ? new Date(`${String(iso).slice(0, 10)}T12:00:00`).getTime() : null);
  const L0 = 8, ultima = L0 + linhas.length - 1;

  // escala do Gantt: segunda antes do início até o domingo depois do término (máx. 1 ano)
  const tempos = etapas.flatMap((e) => [dt(e.data_prevista_inicio), dt(e.data_prevista_fim)]).filter(Boolean).map((d) => d.getTime());
  const DIA = 86400000;
  const hojeUtc = Date.UTC(new Date().getFullYear(), new Date().getMonth(), new Date().getDate());
  let gIni = tempos.length ? Math.min(...tempos) : hojeUtc, gFim = tempos.length ? Math.max(...tempos) : hojeUtc + 13 * DIA;
  gIni -= ((new Date(gIni).getUTCDay() + 6) % 7) * DIA;
  gFim += (6 - ((new Date(gFim).getUTCDay() + 6) % 7)) * DIA;
  const nDias = Math.min(371, Math.round((gFim - gIni) / DIA) + 1);
  const C0 = 11;
  const letra = (n) => { let s = ""; while (n > 0) { const m = (n - 1) % 26; s = String.fromCharCode(65 + m) + s; n = Math.floor((n - 1) / 26); } return s; };
  const colFim = C0 + nDias - 1, LK = letra(C0), LF = letra(colFim);

  // cabeçalho (linha 7) + régua: linha 5 mês, linha 6 semana, linha 7 dia (data real, mostrada como dia)
  const cab = ["EAP", "NOME DA ATIVIDADE", "RESP.", "DURAÇÃO", "DIAS ÚTEIS", "EVOLUÇÃO", "INÍCIO", "TÉRMINO", "STATUS"];
  cab.forEach((t, i) => { const c = ws.getCell(7, i + 2); c.value = t; c.font = { bold: true, color: { argb: BRANCO }, size: 9 }; c.fill = fill(NAVY); c.alignment = { horizontal: "center", vertical: "middle", wrapText: true }; c.border = borda; });
  ws.getRow(7).height = 30;
  const MESES = ["JAN", "FEV", "MAR", "ABR", "MAI", "JUN", "JUL", "AGO", "SET", "OUT", "NOV", "DEZ"];
  let iniMes = C0;
  for (let k = 0; k < nDias; k++) {
    const col = C0 + k, d = new Date(gIni + k * DIA);
    ws.getColumn(col).width = 2.9;
    const c7 = ws.getCell(7, col); c7.value = d; c7.numFmt = "d"; c7.font = { size: 7, color: { argb: BRANCO } }; c7.fill = fill(NAVY); c7.alignment = { horizontal: "center", vertical: "middle", textRotation: 0 };
    if (d.getUTCDay() === 1) {
      const c6 = ws.getCell(6, col); c6.value = { formula: `"S"&WEEKNUM(${letra(col)}7,2)` }; c6.font = { size: 8, bold: true, color: { argb: BRANCO } }; c6.fill = fill(NAVY);
      if (k + 6 < nDias) ws.mergeCells(6, col, 6, col + 6);
      ws.getCell(6, col).alignment = { horizontal: "center" };
    }
    const prox = new Date(gIni + (k + 1) * DIA);
    if (k === nDias - 1 || prox.getUTCMonth() !== d.getUTCMonth()) {
      if (col > iniMes) ws.mergeCells(5, iniMes, 5, col);
      const c5 = ws.getCell(5, iniMes); c5.value = `${MESES[d.getUTCMonth()]}/${String(d.getUTCFullYear()).slice(2)}`; c5.font = { size: 9, bold: true, color: { argb: BRANCO } }; c5.fill = fill(NAVY); c5.alignment = { horizontal: "center" };
      iniMes = col + 1;
    }
  }

  // linhas de dados
  const linhaPi = L0;
  const macrosLinhas = [];
  linhas.forEach((l, idx) => {
    const r = L0 + idx; const row = ws.getRow(r); row.height = 16;
    const set = (col, v, numFmt) => { const c = ws.getCell(r, col); c.value = v; if (numFmt) c.numFmt = numFmt; c.border = borda; c.font = { size: 9, bold: l.tipo !== "folha" || l.nivelMacro }; return c; };
    if (l.tipo === "pi") {
      set(2, ""); set(3, `${pi?.codigo || ""} - ${pi?.cliente || ""}${pi?.projeto ? ` - ${pi.projeto}` : ""}`); set(4, "");
      set(5, { formula: `I${r}-H${r}+1` }); set(6, { formula: `NETWORKDAYS(H${r},I${r})` });
      set(8, { formula: `MIN(H${r + 1}:H${ultima})` }, "dd/mm/yy"); set(9, { formula: `MAX(I${r + 1}:I${ultima})` }, "dd/mm/yy");
      for (let c = 2; c <= 10; c++) { ws.getCell(r, c).fill = fill(AZUL_PI); ws.getCell(r, c).font = { size: 9, bold: true, color: { argb: BRANCO } }; }
      return;
    }
    const e = l.e;
    set(2, l.eap).alignment = { horizontal: "center" };
    // nome e responsável completos: quebra de linha automática e altura da linha conforme o texto
    const hr = l.nv >= 2 && (e.hora_inicio || e.hora_fim) ? ` (${String(e.hora_inicio || "?").slice(0, 5)}–${String(e.hora_fim || "?").slice(0, 5)})` : "";
    set(3, `${e.nome || ""}${hr}`).alignment = { indent: l.nv * 2, wrapText: true, vertical: "middle" };
    set(4, e.responsavel_texto || "").alignment = { wrapText: true, vertical: "middle" };
    const nLin = Math.max(1, Math.ceil(String(e.nome || "").length / (l.nivelMacro ? 62 : 58)), Math.ceil(String(e.responsavel_texto || "").length / 22));
    row.height = Math.max(16, nLin * 12.5 + 3);
    if (l.tipo === "macro") {
      // grupo: resultado dos filhos DIRETOS (que podem ser grupos também) — ponderado pela duração
      const rs = l.filhos.map((x) => L0 + x.idx), lista = (c) => rs.map((q) => `${c}${q}`).join(",");
      set(5, { formula: `SUM(${lista("E")})` }); set(6, { formula: `SUM(${lista("F")})` });
      set(7, { formula: `IFERROR((${rs.map((q) => `N(G${q})*N(E${q})`).join("+")})/(${rs.map((q) => `N(E${q})`).join("+")}),AVERAGE(${lista("G")}))` }, "0%");
      set(8, { formula: `MIN(${lista("H")})` }, "dd/mm/yy"); set(9, { formula: `MAX(${lista("I")})` }, "dd/mm/yy");
      if (l.nivelMacro) macrosLinhas.push(r);
    } else if (l.subsOcultas.length) {
      // só macro: duração e dias úteis = soma das sub-etapas (igual ao PDF); datas e % já consolidados
      const soma = l.subsOcultas.reduce((s, x) => { const a = tsU(x.data_prevista_inicio), z = tsU(x.data_prevista_fim); return a && z && z >= a ? [s[0] + Math.round((z - a) / DIA) + 1, s[1] + diasUteis(a, z)] : s; }, [0, 0]);
      set(5, soma[0]); set(6, soma[1]);
      set(7, pct(e), "0%"); set(8, dt(e.data_prevista_inicio), "dd/mm/yy"); set(9, dt(e.data_prevista_fim), "dd/mm/yy");
      if (l.nivelMacro) macrosLinhas.push(r);
    } else {
      set(5, { formula: `IF(OR(H${r}="",I${r}=""),"",I${r}-H${r}+1)` }); set(6, { formula: `IF(OR(H${r}="",I${r}=""),"",NETWORKDAYS(H${r},I${r}))` });
      set(7, pct(e), "0%"); set(8, dt(e.data_prevista_inicio), "dd/mm/yy"); set(9, dt(e.data_prevista_fim), "dd/mm/yy");
      if (l.nivelMacro) macrosLinhas.push(r);
    }
    set(10, { formula: `IF(G${r}>=1,"Closed",IF(AND(I${r}<TODAY(),G${r}<1),"Delayed","On-Time"))` }).alignment = { horizontal: "center" };
    for (const c of [5, 6, 8, 9]) ws.getCell(r, c).alignment = { horizontal: "center" };
    if (l.nivelMacro) for (let c = 2; c <= 10; c++) ws.getCell(r, c).fill = fill(MACRO);
  });
  // evolução do PI = média das macros ponderada pela duração (a duração da macro é a soma das sub-etapas)
  ws.getCell(linhaPi, 7).value = macrosLinhas.length ? { formula: `IFERROR((${macrosLinhas.map((r) => `N(G${r})*N(E${r})`).join("+")})/(${macrosLinhas.map((r) => `N(E${r})`).join("+")}),AVERAGE(${macrosLinhas.map((r) => `G${r}`).join(",")}))` } : 0;
  ws.getCell(linhaPi, 7).numFmt = "0%";
  ws.getCell(linhaPi, 10).value = { formula: `IF(G${linhaPi}>=1,"Closed","")` };
  for (let r = L0; r <= ultima; r++) for (let c = C0; c <= colFim; c++) ws.getCell(r, c).border = { bottom: { style: "thin", color: { argb: "FFD5D9DF" } } };

  // placar (como na planilha): contagem dos status das etapas
  const placar = [["Total", `COUNTA(J${L0 + 1}:J${ultima})`, BRANCO, "FF141820"], ["Closed", `COUNTIF(J${L0 + 1}:J${ultima},"Closed")`, NAVY, BRANCO], ["On-Time", `COUNTIF(J${L0 + 1}:J${ultima},"On-Time")`, "FF00C850", BRANCO], ["Delayed", `COUNTIF(J${L0 + 1}:J${ultima},"Delayed")`, "FFE60000", BRANCO]];
  placar.forEach(([rot, f, bg, fc], i) => {
    const a = ws.getCell(1 + i, 8), b = ws.getCell(1 + i, 9);
    a.value = rot; b.value = { formula: f };
    [a, b].forEach((c) => { c.fill = fill(bg); c.font = { bold: true, size: 9, color: { argb: fc } }; c.border = borda; });
  });
  // legenda
  [["Planejado", "FF9DC3E6"], ["% Concluído", "FF004080"], ["Atraso (além do planejado)", "FFC00000"], ["Hoje", "FFFFE699"]].forEach(([t, c], i) => {
    ws.getCell(1 + i, 11).fill = fill(c); ws.getCell(1 + i, 12).value = t; ws.getCell(1 + i, 12).font = { size: 9 };
  });

  // na formatação condicional o Excel pinta com a cor de FUNDO do padrão (bgColor)
  const fillCF = (argb) => ({ type: "pattern", pattern: "solid", bgColor: { argb } });
  // formatação condicional: status, barra de evolução e Gantt
  const faixa = `${LK}${L0}:${LF}${ultima}`;
  ws.addConditionalFormatting({ ref: `J${L0}:J${ultima}`, rules: [
    { type: "containsText", operator: "containsText", text: "Closed", priority: 1, style: { fill: fillCF(NAVY), font: { color: { argb: BRANCO }, bold: true } } },
    { type: "containsText", operator: "containsText", text: "Delayed", priority: 2, style: { fill: fillCF("FFE60000"), font: { color: { argb: BRANCO }, bold: true } } },
    { type: "containsText", operator: "containsText", text: "On-Time", priority: 3, style: { fill: fillCF("FF00C850"), font: { color: { argb: BRANCO }, bold: true } } },
  ] });
  ws.addConditionalFormatting({ ref: `G${L0}:G${ultima}`, rules: [{ type: "dataBar", priority: 4, minLength: 0, maxLength: 100, cfvo: [{ type: "num", value: 0 }, { type: "num", value: 1 }], color: { argb: "FF9DC3E6" }, gradient: false }] });
  const c1 = `${LK}$7`, h = `$H${L0}`, i = `$I${L0}`, g = `$G${L0}`;
  ws.addConditionalFormatting({ ref: faixa, rules: [
    { type: "expression", priority: 5, formulae: [`${c1}=TODAY()`], style: { fill: fillCF("FFFFE699") } },
    { type: "expression", priority: 6, formulae: [`AND(${h}<>"",${c1}>=${h},${c1}<=${i},${c1}<${h}+(${i}-${h}+1)*${g})`], style: { fill: fillCF("FF004080") } },
    { type: "expression", priority: 7, formulae: [`AND(${i}<>"",${c1}>${i},${c1}<=TODAY(),${g}<1)`], style: { fill: fillCF("FFC00000") } },
    { type: "expression", priority: 8, formulae: [`AND(${h}<>"",${c1}>=${h},${c1}<=${i})`], style: { fill: fillCF("FF9DC3E6") } },
    { type: "expression", priority: 9, formulae: [`WEEKDAY(${c1},2)>5`], style: { fill: fillCF("FFF2F3F5") } },
  ] });

  const buf = await wb.xlsx.writeBuffer();
  return new Blob([buf], { type: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" });
}

// logo nas planilhas Excel (obrigatório): imagem ancorada no canto superior esquerdo
export async function inserirLogoExcel(wb, ws, { col = 0, row = 0, largura = 96, altura = 70 } = {}) {
  const logo = await carregarLogo();
  const id = wb.addImage({ base64: logo, extension: "jpeg" });
  ws.addImage(id, { tl: { col, row }, ext: { width: largura, height: altura }, editAs: "oneCell" });
}

// Excel genérico com logo, título, cabeçalho azul, filtro e linha congelada (ex: Controle de Horas)
export async function gerarExcelTabela({ titulo, subtitulo = "", cabecalho, linhas, larguras = [], nomeAba = "Dados", formatos = {} }) {
  const ExcelJS = (await import("exceljs")).default;
  const wb = new ExcelJS.Workbook(); wb.creator = "SGO Contric";
  const L0 = 6; // linha do cabeçalho da tabela
  const ws = wb.addWorksheet(nomeAba, { views: [{ state: "frozen", ySplit: L0, showGridLines: false }], pageSetup: { orientation: "landscape", fitToPage: true, fitToWidth: 1, fitToHeight: 0 } });
  cabecalho.forEach((_, i) => { ws.getColumn(i + 1).width = larguras[i] || 14; });
  await inserirLogoExcel(wb, ws, { col: 0, row: 0 });
  const t = ws.getCell(1, 3); t.value = titulo; t.font = { bold: true, size: 15, color: { argb: "FF002060" } };
  const s = ws.getCell(2, 3); s.value = subtitulo; s.font = { size: 10, color: { argb: "FF4A5262" } };
  const e = ws.getCell(3, 3); e.value = `Emitido pelo SGO Contric em ${new Date().toLocaleString("pt-BR")}`; e.font = { size: 9, color: { argb: "FF6E7682" } };
  [1, 2, 3, 4, 5].forEach((r) => { ws.getRow(r).height = 16; });
  const borda = { top: { style: "thin", color: { argb: "FFBFC4CC" } }, left: { style: "thin", color: { argb: "FFBFC4CC" } }, bottom: { style: "thin", color: { argb: "FFBFC4CC" } }, right: { style: "thin", color: { argb: "FFBFC4CC" } } };
  cabecalho.forEach((h, i) => {
    const c = ws.getCell(L0, i + 1); c.value = h; c.font = { bold: true, size: 9, color: { argb: "FFFFFFFF" } };
    c.fill = { type: "pattern", pattern: "solid", fgColor: { argb: "FF002060" } }; c.alignment = { horizontal: "center", vertical: "middle", wrapText: true }; c.border = borda;
  });
  ws.getRow(L0).height = 22;
  linhas.forEach((lin, k) => {
    lin.forEach((v, i) => {
      const c = ws.getCell(L0 + 1 + k, i + 1); c.value = v ?? ""; c.border = borda; c.font = { size: 9 };
      if (formatos[i]) c.numFmt = formatos[i];
      if (k % 2) c.fill = { type: "pattern", pattern: "solid", fgColor: { argb: "FFF4F6F9" } };
    });
  });
  ws.autoFilter = { from: { row: L0, column: 1 }, to: { row: L0 + Math.max(1, linhas.length), column: cabecalho.length } };
  const buf = await wb.xlsx.writeBuffer();
  return new Blob([buf], { type: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" });
}
// ---------------- Relatório orçado × realizado (página Relatórios): só dados, sem botões ----------------
export function baseNomeRelatorio(pi) {
  const h = new Date();
  const data = `${h.getFullYear()}${String(h.getMonth() + 1).padStart(2, "0")}${String(h.getDate()).padStart(2, "0")}`;
  return `RELATORIO_${data}_${limparNome(pi?.codigo)}_${limparNome(pi?.cliente)}`;
}
// secoes: [{ titulo, tipo: "custo"|"horas", colOrcado, colRealizado, linhas: [{ codigo, nome, orcado, realizado }] }]
// lancamentos: [{ nome, funcao, data, inicio, fim, normais, codNormais, extras, codExtras, pendente }] | null
export async function gerarPdfRelatorio({ pi, secoes, lancamentos, emitidoPor, resumoPi = {} }) {
  const [{ jsPDF }, { autoTable }] = await Promise.all([import("jspdf"), import("jspdf-autotable")]);
  const doc = new jsPDF({ unit: "mm", format: "a4", orientation: "landscape", compress: true });
  const L = 297, H = 210, M = 12;
  // estilo comum: texto quebra dentro da célula, alinhado ao meio na vertical; números à direita sem quebrar
  const base = { fontSize: 8.5, cellPadding: { top: 1.8, bottom: 1.8, left: 2.2, right: 2.2 }, lineColor: [215, 224, 236], lineWidth: 0.2, textColor: [15, 42, 68], valign: "middle", overflow: "linebreak" };
  const NUM = { halign: "right", overflow: "visible" };
  // cabeçalho e total seguem o alinhamento de cada coluna
  const alinharCab = (d) => { const h = d.table.styles?.columnStyles?.[d.column.index]?.halign; if (d.section !== "body" && h) d.cell.styles.halign = h; };
  const NAVY = [11, 46, 68], CYAN = [23, 128, 174], MUTED = [91, 107, 133], VERDE = [27, 110, 45], VERMELHO = [214, 69, 69];
  // sinal "-" comum: o "−" tipográfico não existe na fonte do PDF e desalinhava os negativos
  const num = (n, tipo) => `${n < 0 ? "-" : ""}${tipo === "custo" ? "R$ " : ""}${Math.abs(n).toLocaleString("pt-BR", { minimumFractionDigits: tipo === "custo" ? 2 : 0, maximumFractionDigits: 2 })}${tipo === "custo" ? "" : " h"}`;
  const pct = (p) => (p === null ? "—" : `${p < 0 ? "-" : ""}${Math.abs(p).toLocaleString("pt-BR", { minimumFractionDigits: 1, maximumFractionDigits: 1 })}%`);
  const STATUS_PI = { nao_iniciado: "Não Iniciado", ativo: "Ativo", pausado: "Pausado", concluido: "Concluído", cancelado: "Cancelado" };

  // ---- cabeçalho: logo + título + PI ----
  const xT = await cabecalhoPdf(doc, NAVY, L);
  doc.setTextColor(255, 255, 255);
  doc.setFont("helvetica", "bold"); doc.setFontSize(14);
  doc.text("RELATÓRIO ORÇADO × REALIZADO", xT, 14);
  doc.setFont("helvetica", "normal"); doc.setFontSize(9);
  doc.text(secoes.map((s) => (s.tipo === "custo" ? "Custos" : "Horas")).join(" e "), xT, 21);
  doc.setFont("helvetica", "bold"); doc.setFontSize(12);
  doc.text(pi?.codigo || "", L - M, 14, { align: "right" });
  doc.setFont("helvetica", "normal"); doc.setFontSize(8.5);
  doc.text(`Emitido em ${dataHoraBR(new Date().toISOString())}`, L - M, 21, { align: "right" });

  // ---- dados do PI e do projeto ----
  const info = [
    ["PI", pi?.codigo || "—", "Status", STATUS_PI[pi?.status] || pi?.status || "—"],
    ["Cliente", pi?.cliente || "—", "Prazo", pi?.prazo ? dataBR(pi.prazo) : "—"],
    ["Projeto", pi?.projeto || "—", "Período do cronograma", resumoPi.periodo || "—"],
    ["Responsável no cliente", [pi?.responsavel_cliente_nome, pi?.responsavel_cliente_email, pi?.responsavel_cliente_telefone].filter(Boolean).join(" · ") || "—", "Avanço físico", resumoPi.avanco ?? "—"],
    ["Emitido por", emitidoPor || "—", "Aberto em", pi?.created_at ? dataBR(pi.created_at) : "—"],
  ];
  autoTable(doc, {
    startY: 36, body: info, theme: "grid", margin: { left: M, right: M },
    styles: base,
    columnStyles: { 0: { fontStyle: "bold", fillColor: [244, 247, 251], cellWidth: 42, textColor: MUTED }, 1: { cellWidth: 98.5 }, 2: { fontStyle: "bold", fillColor: [244, 247, 251], cellWidth: 42, textColor: MUTED }, 3: { cellWidth: 90.5 } },
  });

  let y = doc.lastAutoTable.finalY + 8;
  const titulo = (texto) => {
    if (y > H - 40) { doc.addPage(); y = 16; }
    doc.setTextColor(...CYAN); doc.setFont("helvetica", "bold"); doc.setFontSize(11);
    doc.text(texto.toUpperCase(), M, y);
    doc.setDrawColor(...CYAN); doc.setLineWidth(0.4); doc.line(M, y + 1.5, L - M, y + 1.5);
    y += 4;
  };
  const corDif = (v) => (v === null ? undefined : v >= 0 ? VERDE : VERMELHO);

  // ---- tabelas orçado × realizado ----
  secoes.forEach((s) => {
    titulo(s.titulo);
    const linhas = s.linhas.map((l) => { const dif = l.orcado - l.realizado; return { ...l, dif, perc: l.orcado ? (dif / l.orcado) * 100 : null }; });
    const tO = linhas.reduce((a, l) => a + l.orcado, 0), tR = linhas.reduce((a, l) => a + l.realizado, 0), tD = tO - tR, tP = tO ? (tD / tO) * 100 : null;
    autoTable(doc, {
      startY: y, margin: { left: M, right: M, top: 14, bottom: 14 }, theme: "grid", showHead: "everyPage", showFoot: "lastPage",
      head: [["Cód.", "Descrição", s.colOrcado, s.colRealizado, "Orçado - Realizado", "Dif %"]],
      body: linhas.map((l) => [l.codigo || "", l.nome || "", num(l.orcado, s.tipo), num(l.realizado, s.tipo), num(l.dif, s.tipo), pct(l.perc)]),
      foot: [["", "TOTAL", num(tO, s.tipo), num(tR, s.tipo), num(tD, s.tipo), pct(tP)]],
      styles: base,
      headStyles: { fillColor: NAVY, textColor: [255, 255, 255], fontStyle: "bold" },
      footStyles: { fillColor: [235, 241, 248], textColor: [15, 42, 68], fontStyle: "bold" },
      columnStyles: { 0: { cellWidth: 18, halign: "center" }, 1: { cellWidth: "auto" }, 2: { ...NUM, cellWidth: 36 }, 3: { ...NUM, cellWidth: 36 }, 4: { ...NUM, cellWidth: 40 }, 5: { ...NUM, cellWidth: 22 } },
      didParseCell: (d) => {
        alinharCab(d);
        if (d.column.index < 4 || (d.section !== "body" && d.section !== "foot")) return;
        const v = d.section === "foot" ? (d.column.index === 4 ? tD : tP) : (d.column.index === 4 ? linhas[d.row.index].dif : linhas[d.row.index].perc);
        const c = corDif(v); if (c) d.cell.styles.textColor = c;
        d.cell.styles.fontStyle = "bold";
      },
    });
    y = doc.lastAutoTable.finalY + 8;
  });

  // ---- lançamentos de horas ----
  if (lancamentos) {
    titulo(`Lançamentos de horas (${lancamentos.length})`);
    const tN = lancamentos.reduce((a, l) => a + l.normais, 0), tE = lancamentos.reduce((a, l) => a + l.extras, 0);
    autoTable(doc, {
      startY: y, margin: { left: M, right: M, top: 14, bottom: 14 }, theme: "grid", showHead: "everyPage", showFoot: "lastPage",
      head: [["Nome", "Função", "Data", "Início", "Fim", "Normais", "Cód.", "Extras", "Cód."]],
      body: lancamentos.length ? lancamentos.map((l) => [`${l.nome}${l.pendente ? " (pendente)" : ""}`, l.funcao || "—", dataBR(l.data), l.inicio, l.fim, num(l.normais, "horas"), l.codNormais || "—", num(l.extras, "horas"), l.codExtras || "—"])
        : [[{ content: "Nenhum lançamento de horas neste PI.", colSpan: 9 }]],
      foot: [["TOTAL", "", "", "", "", num(tN, "horas"), "", num(tE, "horas"), ""]],
      styles: { ...base, fontSize: 8 },
      headStyles: { fillColor: NAVY, textColor: [255, 255, 255], fontStyle: "bold" },
      footStyles: { fillColor: [235, 241, 248], textColor: [15, 42, 68], fontStyle: "bold" },
      columnStyles: { 0: { cellWidth: "auto" }, 1: { cellWidth: 48 }, 2: { cellWidth: 22, halign: "center" }, 3: { cellWidth: 16, halign: "center" }, 4: { cellWidth: 20, halign: "center" },
        5: { ...NUM, cellWidth: 22 }, 6: { cellWidth: 18, halign: "center" }, 7: { ...NUM, cellWidth: 22 }, 8: { cellWidth: 18, halign: "center" } },
      didParseCell: alinharCab,
    });
    doc.setFont("helvetica", "normal"); doc.setFontSize(7); doc.setTextColor(...MUTED);
    doc.text("Lançamentos reprovados não entram. Pendentes contam como horas normais até a aprovação.", M, doc.lastAutoTable.finalY + 4);
  }

  // ---- rodapé em todas as páginas ----
  const n = doc.getNumberOfPages();
  for (let i = 1; i <= n; i++) {
    doc.setPage(i);
    doc.setFont("helvetica", "normal"); doc.setFontSize(7); doc.setTextColor(...MUTED);
    doc.text(`Contric · ${pi?.codigo || ""} · Diferença positiva = dentro do orçado; negativa = acima do orçado`, M, H - 6);
    doc.text(`Página ${i} de ${n}`, L - M, H - 6, { align: "right" });
  }
  return doc;
}
