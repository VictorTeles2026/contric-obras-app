"use client";

import { useState, useRef, useEffect } from "react";
import { useTabela, registrarLog, chamarApi, gravarTolerante } from "../../lib/dados";
import { useAuth, pode } from "../../lib/AuthContext";
import { supabase } from "../../lib/supabase";
import { BUCKET_DOCUMENTOS, gerarPdfRdo, gerarPdfOcorrencia, linkTemporario, baseNomeRdo, baseNomeOcorrencia } from "../../lib/pdfRdo";
import { formatarData, formatarDataHora } from "../../lib/datas";
import { useToast } from "../../lib/Toast";
import PainelShell from "../../components/PainelShell";
import MobileShell from "../../components/MobileShell";
import { NAV_LIDER } from "../../lib/nav";
import { useMinhasPis } from "../../lib/dados";
import { Select, CabecalhoPagina, EstadoVazio, Esqueleto, Aviso, Spinner, Modal, SeletorPi, BotaoLimpar } from "../../components/ui";
import Icone from "../../components/Icone";
import { ConfirmarExclusao } from "../../components/AcoesMaster";
import { EditorRdo, EditorOcorrencia } from "../../components/Editores";
import { excluirDocumento } from "../../lib/exclusoes";
import { marcarDocumentosLidos } from "../../lib/dados";
import { CLASSIFICACOES_DOC } from "../../lib/constantes";

const TIPOS = [["", "Todos"], ["rdo", "RDOs (PDF)"], ["ocorrencia", "Ocorrências (PDF)"], ["ata", "Atas de reuniões"], ["arquivo", "Outros documentos"], ["foto", "Fotos"], ["video", "Vídeos"]];
const ICONE_TIPO = { rdo: "pdf", ocorrencia: "alerta", ata: "usuarios", arquivo: "pasta", foto: "camera", video: "video" };
const COR_TIPO = { rdo: "bg-red/10 text-red", ocorrencia: "bg-amber/10 text-amber", ata: "bg-navy/10 text-navy", arquivo: "bg-cyan/10 text-cyan", foto: "bg-green/10 text-green", video: "bg-[#8E5CD9]/10 text-[#8E5CD9]" };

// Classificação dos arquivos enviados: o prefixo do nome identifica a classificação
// (ex: ATA_REUNIAO_20260925_PI-2041_AMBEV.pdf). O nome sugerido pode ser editado, mas o prefixo é mantido.
// A lista é editável em Configurações (lib/constantes → CLASSIFICACOES_DOC).
// Cada PI pode ter pastas próprias (tabela pi_pastas), somadas às classificações gerais.
const CLASSIFICACOES = CLASSIFICACOES_DOC;
// Contric Transfer: pasta fixa de troca de arquivos com o cliente. Tudo o que entra nela é apagado
// automaticamente 10 dias corridos depois do envio (rotina diária em /api/alertas), com avisos ao
// cliente no envio e quando faltam 5 dias, 2 dias e no dia da exclusão.
const TRANSFER = ["TRANSFER", "Contric Transfer"];
const DIAS_TRANSFER = 10;
// evidências dos envios do Transfer (e-mails, destinatários, arquivos) — ficam guardadas, não expiram
const EVIDENCIA = ["EVIDENCIA_TRANSFER", "Evidências do Transfer"];
const diaLocal = (d) => { const x = new Date(d); return new Date(x.getFullYear(), x.getMonth(), x.getDate()); };
const expiraEm = (data) => { const d = diaLocal(data || Date.now()); d.setDate(d.getDate() + DIAS_TRANSFER); return d; };
const diasRestantes = (data) => Math.round((expiraEm(data) - diaLocal(Date.now())) / 86400000);
function SeloExpira({ data }) {
  const r = diasRestantes(data);
  const cor = r <= 0 ? "bg-red text-white" : r <= 2 ? "bg-red/10 text-red" : r <= 5 ? "bg-amber/10 text-amber" : "bg-cyan/10 text-cyan";
  return <span className={`selo ${cor}`} title={`Contric Transfer: apagado automaticamente em ${expiraEm(data).toLocaleDateString("pt-BR")}`}>⏳ {r <= 0 ? "apaga hoje" : `apaga em ${r} dia${r > 1 ? "s" : ""} (${expiraEm(data).toLocaleDateString("pt-BR", { day: "2-digit", month: "2-digit" })})`}</span>;
}
// prefixo mais longo primeiro: "PASTA_X-Y" não pode ser confundido com uma pasta "PASTA_X"
const pastaDoArquivo = (nome, lista) => [...lista].sort((a, b) => b[0].length - a[0].length).find(([p]) => nome.startsWith(`${p}_`));
// subpastas: o prefixo da subpasta começa com o da pasta de cima (ex: TRANSFER_PROJETOS, PASTA_A_FOTOS).
// No Transfer, as subpastas continuam com "TRANSFER_": a exclusão automática e os avisos valem para elas.
const dentroDe = (p, pai) => String(p || "").startsWith(`${pai}_`);
const ehTransferP = (p) => p === TRANSFER[0] || dentroDe(p, TRANSFER[0]);
const slugPasta = (nome) => String(nome).normalize("NFD").replace(/[̀-ͯ]/g, "").replace(/[^A-Za-z0-9]+/g, "-").replace(/^-+|-+$/g, "").toUpperCase().slice(0, 40);
const prefixoDaPasta = (nome) => `PASTA_${String(nome).normalize("NFD").replace(/[̀-ͯ]/g, "").replace(/[^A-Za-z0-9]+/g, "-").replace(/^-+|-+$/g, "").toUpperCase().slice(0, 40)}`;
const limparParte = (t) => String(t || "").normalize("NFD").replace(/[̀-ͯ]/g, "").replace(/[^A-Za-z0-9]+/g, "-").replace(/^-+|-+$/g, "").toUpperCase();
function sugerirNome(prefixo, pi) {
  const h = new Date();
  const data = `${h.getFullYear()}${String(h.getMonth() + 1).padStart(2, "0")}${String(h.getDate()).padStart(2, "0")}`;
  return [prefixo, data, limparParte(pi?.codigo), limparParte(pi?.cliente)].filter(Boolean).join("_");
}
const extensao = (nome) => { const p = nome.split("."); return p.length > 1 ? `.${p.pop().toLowerCase().replace(/[^a-z0-9]/g, "")}` : ""; };

function tamanhoLegivel(bytes) {
  if (!bytes && bytes !== 0) return "—";
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(0)} KB`;
  return `${(bytes / 1024 / 1024).toLocaleString("pt-BR", { maximumFractionDigits: 1 })} MB`;
}
function nomeSeguro(nome) {
  const partes = nome.split(".");
  const ext = partes.length > 1 ? `.${partes.pop().toLowerCase().replace(/[^a-z0-9]/g, "")}` : "";
  const base = partes.join(".").normalize("NFD").replace(/[̀-ͯ]/g, "").replace(/[^A-Za-z0-9_-]+/g, "-").replace(/^-+|-+$/g, "") || "arquivo";
  return base.slice(0, 80) + ext;
}

// casca do app mobile do líder (fora do componente da página, para não recriar a tela a cada atualização)
function ShellLider({ children }) { return <MobileShell nav={NAV_LIDER} perfis={["lider"]}>{children}</MobileShell>; }

export default function DocumentosPage() {
  const { usuario } = useAuth();
  const { avisar } = useToast();
  // LÍDER: app mobile, só as obras em que está alocado; vê todos os documentos delas, envia arquivos e cria pastas
  const ehLider = usuario?.perfil === "lider";
  const { meusPis, carregando: carregandoMeus } = useMinhasPis(ehLider ? usuario : null);
  const editavel = ehLider || pode(usuario, "doc.enviar");
  const podeLiberarCliente = !ehLider && pode(usuario, "doc.cliente");
  const { dados: todosPis } = useTabela("pis", { order: { coluna: "codigo" } });
  const pis = ehLider ? todosPis.filter((p) => meusPis.some((m) => m.id === p.id)) : todosPis;
  const Shell = ehLider ? ShellLider : PainelShell;
  const [piId, setPiId] = useState("");
  const [buscando, setBuscando] = useState(false);
  const [resultado, setResultado] = useState(null); // { pi, itens, rdosSemPdf, erro }
  const [filtroTipo, setFiltroTipo] = useState("");
  const [busca, setBusca] = useState("");
  const [gerando, setGerando] = useState(false);
  const [enviando, setEnviando] = useState(false);
  const inputArquivoRef = useRef(null);
  const [clientesPi, setClientesPi] = useState([]);   // clientes com acesso ao PI buscado
  const [docsCliente, setDocsCliente] = useState([]); // [{ id, cliente_id, caminho }]
  const [liberando, setLiberando] = useState(null);   // item (documento) sendo liberado a clientes
  const liberadosDe = (caminho) => docsCliente.filter((d) => d.caminho === caminho);
  const [pastasPi, setPastasPi] = useState([]);        // pastas próprias deste PI
  const [pastasCliente, setPastasCliente] = useState([]); // [{ id, cliente_id, prefixo }] pastas inteiras liberadas
  const [filtroPasta, setFiltroPasta] = useState("");
  const [novaPasta, setNovaPasta] = useState(null);       // nome digitado (modal aberto)
  const [novaPastaPai, setNovaPastaPai] = useState("");   // prefixo da pasta de cima ("" = raiz)
  const [excluindoPasta, setExcluindoPasta] = useState(null); // prefixo da pasta própria a apagar
  const [liberandoPasta, setLiberandoPasta] = useState(null); // [prefixo, nome]
  const classificacoes = [TRANSFER, EVIDENCIA, ...CLASSIFICACOES, ...pastasPi.map((p) => [p.prefixo, p.nome])];
  const [avisarTransfer, setAvisarTransfer] = useState([]); // clientes que recebem os arquivos do Transfer neste envio

  // aberto pela Página do PI (?pi=...): já busca os arquivos daquele PI (assim que a lista de PIs carregar)
  const abriuDoLinkRef = useRef(false);
  useEffect(() => {
    if (abriuDoLinkRef.current || !pis.length) return;
    abriuDoLinkRef.current = true;
    const params = new URLSearchParams(window.location.search);
    if (params.get("pasta")) setFiltroPasta(params.get("pasta")); // ex: menu "Contric Transfer" → ?pasta=TRANSFER
    const doLink = params.get("pi");
    if (doLink && pis.some((p) => p.id === doLink)) { setPiId(doLink); buscar(doLink); }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [pis]);

  const buscar = async (id = piId) => {
    if (!id) return;
    setBuscando(true);
    const pi = pis.find((p) => p.id === id);
    const [lista, { data: ocorrencias }, { data: rdos }, { data: pastas }, { data: pastasLib }] = await Promise.all([
      supabase.storage.from(BUCKET_DOCUMENTOS).list(id, { limit: 1000, sortBy: { column: "created_at", order: "desc" } }),
      supabase.from("ocorrencias").select("*").eq("pi_id", id),
      supabase.from("rdos").select("*").eq("pi_id", id),
      supabase.from("pi_pastas").select("*").eq("pi_id", id).order("nome"),  // sem a tabela: só as classificações gerais
      supabase.from("cliente_pastas").select("id, cliente_id, prefixo").eq("pi_id", id),
    ]);
    setPastasPi(pastas || []);
    setPastasCliente(pastasLib || []);
    const todas = [TRANSFER, EVIDENCIA, ...CLASSIFICACOES, ...(pastas || []).map((p) => [p.prefixo, p.nome])];
    // PDF que existe na pasta mas perdeu o vínculo com o RDO/ocorrência: religa pelo nome do arquivo
    const nomes = (lista.data || []).filter((f) => f.id).map((f) => f.name);
    const usados = new Set([...(rdos || []), ...(ocorrencias || [])].map((x) => x.pdf_path).filter(Boolean));
    const religar = async (tabela, registros, baseDe) => {
      for (const r of registros.filter((x) => !x.pdf_path)) {
        const base = baseDe(r);
        const nome = nomes.find((n) => !usados.has(`${id}/${n}`) && (n === `${base}.pdf` || (n.startsWith(`${base}_`) && /^_\d+\.pdf$/.test(n.slice(base.length)))));
        if (!nome) continue;
        const { error } = await supabase.from(tabela).update({ pdf_path: `${id}/${nome}` }).eq("id", r.id);
        if (!error) { r.pdf_path = `${id}/${nome}`; usados.add(r.pdf_path); }
      }
    };
    await religar("rdos", rdos || [], (r) => baseNomeRdo(r, pi));
    await religar("ocorrencias", (ocorrencias || []).filter((o) => !o.rdo_id), (o) => baseNomeOcorrencia(o, pi));
    const itens = [];
    (lista.data || []).filter((f) => f.id && !f.name.startsWith(".")).forEach((f) => {
      itens.push({
        chave: `s-${f.name}`, tipo: f.name.startsWith("RDO_") ? "rdo" : f.name.startsWith("OCORRENCIA_") ? "ocorrencia" : f.name.startsWith("ATA_") ? "ata" : "arquivo", nome: f.name,
        classificacao: pastaDoArquivo(f.name, todas)?.[1], prefixo: pastaDoArquivo(f.name, todas)?.[0],
        data: f.created_at || f.updated_at, tamanho: f.metadata?.size, caminho: `${id}/${f.name}`,
        // registro de origem do PDF (para o Master poder editá-lo; o PDF é refeito ao salvar)
        rdo: (rdos || []).find((r) => r.pdf_path === `${id}/${f.name}`),
        ocorrencia: (ocorrencias || []).find((o) => o.pdf_path === `${id}/${f.name}`),
      });
    });
    (ocorrencias || []).forEach((o) => (o.midias || []).forEach((m, i) => {
      itens.push({
        chave: `o-${o.id}-${i}`, tipo: m.tipo === "foto" ? "foto" : "video", nome: m.nome || `${m.tipo} da ocorrência`,
        detalhe: `Ocorrência: ${o.categoria}${o.descricao ? ` — ${o.descricao}` : ""}`, data: o.created_at, url: m.url,
      });
    }));
    itens.sort((a, b) => String(b.data || "").localeCompare(String(a.data || "")));
    // clientes vinculados a este PI (Clientes → Acessos) e documentos já liberados a cada um
    const [{ data: acessosPi }, { data: docsCliente }] = await Promise.all([
      supabase.from("cliente_acessos").select("cliente_id, clientes(id, nome, empresa, ativo)").eq("pi_id", id),
      supabase.from("cliente_documentos").select("id, cliente_id, caminho").eq("pi_id", id),
    ]);
    setClientesPi((acessosPi || []).map((a) => a.clientes).filter(Boolean).sort((a, b) => a.nome.localeCompare(b.nome, "pt-BR")));
    setDocsCliente(docsCliente || []);
    setResultado({ pi, itens, rdosSemPdf: (rdos || []).filter((r) => !r.pdf_path && !r.pdf_dispensado),
      ocorrenciasSemPdf: (ocorrencias || []).filter((o) => !o.rdo_id && !o.pdf_path && !o.pdf_dispensado), erro: lista.error?.message });
    setBuscando(false);
  };

  // abre a aba antes do "await" — senão o navegador bloqueia como pop-up
  const abrir = async (item, baixar = false) => {
    if (item.url) { window.open(item.url, "_blank", "noopener"); return; }
    const aba = baixar ? null : window.open("", "_blank");
    try {
      const url = await linkTemporario(item.caminho, 3600, baixar);
      marcarDocumentosLidos(usuario, [item.caminho]); // some do quadro "Documentos não abertos" do Dashboard
      if (baixar) { window.location.href = url; return; }
      if (aba) aba.location.href = url; else window.location.href = url;
    } catch (e) {
      aba?.close();
      avisar(`Não foi possível abrir: ${e.message}`, "erro");
    }
  };

  // exclusão e edição de documentos: somente Master (registrado na Auditoria)
  const podeExcluirDoc = pode(usuario, "doc.excluir");
  const podeEditarRegistro = (i) => (i.rdo && pode(usuario, "rdo.editar")) || (i.ocorrencia && pode(usuario, "ocorrencia.editar"));
  const [excluindo, setExcluindo] = useState(null);
  const [editandoRegistro, setEditandoRegistro] = useState(null); // { tipo, item, ocorrencias? }
  const editarRegistro = async (item) => {
    if (item.rdo) {
      const { data } = await supabase.from("ocorrencias").select("*").eq("rdo_id", item.rdo.id);
      setEditandoRegistro({ tipo: "rdo", item: item.rdo, ocorrencias: data || [] });
    } else if (item.ocorrencia) setEditandoRegistro({ tipo: "ocorrencia", item: item.ocorrencia });
  };

  // 1º passo: escolher arquivos → abre a classificação com nome sugerido
  const [pendentes, setPendentes] = useState(null); // [{ arquivo, prefixo, base, editado }]
  const prepararEnvio = (arquivos) => {
    const validos = arquivos.filter((a) => {
      if (a.size > 50 * 1024 * 1024) { avisar(`"${a.name}" passa de 50 MB e não foi enviado.`, "erro"); return false; }
      return true;
    });
    if (!validos.length) return;
    const prefixo = filtroPasta || "DOC"; // com uma pasta aberta, os arquivos já vão para ela
    setAvisarTransfer(clientesPi.filter((c) => c.ativo !== false).map((c) => c.id)); // padrão: todos os clientes do PI
    setPendentes(validos.map((arquivo) => ({ arquivo, prefixo, base: sugerirNome(prefixo, resultado.pi), editado: false })));
  };
  const alterarPendente = (i, patch) => setPendentes((p) => p.map((x, k) => (k === i ? { ...x, ...patch } : x)));

  // 2º passo: envia com o nome escolhido
  const enviarArquivos = async (lista) => {
    if (!lista.length || !resultado?.pi) return;
    setEnviando(true);
    const existentes = new Set(resultado.itens.filter((i) => i.caminho).map((i) => i.nome));
    let ok = 0, atas = 0;
    const transferEnviados = [], transferTamanhos = {};
    for (const { arquivo: arq, prefixo, base } of lista) {
      // mantém o prefixo da classificação mesmo que o nome tenha sido editado
      let semExt = nomeSeguro(`${base || sugerirNome(prefixo, resultado.pi)}.x`).replace(/\.x$/, "");
      if (!semExt.toUpperCase().startsWith(`${prefixo}_`)) semExt = `${prefixo}_${semExt}`;
      let nome = `${semExt}${extensao(arq.name)}`;
      if (/^(RDO|OCORRENCIA)_/.test(nome)) nome = `DOC_${nome}`; // prefixos reservados para os PDFs gerados
      for (let n = 2; existentes.has(nome); n++) nome = `${semExt}_${n}${extensao(arq.name)}`;
      const { error } = await supabase.storage.from(BUCKET_DOCUMENTOS).upload(`${resultado.pi.id}/${nome}`, arq, { contentType: arq.type || undefined });
      if (error) { avisar(`Falha ao enviar "${arq.name}": ${error.message}`, "erro", 6000); continue; }
      existentes.add(nome); ok++;
      if (prefixo === "ATA_REUNIAO") atas++;
      if (ehTransferP(prefixo)) { transferEnviados.push(nome); transferTamanhos[nome] = arq.size; }
      await registrarLog(usuario, "Enviou documento", `${resultado.pi.codigo} — ${nome} (${classificacoes.find(([p]) => p === prefixo)?.[1]})`);
    }
    setEnviando(false);
    setPendentes(null);
    if (atas) chamarApi("/api/alertas", { acao: "cliente", piId: resultado.pi.id, tipo: "ata", detalhe: `${atas} nova(s) ata(s) de reunião.` });
    // Contric Transfer: libera os arquivos aos clientes escolhidos, avisa (com a data de exclusão),
    // manda cópia do aviso a quem enviou e salva a evidência do envio nos documentos do PI
    if (transferEnviados.length) {
      let liberou = true;
      if (avisarTransfer.length) {
        const linhas = avisarTransfer.flatMap((cid) => transferEnviados.map((n) => ({ cliente_id: cid, pi_id: resultado.pi.id, caminho: `${resultado.pi.id}/${n}`, liberado_por_nome: usuario?.nome })));
        const { error } = await supabase.from("cliente_documentos").insert(linhas);
        if (error) { liberou = false; avisar(`Arquivos salvos, mas não foi possível liberar aos clientes: ${error.message}`, "erro", 7000); }
      }
      const ate = expiraEm(Date.now()).toLocaleDateString("pt-BR");
      await registrarLog(usuario, "Contric Transfer: enviou arquivo(s)", `${resultado.pi.codigo} — ${transferEnviados.join(", ")} · ${liberou ? avisarTransfer.length : 0} cliente(s) · expira em ${ate}`);
      try {
        const { ok: okApi, json: r } = await chamarApi("/api/alertas", { acao: "transfer_aviso", piId: resultado.pi.id, clienteIds: liberou ? avisarTransfer : [],
          arquivos: transferEnviados.map((n) => ({ nome: n, tamanho: transferTamanhos[n] })) });
        if (!okApi) throw new Error(r.error || "erro no servidor");
        const falhas = (r.envios || []).filter((d) => d.status !== "enviado");
        if (!r.evidencia) avisar(`Evidência do envio não foi salva: ${r.erroEvidencia || "erro"}`, "erro", 8000);
        else avisar(`Aviso enviado${falhas.length ? ` (sem envio para: ${falhas.map((d) => `${d.nome} — ${d.status}`).join("; ")})` : " ao(s) cliente(s) e cópia para você"}. Evidência salva nos documentos do PI.`, falhas.length ? "erro" : "sucesso", 8000);
      } catch (e) { avisar(`Arquivos salvos, mas o aviso/evidência falhou: ${e.message}`, "erro", 8000); }
    }
    if (ok) { avisar(`${ok} arquivo(s) enviado(s).`); buscar(resultado.pi.id); }
  };

  const gerarFaltantes = async () => {
    setGerando(true);
    let ok = 0, falhas = 0, motivo = "";
    for (const r of resultado.rdosSemPdf) {
      try { await gerarPdfRdo(r.id); ok++; } catch (e) { falhas++; motivo = e.message; }
    }
    for (const o of resultado.ocorrenciasSemPdf) {
      try { await gerarPdfOcorrencia(o.id); ok++; } catch (e) { falhas++; motivo = e.message; }
    }
    setGerando(false);
    avisar(`${ok} PDF(s) gerado(s)${falhas ? ` · ${falhas} com erro: ${motivo}` : ""}.`, falhas ? "erro" : "sucesso", falhas ? 9000 : 4000);
    buscar(resultado.pi.id);
  };
  // "não precisa de PDF": tira o item do aviso (o registro continua existindo)
  const dispensarPdf = async (tabela, id) => {
    const { error, colunasIgnoradas } = await gravarTolerante({ pdf_dispensado: true }, (d) => supabase.from(tabela).update(d).eq("id", id));
    if (error) { avisar(`Não foi possível dispensar: ${error.message}`, "erro", 7000); return; }
    if (colunasIgnoradas?.length) { avisar("Rode o script documentos-pdf-dispensado.sql no Supabase.", "erro", 7000); return; }
    await registrarLog(usuario, "Dispensou PDF", `${resultado.pi.codigo} — ${tabela === "rdos" ? "RDO" : "ocorrência"} ${id}`);
    buscar(resultado.pi.id);
  };

  const termo = busca.trim().toLowerCase();
  const itensFiltrados = (resultado?.itens || []).filter((i) =>
    (!filtroTipo || i.tipo === filtroTipo) && (!filtroPasta || i.prefixo === filtroPasta || dentroDe(i.prefixo, filtroPasta)) && (!termo || `${i.nome} ${i.detalhe || ""}`.toLowerCase().includes(termo)));
  const qtdNaPasta = (prefixo) => (resultado?.itens || []).filter((i) => i.prefixo === prefixo || dentroDe(i.prefixo, prefixo)).length;
  // árvore de pastas: a pasta de cima é a de prefixo mais longo que contém este
  const paiDe = (p) => classificacoes.filter(([q]) => q !== p && dentroDe(p, q)).sort((a, b) => b[0].length - a[0].length)[0]?.[0] || null;
  const filhosDe = (p) => classificacoes.filter(([q]) => paiDe(q) === p);
  const caminhoDe = (p) => { const c = []; for (let x = p; x; x = paiDe(x)) c.unshift(x); return c; };
  const rotuloDe = (p) => classificacoes.find(([q]) => q === p)?.[1] || p;
  const rotuloCompleto = (p) => caminhoDe(p).map(rotuloDe).join(" › ");
  const clientesDaPasta = (prefixo) => pastasCliente.filter((d) => d.prefixo === prefixo);

  const criarPasta = async () => {
    const nome = (novaPasta || "").trim();
    if (!nome || !resultado?.pi) return;
    const prefixo = novaPastaPai ? `${novaPastaPai}_${slugPasta(nome)}` : prefixoDaPasta(nome);
    if (classificacoes.some(([p, l]) => p === prefixo || (l.toLowerCase() === nome.toLowerCase() && (paiDe(p) || "") === novaPastaPai))) { avisar("Já existe uma pasta com esse nome neste local.", "erro"); return; }
    const { data, error } = await supabase.from("pi_pastas").insert({ pi_id: resultado.pi.id, prefixo, nome, criado_por_nome: usuario?.nome }).select().single();
    if (error) { avisar(/pi_pastas/.test(error.message) ? "Rode o script documentos-pastas.sql no Supabase." : `Não foi possível criar: ${error.message}`, "erro", 7000); return; }
    setPastasPi((p) => [...p, data].sort((a, b) => a.nome.localeCompare(b.nome, "pt-BR")));
    await registrarLog(usuario, "Criou pasta de documentos", `${resultado.pi.codigo} — ${nome}`);
    avisar(`Pasta "${nome}" criada. Escolha-a como classificação ao enviar arquivos.`);
    setNovaPasta(null);
  };
  // apaga a pasta própria + subpastas; os arquivos de dentro também (só quem pode excluir documentos)
  const apagarPasta = async (prefixo, motivo) => {
    const pastas = pastasPi.filter((x) => x.prefixo === prefixo || dentroDe(x.prefixo, prefixo));
    const arquivos = (resultado?.itens || []).filter((i) => i.caminho && (i.prefixo === prefixo || dentroDe(i.prefixo, prefixo)));
    if (arquivos.length && !podeExcluirDoc) return { erro: `A pasta tem ${arquivos.length} arquivo(s) e seu perfil não pode excluir documentos. Mova ou peça a quem tem permissão.` };
    for (const a of arquivos) {
      const r = await excluirDocumento({ caminho: a.caminho, pi: resultado.pi, usuario, motivo: `${motivo} (pasta "${rotuloCompleto(prefixo)}" apagada)` });
      if (!r.ok) return { erro: `Não foi possível apagar "${a.nome}": ${r.erro || "erro"}` };
      await supabase.from("cliente_documentos").delete().eq("caminho", a.caminho);
    }
    const prefixos = pastas.map((x) => x.prefixo);
    await supabase.from("cliente_pastas").delete().eq("pi_id", resultado.pi.id).in("prefixo", prefixos);
    const { error } = await supabase.from("pi_pastas").delete().eq("pi_id", resultado.pi.id).in("prefixo", prefixos);
    if (error) return { erro: `Não foi possível apagar a pasta: ${error.message}` };
    await registrarLog(usuario, "Apagou pasta de documentos", `${resultado.pi.codigo} — ${rotuloCompleto(prefixo)} · ${pastas.length - 1} subpasta(s) · ${arquivos.length} arquivo(s) · motivo: ${motivo}`);
    avisar(`Pasta apagada${arquivos.length ? ` com ${arquivos.length} arquivo(s)` : ""}.`, "info");
    if (filtroPasta === prefixo || dentroDe(filtroPasta, prefixo)) setFiltroPasta(paiDe(prefixo) || "");
    buscar(resultado.pi.id);
    return { ok: true };
  };
  const contagem = (t) => (resultado?.itens || []).filter((i) => !t || i.tipo === t).length;

  // Contric Transfer geral: todos os arquivos do Transfer de TODOS os PIs, para qualquer pessoa da Contric
  const veDocumentos = ehLider || pode(usuario, "doc.ver");
  const transferGeral = filtroPasta === TRANSFER[0] && !resultado && !buscando;
  if (!veDocumentos) {
    return <PainelShell><div className="p-4 md:p-8">
      <CabecalhoPagina titulo="Contric Transfer" subtitulo={`Arquivos trocados com os clientes — apagados ${DIAS_TRANSFER} dias após o envio.`} />
      <TransferGeral onAbrir={abrir} />
    </div></PainelShell>;
  }

  if (ehLider && !resultado) {
    return (
      <Shell>
        <div className="p-4 flex flex-col gap-3">
          <div className="font-head font-bold text-xl">Documentos</div>
          <div className="text-sm text-muted">Toque na obra para ver os documentos, enviar arquivos e criar pastas.</div>
          {(carregandoMeus || buscando) && <Esqueleto linhas={4} altura={64} />}
          {!carregandoMeus && !buscando && pis.length === 0 && <div className="cartao"><EstadoVazio icone="obra" titulo="Nenhuma obra" texto="Você ainda não está alocado em nenhuma obra." /></div>}
          {!buscando && [...pis].sort((a, b) => String(a.codigo || "").localeCompare(String(b.codigo || ""), "pt-BR", { numeric: true })).map((p) => (
            <button key={p.id} onClick={() => { setPiId(p.id); buscar(p.id); }} className="cartao p-4 text-left flex items-center gap-3 active:scale-[0.99] transition-transform">
              <span className="w-10 h-10 rounded-xl bg-cyan/10 text-cyan flex items-center justify-center shrink-0"><Icone nome="pasta" className="w-5 h-5" /></span>
              <span className="min-w-0 flex-1">
                <span className="block font-mono text-xs font-bold text-cyan">{p.codigo}</span>
                <span className="block font-semibold truncate">{p.cliente}</span>
                {p.projeto && <span className="block text-xs text-muted truncate">{p.projeto}</span>}
              </span>
              <Icone nome="seta" className="w-4 h-4 text-muteddim" />
            </button>
          ))}
        </div>
      </Shell>
    );
  }

  return (
    <Shell>
      <div className="p-4 md:p-8">
        {ehLider && <button onClick={() => { setResultado(null); setFiltroPasta(""); setBusca(""); setFiltroTipo(""); }} className="btn btn-fantasma btn-sm mb-2 !px-2">← Minhas obras</button>}
        {!ehLider && <CabecalhoPagina titulo={transferGeral ? "Contric Transfer" : "Documentos"} subtitulo={transferGeral ? `Todos os arquivos trocados com os clientes, de todos os PIs — apagados ${DIAS_TRANSFER} dias após o envio. Para enviar, escolha o PI abaixo.` : "Todos os arquivos de cada PI: PDFs dos RDOs, documentos enviados, fotos e vídeos das ocorrências."} />}

        {!ehLider && <form onSubmit={(e) => { e.preventDefault(); buscar(); }} className="cartao p-4 mb-5 flex flex-col sm:flex-row sm:items-end gap-3">
          <label className="block flex-1 min-w-0">
            <span className="rotulo">PI</span>
            <SeletorPi pis={pis} value={piId} onChange={(v) => setPiId(v)} className="input" />
          </label>
          <button type="submit" disabled={!piId || buscando} className="btn btn-primario sm:min-w-[130px]">
            {buscando ? <><Spinner /> Buscando...</> : <><Icone nome="buscar" className="w-4 h-4" /> Buscar</>}
          </button>
        </form>}

        {transferGeral && <TransferGeral onAbrir={abrir} podeIr={(id) => pis.some((p) => p.id === id)} onIrParaPi={(id) => { setPiId(id); buscar(id); }} />}
        {!resultado && !buscando && !transferGeral && <EstadoVazio icone="pasta" titulo="Escolha um PI" texto="Selecione o PI e clique em Buscar para listar os arquivos." />}
        {buscando && <Esqueleto linhas={5} altura={52} />}

        {resultado && !buscando && (
          <>
            <div className="flex flex-wrap items-end justify-between gap-3 mb-3">
              <div>
                <div className="text-xs font-mono text-cyan font-bold">{resultado.pi?.codigo}</div>
                <div className="titulo-destaque">{resultado.pi?.cliente}{resultado.pi?.projeto ? ` — ${resultado.pi.projeto}` : ""}</div>
              </div>
              {editavel && (
                <>
                  <button onClick={() => inputArquivoRef.current?.click()} disabled={enviando} className="btn btn-contorno">
                    {enviando ? <><Spinner /> Enviando...</> : <><Icone nome="upload" className="w-4 h-4" /> Enviar arquivo</>}
                  </button>
                  <input ref={inputArquivoRef} type="file" multiple className="hidden"
                    onChange={(e) => { prepararEnvio(Array.from(e.target.files || [])); e.target.value = ""; }} />
                </>
              )}
            </div>

            {resultado.erro && (
              <Aviso tipo="erro" className="mb-3">
                Não foi possível ler os arquivos salvos ({resultado.erro}). Confira se o script <strong>documentos-notificacoes.sql</strong> foi rodado no Supabase.
              </Aviso>
            )}
            {(resultado.rdosSemPdf.length + resultado.ocorrenciasSemPdf.length) > 0 && (
              <Aviso tipo="alerta" className="mb-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span>{[resultado.rdosSemPdf.length && `${resultado.rdosSemPdf.length} RDO(s)`, resultado.ocorrenciasSemPdf.length && `${resultado.ocorrenciasSemPdf.length} ocorrência(s)`].filter(Boolean).join(" e ")} deste PI ainda sem PDF.</span>
                  {editavel && (
                    <button onClick={gerarFaltantes} disabled={gerando} className="btn btn-alerta btn-sm">
                      {gerando ? <><Spinner /> Gerando...</> : "Gerar PDFs"}
                    </button>
                  )}
                </div>
                {/* quais são: dá para gerar todos ou dispensar os que não precisam de PDF */}
                <div className="mt-2 flex flex-col gap-1 text-xs">
                  {resultado.rdosSemPdf.map((r) => (
                    <div key={r.id} className="flex items-center gap-2">
                      <span className="flex-1 min-w-0 truncate">RDO{r.modelo === "tecnico" ? " Técnico" : ""} de {formatarData(r.data)} · {r.status}</span>
                      {editavel && <button onClick={() => dispensarPdf("rdos", r.id)} className="underline shrink-0">Não precisa de PDF</button>}
                    </div>
                  ))}
                  {resultado.ocorrenciasSemPdf.map((o) => (
                    <div key={o.id} className="flex items-center gap-2">
                      <span className="flex-1 min-w-0 truncate">Ocorrência {o.categoria} · {o.created_at ? formatarData(o.created_at.slice(0, 10)) : ""} · {o.status}</span>
                      {editavel && <button onClick={() => dispensarPdf("ocorrencias", o.id)} className="underline shrink-0">Não precisa de PDF</button>}
                    </div>
                  ))}
                </div>
              </Aviso>
            )}

            <div className="flex flex-col md:flex-row md:items-center gap-2 mb-3">
              <div className="flex flex-wrap gap-1.5">
                {TIPOS.map(([v, l]) => (
                  <button key={v} onClick={() => setFiltroTipo(v)} className={`chip ${filtroTipo === v ? "chip-ativo" : ""}`}>{l} ({contagem(v)})</button>
                ))}
              </div>
              <div className="relative md:ml-auto md:w-72">
                <Icone nome="buscar" className="w-4 h-4 absolute left-3 top-1/2 -translate-y-1/2 text-muteddim" />
                <input value={busca} onChange={(e) => setBusca(e.target.value)} placeholder="Filtrar por nome..." className="input pl-9" />
              </div>
              <BotaoLimpar qtd={[filtroTipo, filtroPasta, busca].filter(Boolean).length} onClick={() => { setFiltroTipo(""); setFiltroPasta(""); setBusca(""); }} />
            </div>

            {/* pastas (classificações) do PI: filtrar, criar nova e liberar a pasta inteira a clientes */}
            <div className="cartao p-3 mb-3 flex flex-col gap-2">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="titulo-secao">Pastas</span>
                {editavel && <button onClick={() => { setNovaPasta(""); setNovaPastaPai(filtroPasta || ""); }} className="btn btn-contorno btn-sm"><Icone nome="mais2" className="w-4 h-4" /> {filtroPasta ? `Nova pasta em "${rotuloDe(filtroPasta)}"` : "Nova pasta"}</button>}
              </div>
              {/* caminho da pasta aberta: Todas › Contric Transfer › Projetos */}
              {filtroPasta && (
                <div className="flex flex-wrap items-center gap-1 text-xs">
                  <button onClick={() => setFiltroPasta("")} className="text-cyan hover:underline">Todas</button>
                  {caminhoDe(filtroPasta).map((p) => (
                    <span key={p} className="flex items-center gap-1"><span className="text-muteddim">›</span>
                      <button onClick={() => setFiltroPasta(p)} className={p === filtroPasta ? "font-semibold" : "text-cyan hover:underline"}>{rotuloDe(p)}</button></span>
                  ))}
                </div>
              )}
              <div className="flex flex-wrap gap-1.5">
                {!filtroPasta && <button onClick={() => setFiltroPasta("")} className="chip chip-ativo">Todas</button>}
                {filtroPasta && filhosDe(filtroPasta).length === 0 && <span className="text-xs text-muteddim">Sem subpastas. {editavel ? "Use \"Nova pasta\" para criar uma aqui dentro." : ""}</span>}
                {(filtroPasta ? filhosDe(filtroPasta) : classificacoes.filter(([p]) => !paiDe(p))).map(([p, l]) => {
                  const lib = clientesDaPasta(p).length, propria = pastasPi.some((x) => x.prefixo === p);
                  const ehTransfer = ehTransferP(p);
                  return (
                    <span key={p} className={`inline-flex items-center rounded-full border ${filtroPasta === p ? "border-cyan bg-cyan/10" : ehTransfer ? "border-amber/50 bg-amber/5" : "border-line"}`}>
                      <button onClick={() => setFiltroPasta(filtroPasta === p ? "" : p)} className={`pl-3 pr-2 py-1 text-xs font-semibold ${filtroPasta === p ? "text-cyan" : "text-textmain"}`}
                        title={ehTransfer ? `Arquivos temporários: apagados ${DIAS_TRANSFER} dias após o envio` : propria ? `Pasta própria do ${resultado.pi?.codigo}` : "Classificação geral (Configurações)"}>
                        {ehTransfer && !paiDe(p) ? <span className="mr-1">⏳</span> : <Icone nome="pasta" className="w-3.5 h-3.5 inline -mt-0.5 mr-1" />}{l} <span className="text-muted font-normal">({qtdNaPasta(p)})</span>
                        {filhosDe(p).length > 0 && <span className="text-muteddim font-normal ml-1">· {filhosDe(p).length} sub ›</span>}
                      </button>
                      {editavel && propria && (
                        <button onClick={() => setExcluindoPasta(p)} title="Apagar esta pasta (e as subpastas)" aria-label={`Apagar a pasta ${l}`}
                          className="px-1.5 py-1 border-l border-line text-muteddim hover:text-red"><Icone nome="lixo" className="w-3.5 h-3.5 inline -mt-0.5" /></button>
                      )}
                      {podeLiberarCliente && (
                        <button onClick={() => setLiberandoPasta([p, l])} title="Liberar a pasta inteira para clientes deste PI"
                          className={`pr-2.5 pl-1.5 py-1 border-l border-line text-xs ${lib ? "text-cyan font-semibold" : "text-muted hover:text-cyan"}`}>
                          <Icone nome="usuarios" className="w-3.5 h-3.5 inline -mt-0.5" />{lib ? ` ${lib}` : ""}
                        </button>
                      )}
                    </span>
                  );
                })}
              </div>
            </div>

            {ehTransferP(filtroPasta) && (
              <Aviso tipo="alerta" className="mb-3">
                <strong>Contric Transfer</strong> — área temporária de troca de arquivos com o cliente. Cada arquivo é <strong>apagado automaticamente {DIAS_TRANSFER} dias corridos após o envio</strong>.
                Os clientes escolhidos no envio recebem aviso ao salvar e quando faltam 5 dias, 2 dias e no dia da exclusão. Guarde uma cópia do que precisar manter.
              </Aviso>
            )}
            {itensFiltrados.length === 0 ? (
              <EstadoVazio icone="pasta" titulo="Nenhum arquivo" texto={resultado.itens.length ? "Nada encontrado com esses filtros." : "Este PI ainda não tem arquivos."} />
            ) : (
              <div className="cartao divide-y divide-line/70 overflow-hidden">
                {itensFiltrados.map((i) => (
                  <div key={i.chave} className="flex flex-wrap sm:flex-nowrap items-center gap-3 px-4 py-3 hover:bg-panel/50">
                    {i.tipo === "foto" ? (
                      <img src={i.url} alt="" className="w-10 h-10 rounded-lg object-cover border border-line shrink-0" loading="lazy" />
                    ) : (
                      <div className={`w-10 h-10 rounded-lg flex items-center justify-center shrink-0 ${COR_TIPO[i.tipo]}`}><Icone nome={ICONE_TIPO[i.tipo]} className="w-5 h-5" /></div>
                    )}
                    <div className="min-w-0 flex-1">
                      <button onClick={() => abrir(i)} className="font-semibold text-sm text-left hover:text-cyan hover:underline break-all">{i.nome}</button>
                      <div className="text-xs text-muted truncate">
                        {TIPOS.find(([v]) => v === i.tipo)?.[1]} · {i.data ? formatarDataHora(i.data) : "—"}{i.tamanho ? ` · ${tamanhoLegivel(i.tamanho)}` : ""}
                        {i.prefixo && i.tipo === "arquivo" ? ` · ${rotuloCompleto(i.prefixo)}` : ""}
                        {i.detalhe ? ` · ${i.detalhe}` : ""}
                      </div>
                      {ehTransferP(i.prefixo) && <div className="mt-1"><SeloExpira data={i.data} /></div>}
                    </div>
                    <div className="flex items-center gap-1 ml-auto">
                      <button onClick={() => abrir(i)} className="btn btn-fantasma btn-sm">Abrir</button>
                      {i.caminho && (
                        <button onClick={() => abrir(i, true)} className="p-2 rounded-lg text-muted hover:bg-panel" aria-label={`Baixar ${i.nome}`} title="Baixar">
                          <Icone nome="download" className="w-4 h-4" />
                        </button>
                      )}
                      {podeLiberarCliente && i.caminho && (
                        <button onClick={() => setLiberando(i)} title="Disponibilizar este documento para clientes deste PI"
                          className={`btn btn-sm ${liberadosDe(i.caminho).length ? "btn-contorno !border-cyan/40 !text-cyan" : "btn-fantasma"}`}>
                          <Icone nome="usuarios" className="w-4 h-4" /> Clientes{liberadosDe(i.caminho).length ? ` (${liberadosDe(i.caminho).length})` : ""}
                        </button>
                      )}
                      {podeEditarRegistro(i) && (
                        <button onClick={() => editarRegistro(i)} className="p-2 rounded-lg text-muted hover:bg-panel" aria-label={`Editar o registro de ${i.nome}`}
                          title={i.rdo ? "Editar o RDO (o PDF é refeito)" : "Editar a ocorrência (o PDF é refeito)"}>
                          <Icone nome="editar" className="w-4 h-4" />
                        </button>
                      )}
                      {podeExcluirDoc && i.caminho && (
                        <button onClick={() => setExcluindo(i)} className="p-2 rounded-lg text-muteddim hover:text-red hover:bg-red/5" aria-label={`Excluir ${i.nome}`} title="Excluir">
                          <Icone nome="lixo" className="w-4 h-4" />
                        </button>
                      )}
                    </div>
                  </div>
                ))}
              </div>
            )}
            <div className="text-xs text-muteddim mt-2">
              Os PDFs de RDO e de ocorrência são gerados automaticamente ao enviar, editar, aprovar ou reprovar.
            </div>
          </>
        )}
      </div>
      {pendentes && (
        <Modal titulo={`Enviar ${pendentes.length} arquivo(s) — ${resultado?.pi?.codigo}`} onFechar={() => !enviando && setPendentes(null)} largura="max-w-2xl"
          rodape={<>
            <button onClick={() => setPendentes(null)} disabled={enviando} className="btn btn-fantasma">Cancelar</button>
            <button onClick={() => enviarArquivos(pendentes)} disabled={enviando || pendentes.some((p) => !p.base.trim())} className="btn btn-primario">
              {enviando ? <><Spinner /> Enviando...</> : <><Icone nome="upload" className="w-4 h-4" /> Enviar</>}
            </button>
          </>}>
          <div className="flex flex-col gap-3">
            {pendentes.map((p, i) => (
              <div key={i} className="rounded-xl border border-line p-3 flex flex-col gap-2.5">
                <div className="text-sm text-muted truncate">Arquivo: <strong className="text-textmain">{p.arquivo.name}</strong> · {tamanhoLegivel(p.arquivo.size)}</div>
                <div className="grid grid-cols-1 sm:grid-cols-[200px_1fr] gap-2">
                  <label className="block">
                    <span className="rotulo">Classificação</span>
                    <Select value={p.prefixo} className="input"
                      onChange={(e) => alterarPendente(i, { prefixo: e.target.value, ...(p.editado ? {} : { base: sugerirNome(e.target.value, resultado.pi) }) })}>
                      <option data-fixo value={TRANSFER[0]}>⏳ {TRANSFER[1]} (apaga em {DIAS_TRANSFER} dias)</option>
                      {CLASSIFICACOES.map(([v, l]) => <option key={v} value={v}>{l}</option>)}
                      {pastasPi.length > 0 && <optgroup label={`Pastas do ${resultado?.pi?.codigo}`}>
                        {pastasPi.map((p) => <option key={p.prefixo} value={p.prefixo}>{ehTransferP(p.prefixo) ? "⏳ " : ""}{rotuloCompleto(p.prefixo)}</option>)}
                      </optgroup>}
                    </Select>
                  </label>
                  <label className="block min-w-0">
                    <span className="rotulo">Nome do arquivo (sugestão — pode editar)</span>
                    <div className="flex items-center gap-1">
                      <input value={p.base} onChange={(e) => alterarPendente(i, { base: e.target.value, editado: true })} className="input font-mono !text-xs" />
                      <span className="text-sm text-muted font-mono shrink-0">{extensao(p.arquivo.name)}</span>
                    </div>
                  </label>
                </div>
                {p.editado && <button onClick={() => alterarPendente(i, { base: sugerirNome(p.prefixo, resultado.pi), editado: false })} className="self-start text-xs text-cyan hover:underline">Voltar à sugestão</button>}
              </div>
            ))}
            {pendentes.some((p) => ehTransferP(p.prefixo)) && (
              <div className="rounded-xl border border-amber/40 bg-amber/5 p-3 flex flex-col gap-2">
                <div className="text-sm font-semibold">⏳ Contric Transfer — disponível até {expiraEm(Date.now()).toLocaleDateString("pt-BR")} e depois apagado automaticamente</div>
                <div className="text-xs text-muted">Clientes que recebem o(s) arquivo(s) e os avisos (agora, com 5 dias, 2 dias e no dia da exclusão):</div>
                {clientesPi.length === 0 ? (
                  <Aviso tipo="info">Nenhum cliente associado ao {resultado?.pi?.codigo}. Os arquivos ficam só para a equipe (associe clientes em Clientes → Acessos).</Aviso>
                ) : clientesPi.map((c) => (
                  <label key={c.id} className={`flex items-center gap-2.5 text-sm cursor-pointer ${c.ativo === false ? "opacity-60" : ""}`}>
                    <input type="checkbox" className="accent-cyan w-4 h-4" checked={avisarTransfer.includes(c.id)}
                      onChange={() => setAvisarTransfer((p) => (p.includes(c.id) ? p.filter((x) => x !== c.id) : [...p, c.id]))} />
                    <span>{c.nome}{c.empresa ? <span className="text-muted"> · {c.empresa}</span> : ""}</span>
                  </label>
                ))}
              </div>
            )}
            <div className="text-xs text-muteddim">A data do nome é a de hoje (dia do envio). Atas de reunião ficam visíveis aos clientes com acesso a este PI, que recebem um aviso por e-mail.</div>
          </div>
        </Modal>
      )}
      {excluindo && (
        <ConfirmarExclusao titulo="Excluir documento"
          descricao={`O arquivo "${excluindo.nome}" será apagado.${excluindo.rdo || excluindo.ocorrencia ? " O registro (RDO/ocorrência) continua existindo e não será mais cobrado aqui; se quiser o PDF de novo, abra o registro e salve." : ""}`}
          onFechar={() => setExcluindo(null)}
          onConfirmar={async (motivo) => {
            const r = await excluirDocumento({ caminho: excluindo.caminho, pi: resultado.pi, usuario, motivo });
            if (r.ok) {
              await supabase.from("cliente_documentos").delete().eq("caminho", excluindo.caminho);
              avisar("Documento excluído — registrado na Auditoria.", "info"); buscar(resultado.pi.id);
            }
            return r;
          }} />
      )}
      {liberando && (
        <LiberarParaClientes item={liberando} pi={resultado?.pi} clientes={clientesPi} liberados={liberadosDe(liberando.caminho)} usuario={usuario}
          onMudou={(lista) => setDocsCliente((p) => [...p.filter((d) => d.caminho !== liberando.caminho), ...lista])}
          onFechar={() => setLiberando(null)} />
      )}
      {excluindoPasta && (() => {
        const subs = pastasPi.filter((x) => dentroDe(x.prefixo, excluindoPasta)).length;
        const arqs = (resultado?.itens || []).filter((i) => i.caminho && (i.prefixo === excluindoPasta || dentroDe(i.prefixo, excluindoPasta))).length;
        return (
          <ConfirmarExclusao titulo={`Apagar pasta — ${rotuloCompleto(excluindoPasta)}`}
            descricao={`${subs ? `As ${subs} subpasta(s) também serão apagadas. ` : ""}${arqs ? `Os ${arqs} arquivo(s) de dentro serão excluídos.` : "A pasta está vazia."} Liberações dessa pasta para clientes são retiradas.`}
            onFechar={() => setExcluindoPasta(null)} onConfirmar={(motivo) => apagarPasta(excluindoPasta, motivo)} />
        );
      })()}
      {novaPasta !== null && (
        <Modal titulo={`Nova pasta — ${resultado?.pi?.codigo}`} onFechar={() => setNovaPasta(null)} largura="max-w-sm"
          rodape={<>
            <button onClick={() => setNovaPasta(null)} className="btn btn-fantasma">Cancelar</button>
            <button onClick={criarPasta} disabled={!novaPasta.trim()} className="btn btn-primario">Criar pasta</button>
          </>}>
          <div className="flex flex-col gap-3">
            <label className="block"><span className="rotulo">Dentro de</span>
              <Select value={novaPastaPai} onChange={(e) => setNovaPastaPai(e.target.value)} className="input">
                <option value="">— nenhuma (pasta principal) —</option>
                {classificacoes.map(([p]) => <option key={p} value={p}>{ehTransferP(p) ? "⏳ " : ""}{rotuloCompleto(p)}</option>)}
              </Select>
            </label>
            {ehTransferP(novaPastaPai) && <div className="text-xs text-amber">Subpasta do Contric Transfer: os arquivos dela também são apagados {DIAS_TRANSFER} dias após o envio.</div>}
            <label className="block"><span className="rotulo">Nome da pasta</span>
              <input value={novaPasta} onChange={(e) => setNovaPasta(e.target.value)} onKeyDown={(e) => e.key === "Enter" && criarPasta()} className="input" autoFocus placeholder="Ex: Projeto elétrico" /></label>
            <div className="text-xs text-muteddim">A pasta vale só para este PI. Ela aparece como classificação ao enviar arquivos e na janela de acessos dos clientes (Clientes → Acessos).</div>
          </div>
        </Modal>
      )}
      {liberandoPasta && (
        <LiberarPastaParaClientes pasta={liberandoPasta} pi={resultado?.pi} clientes={clientesPi} liberados={clientesDaPasta(liberandoPasta[0])} usuario={usuario}
          onMudou={(lista) => setPastasCliente((p) => [...p.filter((d) => d.prefixo !== liberandoPasta[0]), ...lista])}
          onFechar={() => setLiberandoPasta(null)} />
      )}
      {editandoRegistro?.tipo === "rdo" && (
        <EditorRdo rdo={editandoRegistro.item} pi={resultado?.pi} pis={pis} comoAprovador ocorrenciasOriginais={editandoRegistro.ocorrencias}
          onFechar={() => setEditandoRegistro(null)} onSalvo={() => buscar(resultado.pi.id)} />
      )}
      {editandoRegistro?.tipo === "ocorrencia" && (
        <EditorOcorrencia oc={editandoRegistro.item} pis={pis} comoAprovador onFechar={() => setEditandoRegistro(null)} onSalvo={() => buscar(resultado.pi.id)} />
      )}
    </Shell>
  );
}

// Contric Transfer de TODOS os PIs (não depende de estar alocado no PI): enviados pela Contric e pelos clientes
function TransferGeral({ onAbrir, onIrParaPi, podeIr = () => false }) {
  const [itens, setItens] = useState(null);
  const [busca, setBusca] = useState("");
  const [origem, setOrigem] = useState("");
  const carregar = async () => {
    // lista de PIs direto do banco (sem o filtro de "só os PIs em que estou alocado")
    const { data: pis } = await supabase.from("pis").select("id,codigo,cliente,projeto");
    const lista = [];
    const todos = pis || [];
    for (let i = 0; i < todos.length; i += 10) {
      const lote = todos.slice(i, i + 10);
      const res = await Promise.all(lote.map((p) => supabase.storage.from(BUCKET_DOCUMENTOS).list(p.id, { limit: 1000, search: "TRANSFER_" })));
      res.forEach((r, k) => (r.data || []).filter((f) => f.id && f.name.startsWith("TRANSFER_")).forEach((f) => lista.push({
        chave: `${lote[k].id}/${f.name}`, nome: f.name, caminho: `${lote[k].id}/${f.name}`, pi: lote[k], data: f.created_at, tamanho: f.metadata?.size,
        doCliente: f.name.startsWith("TRANSFER_CLIENTE_") })));
    }
    lista.sort((a, b) => String(b.data || "").localeCompare(String(a.data || "")));
    setItens(lista);
  };
  useEffect(() => { carregar(); }, []);
  const termo = busca.trim().toLowerCase();
  const vis = (itens || []).filter((i) => (!origem || (origem === "cliente") === i.doCliente) && (!termo || `${i.nome} ${i.pi.codigo} ${i.pi.cliente || ""}`.toLowerCase().includes(termo)));
  return (
    <div className="mb-5">
      <div className="flex flex-col md:flex-row md:items-center gap-2 mb-3">
        <div className="flex flex-wrap gap-1.5">
          {[["", "Todos"], ["cliente", "Enviados pelos clientes"], ["contric", "Enviados pela Contric"]].map(([v, l]) => (
            <button key={v} onClick={() => setOrigem(v)} className={`chip ${origem === v ? "chip-ativo" : ""}`}>{l}{itens ? ` (${(itens || []).filter((i) => !v || (v === "cliente") === i.doCliente).length})` : ""}</button>
          ))}
        </div>
        <div className="relative md:ml-auto md:w-72">
          <Icone nome="buscar" className="w-4 h-4 absolute left-3 top-1/2 -translate-y-1/2 text-muteddim" />
          <input value={busca} onChange={(e) => setBusca(e.target.value)} placeholder="Filtrar por nome, PI ou cliente..." className="input pl-9" />
        </div>
        <button onClick={() => { setItens(null); carregar(); }} className="btn btn-contorno btn-sm">Atualizar</button>
      </div>
      {!itens ? <Esqueleto linhas={4} altura={52} /> : vis.length === 0 ? (
        <EstadoVazio icone="upload" titulo="Nenhum arquivo no Contric Transfer" texto={itens.length ? "Nada encontrado com esses filtros." : "Os arquivos enviados pela Contric ou pelos clientes aparecem aqui por 10 dias."} />
      ) : (
        <div className="cartao divide-y divide-line/70 overflow-hidden">
          {vis.map((i) => (
            <div key={i.chave} className="flex flex-wrap sm:flex-nowrap items-center gap-3 px-4 py-3 hover:bg-panel/50">
              <div className={`w-10 h-10 rounded-lg flex items-center justify-center shrink-0 ${i.doCliente ? "bg-[#8E5CD9]/10 text-[#8E5CD9]" : "bg-amber/10 text-amber"}`}><Icone nome="upload" className="w-5 h-5" /></div>
              <div className="min-w-0 flex-1">
                <button onClick={() => onAbrir(i)} className="font-semibold text-sm text-left hover:text-cyan hover:underline break-all">{i.nome}</button>
                <div className="text-xs text-muted truncate">
                  <span className="font-mono text-cyan font-semibold">{i.pi.codigo}</span> · {i.pi.cliente}{i.pi.projeto ? ` · ${i.pi.projeto}` : ""} · {i.data ? formatarDataHora(i.data) : "—"}{i.tamanho ? ` · ${tamanhoLegivel(i.tamanho)}` : ""}
                </div>
                <div className="mt-1 flex flex-wrap gap-1.5">
                  <span className={`selo ${i.doCliente ? "bg-[#8E5CD9]/10 text-[#8E5CD9]" : "bg-navy/10 text-navy"}`}>{i.doCliente ? "enviado pelo cliente" : "enviado pela Contric"}</span>
                  <SeloExpira data={i.data} />
                </div>
              </div>
              <div className="flex items-center gap-1 ml-auto">
                <button onClick={() => onAbrir(i)} className="btn btn-fantasma btn-sm">Abrir</button>
                <button onClick={() => onAbrir(i, true)} className="p-2 rounded-lg text-muted hover:bg-panel" title="Baixar" aria-label={`Baixar ${i.nome}`}><Icone nome="download" className="w-4 h-4" /></button>
                {onIrParaPi && podeIr(i.pi.id) && <button onClick={() => onIrParaPi(i.pi.id)} className="btn btn-fantasma btn-sm" title="Abrir os documentos deste PI">PI →</button>}
              </div>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}

// Disponibiliza um documento específico para clientes específicos — só os que têm acesso ao PI
function LiberarParaClientes({ item, pi, clientes, liberados, usuario, onMudou, onFechar }) {
  const { avisar } = useToast();
  const [ocupado, setOcupado] = useState(null);
  const liberado = (id) => liberados.find((d) => d.cliente_id === id);

  const alternar = async (c) => {
    setOcupado(c.id);
    const atual = liberado(c.id);
    if (atual) {
      const { error } = await supabase.from("cliente_documentos").delete().eq("id", atual.id);
      setOcupado(null);
      if (error) { avisar(`Não foi possível retirar: ${error.message}`, "erro", 6000); return; }
      onMudou(liberados.filter((d) => d.id !== atual.id));
      await registrarLog(usuario, "Retirou documento do cliente", `${pi.codigo} — ${item.nome} · ${c.nome}`);
    } else {
      const { data, error } = await supabase.from("cliente_documentos")
        .insert({ cliente_id: c.id, pi_id: pi.id, caminho: item.caminho, liberado_por_nome: usuario?.nome }).select("id, cliente_id, caminho").single();
      setOcupado(null);
      if (error) {
        avisar(/cliente_documentos/.test(error.message) ? "Rode o script clientes-ocorrencias-documentos.sql no Supabase." : `Não foi possível liberar: ${error.message}`, "erro", 7000);
        return;
      }
      onMudou([...liberados, data]);
      chamarApi("/api/alertas", { acao: "cliente", tipo: "documento", piId: pi.id, clienteId: c.id, detalhe: `Documento: ${item.nome}` }).catch(() => {});
      await registrarLog(usuario, "Disponibilizou documento ao cliente", `${pi.codigo} — ${item.nome} · ${c.nome}`);
    }
  };

  return (
    <Modal titulo="Disponibilizar para clientes" onFechar={onFechar} largura="max-w-md"
      rodape={<button onClick={onFechar} className="btn btn-primario">Concluir</button>}>
      <div className="flex flex-col gap-3">
        <div className="text-sm text-muted break-all">Documento: <strong className="text-textmain">{item.nome}</strong></div>
        {clientes.length === 0 ? (
          <Aviso tipo="info">Nenhum cliente está associado ao {pi?.codigo}. Associe primeiro em <strong>Clientes → Acessos</strong>.</Aviso>
        ) : (
          <div className="flex flex-col gap-1">
            {clientes.map((c) => (
              <label key={c.id} className={`flex items-center gap-3 px-3 py-2.5 rounded-lg text-sm cursor-pointer border transition-colors ${liberado(c.id) ? "border-cyan/40 bg-cyan/5" : "border-transparent bg-panel hover:bg-line/40"} ${c.ativo === false ? "opacity-60" : ""}`}>
                <input type="checkbox" className="accent-cyan w-4 h-4" checked={!!liberado(c.id)} disabled={ocupado === c.id} onChange={() => alternar(c)} />
                <span className="flex-1 min-w-0 truncate">{c.nome}{c.empresa ? <span className="text-muted"> · {c.empresa}</span> : ""}</span>
                {ocupado === c.id && <Spinner className="w-4 h-4 text-cyan" />}
              </label>
            ))}
          </div>
        )}
        <div className="text-xs text-muteddim">O cliente marcado vê este documento em "Documentos", na obra, ao entrar no Acesso Clientes.</div>
      </div>
    </Modal>
  );
}
// Libera a PASTA inteira (todos os arquivos dela, inclusive os que entrarem depois) para clientes do PI
function LiberarPastaParaClientes({ pasta, pi, clientes, liberados, usuario, onMudou, onFechar }) {
  const { avisar } = useToast();
  const [prefixo, nome] = pasta;
  const [ocupado, setOcupado] = useState(null);
  const liberado = (id) => liberados.find((d) => d.cliente_id === id);
  const alternar = async (c) => {
    setOcupado(c.id);
    const atual = liberado(c.id);
    if (atual) {
      const { error } = await supabase.from("cliente_pastas").delete().eq("id", atual.id);
      setOcupado(null);
      if (error) { avisar(`Não foi possível retirar: ${error.message}`, "erro", 6000); return; }
      onMudou(liberados.filter((d) => d.id !== atual.id));
      await registrarLog(usuario, "Retirou pasta do cliente", `${pi.codigo} — ${nome} · ${c.nome}`);
    } else {
      const { data, error } = await supabase.from("cliente_pastas")
        .insert({ cliente_id: c.id, pi_id: pi.id, prefixo, nome, liberado_por_nome: usuario?.nome }).select("id, cliente_id, prefixo").single();
      setOcupado(null);
      if (error) { avisar(/cliente_pastas/.test(error.message) ? "Rode o script documentos-pastas.sql no Supabase." : `Não foi possível liberar: ${error.message}`, "erro", 7000); return; }
      onMudou([...liberados, data]);
      chamarApi("/api/alertas", { acao: "cliente", tipo: "documento", piId: pi.id, clienteId: c.id, detalhe: `Pasta liberada: ${nome}` }).catch(() => {});
      await registrarLog(usuario, "Liberou pasta ao cliente", `${pi.codigo} — ${nome} · ${c.nome}`);
    }
  };
  return (
    <Modal titulo="Liberar pasta para clientes" onFechar={onFechar} largura="max-w-md" confirmarAoFechar={false}
      rodape={<button onClick={onFechar} className="btn btn-primario">Concluir</button>}>
      <div className="flex flex-col gap-3">
        <div className="text-sm text-muted">Pasta: <strong className="text-textmain">{nome}</strong> · {pi?.codigo}</div>
        {clientes.length === 0 ? (
          <Aviso tipo="info">Nenhum cliente está associado ao {pi?.codigo}. Associe primeiro em <strong>Clientes → Acessos</strong>.</Aviso>
        ) : (
          <div className="flex flex-col gap-1">
            {clientes.map((c) => (
              <label key={c.id} className={`flex items-center gap-3 px-3 py-2.5 rounded-lg text-sm cursor-pointer border transition-colors ${liberado(c.id) ? "border-cyan/40 bg-cyan/5" : "border-transparent bg-panel hover:bg-line/40"} ${c.ativo === false ? "opacity-60" : ""}`}>
                <input type="checkbox" className="accent-cyan w-4 h-4" checked={!!liberado(c.id)} disabled={ocupado === c.id} onChange={() => alternar(c)} />
                <span className="flex-1 min-w-0 truncate">{c.nome}{c.empresa ? <span className="text-muted"> · {c.empresa}</span> : ""}</span>
                {ocupado === c.id && <Spinner className="w-4 h-4 text-cyan" />}
              </label>
            ))}
          </div>
        )}
        <div className="text-xs text-muteddim">O cliente marcado vê todos os arquivos desta pasta, inclusive os que forem enviados depois, em "Documentos" no Acesso Clientes.</div>
      </div>
    </Modal>
  );
}