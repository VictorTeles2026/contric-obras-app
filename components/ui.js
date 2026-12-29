"use client";

import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import Icone from "./Icone";
import { traduzirErro } from "../lib/Toast";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { Children, isValidElement, Fragment } from "react";

// <select> com as opções em ordem alfabética. Ficam no topo, na ordem original: a opção vazia
// (placeholder/"todos") e as marcadas com data-fixo. Optgroups têm as opções ordenadas por dentro.
const textoNo = (n) => (n == null || typeof n === "boolean" ? "" : typeof n === "string" || typeof n === "number" ? String(n)
  : Array.isArray(n) ? n.map(textoNo).join("") : isValidElement(n) ? textoNo(n.props.children) : "");
const achatar = (filhos) => Children.toArray(filhos).flatMap((c) => (isValidElement(c) && c.type === Fragment ? achatar(c.props.children) : [c]));
const ordenarOpcoes = (filhos) => {
  const itens = achatar(filhos);
  const fixos = [], resto = [];
  itens.forEach((c) => {
    if (!isValidElement(c)) return;
    if (c.type === "optgroup") resto.push(<optgroup key={c.key} {...c.props}>{ordenarOpcoes(c.props.children)}</optgroup>);
    else if (c.props.value === "" || c.props["data-fixo"] !== undefined) fixos.push(c);
    else resto.push(c);
  });
  const rot = (c) => (c.type === "optgroup" ? c.props.label : textoNo(c.props.children)) || "";
  resto.sort((a, b) => String(rot(a)).localeCompare(String(rot(b)), "pt-BR", { numeric: true, sensitivity: "base" }));
  return [...fixos, ...resto];
};
export function Select({ children, ...props }) {
  return <select {...props}>{ordenarOpcoes(children)}</select>;
}

export function Logo({ tamanho = "md", claro = false, adaptavel = false }) {
  // logo oficial: versão "claro" (texto branco) para fundos escuros.
  // `adaptavel`: troca sozinha conforme o tema (texto escuro no claro, branco no escuro)
  const h = tamanho === "xl" ? "h-28" : tamanho === "lg" ? "h-16" : tamanho === "sm" ? "h-10" : "h-12";
  if (adaptavel) return (
    <>
      <img src="/logo.png" alt="Contric" className={`${h} w-auto select-none logo-no-claro`} draggable={false} />
      <img src="/logo-claro.png" alt="Contric" className={`${h} w-auto select-none logo-no-escuro`} draggable={false} />
    </>
  );
  return <img src={claro ? "/logo-claro.png" : "/logo.png"} alt="Contric" className={`${h} w-auto select-none`} draggable={false} />;
}

// Botão discreto de tema claro/escuro (grava a escolha neste navegador)
export function BotaoTema({ className = "" }) {
  const [escuro, setEscuro] = useState(false);
  useEffect(() => { setEscuro(document.documentElement.getAttribute("data-theme") === "dark"); }, []);
  const alternar = () => {
    const novo = !escuro;
    setEscuro(novo);
    if (novo) document.documentElement.setAttribute("data-theme", "dark"); else document.documentElement.removeAttribute("data-theme");
    try { localStorage.setItem("contric:tema", novo ? "dark" : "light"); } catch { /* sem armazenamento: vale só nesta visita */ }
  };
  return (
    <button onClick={alternar} title={escuro ? "Usar modo claro" : "Usar modo escuro"} aria-label={escuro ? "Usar modo claro" : "Usar modo escuro"}
      className={`p-2 rounded-lg text-muted hover:bg-panel hover:text-textmain transition-colors ${className}`}>
      {escuro ? (
        <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={1.8} strokeLinecap="round" className="w-[18px] h-[18px]" aria-hidden="true"><circle cx="12" cy="12" r="4" /><path d="M12 2v2M12 20v2M4.9 4.9l1.4 1.4M17.7 17.7l1.4 1.4M2 12h2M20 12h2M4.9 19.1l1.4-1.4M17.7 6.3l1.4-1.4" /></svg>
      ) : (
        <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={1.8} strokeLinecap="round" strokeLinejoin="round" className="w-[18px] h-[18px]" aria-hidden="true"><path d="M20 14.5A8 8 0 0 1 9.5 4 8 8 0 1 0 20 14.5Z" /></svg>
      )}
    </button>
  );
}

export function TelaCarregando({ texto = "Carregando..." }) {
  return (
    <div className="min-h-[100dvh] flex flex-col items-center justify-center gap-4 bg-panel">
      <img src="/simbolo.png" alt="Contric" className="h-12 w-auto animate-pulse" /><div className="text-sm text-muted">{texto}</div>
    </div>
  );
}

export function Spinner({ className = "w-4 h-4" }) {
  return (
    <svg className={`animate-spin ${className}`} viewBox="0 0 24 24" fill="none" aria-hidden="true">
      <circle cx="12" cy="12" r="9" stroke="currentColor" strokeOpacity="0.25" strokeWidth="3" />
      <path d="M21 12a9 9 0 0 0-9-9" stroke="currentColor" strokeWidth="3" strokeLinecap="round" />
    </svg>
  );
}

export function Esqueleto({ linhas = 3, altura = 64 }) {
  return (
    <div className="flex flex-col gap-2.5" aria-busy="true" aria-label="Carregando">
      {Array.from({ length: linhas }).map((_, i) => <div key={i} className="esqueleto" style={{ height: altura }} />)}
    </div>
  );
}

export function EstadoVazio({ icone = "info", titulo, texto, acao }) {
  return (
    <div className="flex flex-col items-center text-center gap-2 py-10 px-6 animar-fade">
      <div className="w-12 h-12 rounded-2xl bg-white border border-line flex items-center justify-center text-muteddim mb-1">
        <Icone nome={icone} className="w-6 h-6" />
      </div>
      {titulo && <div className="titulo-quadro text-textmain">{titulo}</div>}
      {texto && <p className="text-sm text-muted max-w-xs leading-relaxed">{texto}</p>}
      {acao && <div className="mt-2">{acao}</div>}
    </div>
  );
}

export function CabecalhoPagina({ titulo, subtitulo, acoes }) {
  return (
    <div className="flex flex-col sm:flex-row sm:items-end sm:justify-between gap-3 mb-5">
      <div className="min-w-0">
        <h1 className="titulo-pagina">{titulo}</h1>
        {subtitulo && <p className="text-sm text-muted mt-1">{subtitulo}</p>}
      </div>
      {acoes && <div className="flex flex-wrap items-center gap-2 shrink-0">{acoes}</div>}
    </div>
  );
}

export function Campo({ rotulo, dica, children, className = "" }) {
  return (
    <label className={`block ${className}`}>
      {rotulo && <span className="rotulo">{rotulo}</span>}
      {children}
      {dica && <span className="block text-xs text-muteddim mt-1">{dica}</span>}
    </label>
  );
}

// Horário sempre em 24h. O campo nativo do navegador seguia o idioma dele e podia mostrar AM/PM.
// "0730", "730", "7:30", "7h30" ou "7" → "07:30" / "07:00"; "" = vazio; null = inválido
function lerHora(texto) {
  const s = String(texto || "").trim().toLowerCase();
  if (!s) return "";
  const m = /^(\d{1,2})(?:[:h.](\d{2})?)?$/.exec(s) || /^(\d{1,2})(\d{2})$/.exec(s);
  if (!m) return null;
  const h = Number(m[1]), min = Number(m[2] || 0);
  return h <= 23 && min <= 59 ? `${String(h).padStart(2, "0")}:${String(min).padStart(2, "0")}` : null;
}
// Padrão: só avisa (onSalvar) ao sair do campo ou com Enter. `aoVivo`: para formulários com botão Salvar e
// totais na tela — avisa enquanto digita ("" até o horário ficar completo), como fazia o campo nativo.
export function CampoHora({ valor, onSalvar, aoVivo = false, disabled, rotulo, className = "" }) {
  const v = String(valor || "").slice(0, 5);
  const [texto, setTexto] = useState(v);
  const [erro, setErro] = useState(false);
  const foco = useRef(false), sujo = useRef(false);
  const atual = useRef({}); atual.current = { v, texto, onSalvar };
  useEffect(() => { if (!foco.current) { setTexto((t) => (v === "" && lerHora(t) === null ? t : v)); if (v) setErro(false); sujo.current = false; } }, [v]);
  // saiu da tela com um horário válido ainda não salvo: salva
  useEffect(() => () => {
    if (!sujo.current || aoVivo) return;
    const h = lerHora(atual.current.texto);
    if (h !== null && h !== atual.current.v) atual.current.onSalvar(h);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  const digitar = (novo) => {
    let t = novo.replace(/[h.]/gi, ":").replace(/[^\d:]/g, "").replace(/:{2,}/g, ":").slice(0, 5);
    if (novo.length > texto.length && /^\d{2}$/.test(t)) t = t[0] > "2" ? `0${t[0]}:${t[1]}` : `${t}:`;
    sujo.current = true; setErro(false); setTexto(t);
    if (aoVivo) { const h = t.length === 5 ? lerHora(t) || "" : ""; if (h !== v) onSalvar(h); }
  };
  const conferir = async () => {
    foco.current = false;
    if (!sujo.current) { setTexto(v); return; }
    const h = lerHora(texto);
    if (h === null) { setErro(true); return; }
    sujo.current = false; setErro(false); setTexto(h);
    if (h !== v && (await onSalvar(h)) === false && !foco.current) setTexto(atual.current.v);
  };
  return (
    <input type="text" inputMode="numeric" autoComplete="off" placeholder="hh:mm" maxLength={5} value={texto} disabled={disabled} aria-label={rotulo} aria-invalid={erro}
      title={erro ? "Horário inválido — use de 00:00 a 23:59" : undefined}
      onFocus={(e) => { foco.current = true; e.target.select(); }} onChange={(e) => digitar(e.target.value)} onBlur={conferir}
      onKeyDown={(e) => { if (e.key === "Enter") { e.preventDefault(); e.currentTarget.blur(); } }}
      className={`input ${className} ${erro ? "!border-red !text-red" : ""}`} />
  );
}
export function Aviso({ tipo = "info", children, className = "" }) {
  const estilos = {
    info: "bg-cyan/5 border-cyan/25 text-navysoft",
    alerta: "bg-amber/10 border-amber/30 text-[#9a5a14]",
    erro: "bg-red/10 border-red/30 text-red",
    sucesso: "bg-green/10 border-green/30 text-[#23793a]",
  };
  const icones = { info: "info", alerta: "alerta", erro: "alerta", sucesso: "check" };
  return (
    <div className={`flex items-start gap-2.5 rounded-xl border px-3.5 py-3 text-sm leading-relaxed ${estilos[tipo]} ${className}`} role={tipo === "erro" ? "alert" : undefined}>
      <Icone nome={icones[tipo]} className="w-[18px] h-[18px] shrink-0 mt-0.5" />
      <div className="min-w-0 flex-1">{tipo === "erro" && typeof children === "string" ? traduzirErro(children) : children}</div>
    </div>
  );
}

// Modal que vira "bottom sheet" no celular (mais fácil de alcançar com o polegar).
// confirmarAoFechar=false: janela só de leitura/conclusão — o X e o Esc fecham sem perguntar
export function Modal({ titulo, onFechar, children, rodape, largura = "max-w-lg", confirmarAoFechar = true }) {
  // no celular, acompanha a área visível (o teclado encolhe a tela): a janela nunca fica atrás dele
  const [area, setArea] = useState(null);
  useEffect(() => {
    const vv = window.visualViewport;
    if (!vv) return;
    const medir = () => setArea({ altura: vv.height, topo: vv.offsetTop });
    medir();
    vv.addEventListener("resize", medir);
    vv.addEventListener("scroll", medir);
    return () => { vv.removeEventListener("resize", medir); vv.removeEventListener("scroll", medir); };
  }, []);
  // proteção contra perder o que foi preenchido: clicar fora nunca fecha (a janela só "balança");
  // depois que algo é digitado/alterado, fechar pelo X ou Esc pede confirmação.
  // Os botões do rodapé (Cancelar, Salvar...) continuam funcionando normalmente.
  const sujoRef = useRef(false);
  const [balancar, setBalancar] = useState(false);
  const fecharComCuidado = () => {
    if (confirmarAoFechar && sujoRef.current && !window.confirm("Fechar a janela e descartar o que foi preenchido?")) return;
    onFechar?.();
  };
  // clicar fora NUNCA fecha: só balança (fecha pelo X, Esc ou pelos botões da janela)
  const cliqueFora = () => {
    setBalancar(true);
    setTimeout(() => setBalancar(false), 400);
  };
  const fecharRef = useRef(fecharComCuidado);
  fecharRef.current = fecharComCuidado;
  useEffect(() => {
    const onKey = (e) => e.key === "Escape" && fecharRef.current();
    window.addEventListener("keydown", onKey);
    const overflowAnterior = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    return () => { window.removeEventListener("keydown", onKey); document.body.style.overflow = overflowAnterior; };
  }, []);

  // renderiza direto no <body> (portal): aberto de dentro da barra lateral (ex: sininho),
  // ficava preso abaixo de outros elementos fixos da página e herdava o texto branco dela
  if (typeof document === "undefined") return null;
  return createPortal(
    <div className="fixed inset-x-0 top-0 z-[60] flex items-end sm:items-center justify-center sm:p-4 animar-fade text-textmain text-left font-body" role="dialog" aria-modal="true"
      style={{ height: area ? area.altura : "100dvh", top: area ? area.topo : 0 }}>
      <div className="absolute inset-0 bg-navy/50 backdrop-blur-[2px]" onClick={cliqueFora} />
      <div className={`relative w-full ${largura} bg-white rounded-t-2xl sm:rounded-2xl shadow-2xl flex flex-col max-h-[94%] animar-modal ${balancar ? "animar-balancar" : ""}`}
        onInput={() => { sujoRef.current = true; }} onChange={() => { sujoRef.current = true; }}>
        <div className="sm:hidden mx-auto mt-2 h-1.5 w-10 rounded-full bg-line" />
        <div className="flex items-center justify-between gap-3 px-5 pt-4 pb-3 border-b border-line">
          <div className="font-head font-bold text-lg leading-tight min-w-0 truncate">{titulo}</div>
          <button onClick={fecharComCuidado} className="btn btn-fantasma !p-2 -mr-2 shrink-0" aria-label="Fechar">
            <Icone nome="fechar" className="w-5 h-5" />
          </button>
        </div>
        <div className="px-5 py-4 overflow-y-auto overscroll-contain rolagem-fina flex-1 min-h-0"
          onFocus={(e) => { if (/INPUT|TEXTAREA|SELECT/.test(e.target.tagName)) setTimeout(() => e.target.scrollIntoView({ block: "center", behavior: "smooth" }), 250); }}>
          {children}
        </div>
        {rodape && (
          <div className="px-5 py-3 border-t border-line flex flex-wrap justify-end gap-2" style={{ paddingBottom: "max(0.75rem, env(safe-area-inset-bottom))" }}>
            {rodape}
          </div>
        )}
      </div>
    </div>,
    document.body
  );
}

// Tela de sucesso usada no fim dos fluxos mobile (RDO, horas...)
export function TelaSucesso({ titulo, texto, children }) {
  return (
    <div className="p-6 flex flex-col items-center text-center gap-3 mt-8 animar-surgir">
      <div className="w-20 h-20 rounded-full bg-green/10 text-green flex items-center justify-center mb-1">
        <Icone nome="aprovar" className="w-10 h-10" strokeWidth={2.4} />
      </div>
      <div className="font-head font-bold text-2xl">{titulo}</div>
      {texto && <p className="text-base text-muted leading-relaxed max-w-xs">{texto}</p>}
      <div className="flex flex-col gap-2 w-full max-w-xs mt-4">{children}</div>
    </div>
  );
}

// seletor segmentado (abas pequenas)
export function Segmentado({ opcoes, valor, onChange, className = "" }) {
  return (
    <div className={`flex bg-white border border-line rounded-xl p-1 gap-1 ${className}`} role="tablist">
      {opcoes.map(([v, l]) => (
        <button key={v} type="button" role="tab" aria-selected={valor === v} onClick={() => onChange(v)}
          className={`flex-1 py-2.5 px-2 rounded-lg text-sm font-semibold transition-all ${valor === v ? "bg-cyan text-white shadow-sm" : "text-muted hover:text-textmain"}`}>
          {l}
        </button>
      ))}
    </div>
  );
}

// Seleção de equipes (áreas) em chips — usado no cadastro de usuários e de recursos
export function SeletorEquipes({ opcoes, valor = [], onChange }) {
  const alternar = (a) => onChange(valor.includes(a) ? valor.filter((x) => x !== a) : [...valor, a]);
  return (
    <div className="flex flex-wrap gap-1.5">
      {opcoes.map((a) => (
        <button key={a} type="button" onClick={() => alternar(a)} className={`chip ${valor.includes(a) ? "chip-ativo" : ""}`}>
          {valor.includes(a) ? "✓ " : ""}{a}
        </button>
      ))}
    </div>
  );
}

// Mostrada quando há login mas não há cadastro utilizável (sem vínculo, desativado
// ou falha de rede). Antes a tela simplesmente ficava em branco.
export function TelaAcessoNegado({ mensagem, onSair }) {
  return (
    <div className="min-h-[100dvh] flex items-center justify-center bg-panel p-5">
      <div className="cartao w-full max-w-sm p-6 text-center animar-surgir">
        <div className="flex justify-center mb-5"><Logo /></div>
        <div className="w-12 h-12 mx-auto rounded-2xl bg-amber/10 text-amber flex items-center justify-center mb-3">
          <Icone nome="alerta" className="w-6 h-6" />
        </div>
        <div className="font-head font-bold text-lg mb-1">Não foi possível entrar</div>
        <p className="text-sm text-muted leading-relaxed mb-5">{mensagem || "Não encontramos seu cadastro."}</p>
        <div className="flex flex-col gap-2">
          <button onClick={() => window.location.reload()} className="btn btn-contorno w-full">Tentar novamente</button>
          <button onClick={onSair} className="btn btn-escuro w-full">Sair e entrar com outra conta</button>
        </div>
      </div>
    </div>
  );
}

// ---------------- lista suspensa em primeiro plano (antes components/PainelSuspenso.js) ----------------
// Lista suspensa que abre SEMPRE em primeiro plano.
// Antes os painéis ficavam dentro do contêiner do botão: eram cortados por áreas com rolagem
// e cobertos por elementos vizinhos (linhas seguintes, barras fixas). Agora o painel é
// renderizado direto no <body>, com posição fixa calculada a partir do botão (ancoraRef).
// Se não houver espaço embaixo, abre para cima. Fecha ao clicar fora, com Esc e ao rolar a página para longe.
export function PainelSuspenso({ ancoraRef, aberto, onFechar, largura = 256, alturaMax = 288, alturaMin = 180, children, className = "" }) {
  const painelRef = useRef(null);
  const [pos, setPos] = useState(null);

  const calcular = () => {
    const ancora = ancoraRef.current;
    if (!ancora) return;
    const r = ancora.getBoundingClientRect();
    const vw = window.innerWidth, vh = window.innerHeight, margem = 8;
    const w = Math.min(largura, vw - 2 * margem);
    const espacoAbaixo = vh - r.bottom - margem, espacoAcima = r.top - margem;
    const abrirParaCima = espacoAbaixo < Math.min(alturaMax, alturaMin) && espacoAcima > espacoAbaixo;
    const altura = Math.max(120, Math.min(alturaMax, abrirParaCima ? espacoAcima - 4 : espacoAbaixo - 4));
    const left = Math.min(Math.max(margem, r.left), vw - w - margem);
    setPos({ left, width: w, maxHeight: altura, ...(abrirParaCima ? { bottom: vh - r.top + 4 } : { top: r.bottom + 4 }) });
  };

  useLayoutEffect(() => { if (aberto) calcular(); else setPos(null); /* eslint-disable-next-line react-hooks/exhaustive-deps */ }, [aberto]);

  useEffect(() => {
    if (!aberto) return;
    const aoClicar = (e) => {
      if (painelRef.current?.contains(e.target) || ancoraRef.current?.contains(e.target)) return;
      onFechar();
    };
    const aoTeclar = (e) => { if (e.key === "Escape") onFechar(); };
    const aoRolar = (e) => { if (painelRef.current?.contains(e.target)) return; calcular(); };
    document.addEventListener("mousedown", aoClicar);
    document.addEventListener("touchstart", aoClicar);
    document.addEventListener("keydown", aoTeclar);
    window.addEventListener("resize", calcular);
    window.addEventListener("scroll", aoRolar, true); // captura: acompanha rolagem de qualquer contêiner
    return () => {
      document.removeEventListener("mousedown", aoClicar);
      document.removeEventListener("touchstart", aoClicar);
      document.removeEventListener("keydown", aoTeclar);
      window.removeEventListener("resize", calcular);
      window.removeEventListener("scroll", aoRolar, true);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [aberto, onFechar]);

  if (!aberto || !pos || typeof document === "undefined") return null;
  return createPortal(
    <div ref={painelRef} role="listbox"
      className={`fixed z-[70] bg-white border border-line rounded-xl shadow-2xl p-1.5 overflow-auto rolagem-fina animar-fade text-textmain ${className}`}
      style={pos}>
      {children}
    </div>,
    document.body
  );
}

// ---------------- abas de páginas (antes components/AbasCronograma.js) ----------------
// Abas do Cronograma: o cronograma em si e o registro de solicitações de alteração do PI
export function AbasCronograma({ piId, qtdPendentes = 0 }) {
  const pathname = usePathname();
  const q = piId ? `?pi=${piId}` : "";
  const abas = [
    ["/cronograma", "Configurar Cronograma"],
    ["/cronograma/solicitacoes", "Solicitações de alteração"],
  ];
  return (
    <div className="flex gap-1 overflow-x-auto bg-white border-b border-line px-4 md:px-6" role="tablist">
      {abas.map(([href, rotulo]) => {
        const ativa = pathname === href;
        return (
          <Link key={href} href={`${href}${q}`} role="tab" aria-selected={ativa}
            className={`relative px-4 py-3 text-sm font-semibold whitespace-nowrap transition-colors ${ativa ? "text-cyan" : "text-muted hover:text-textmain"}`}>
            {rotulo}
            {href.endsWith("solicitacoes") && qtdPendentes > 0 && <span className="ml-2 selo bg-amber/15 text-amber">{qtdPendentes} pendente(s)</span>}
            {ativa && <span className="absolute left-0 right-0 bottom-0 h-0.5 bg-cyan rounded-full" />}
          </Link>
        );
      })}
    </div>
  );
}

// Abas de Aprovações: o que está pendente e o que já foi decidido (antigo "Histórico")
export function AbasAprovacoes({ qtdPendentes = 0 }) {
  const pathname = usePathname();
  const abas = [["/aprovacoes", "Pendentes"], ["/historico", "Já decididas"]];
  return (
    <div className="flex gap-1 border-b border-line mb-5 overflow-x-auto" role="tablist">
      {abas.map(([href, rotulo]) => {
        const ativa = pathname === href;
        return (
          <Link key={href} href={href} role="tab" aria-selected={ativa}
            className={`relative px-4 py-2.5 text-sm font-semibold whitespace-nowrap transition-colors ${ativa ? "text-cyan" : "text-muted hover:text-textmain"}`}>
            {rotulo}
            {href === "/aprovacoes" && qtdPendentes > 0 && <span className="ml-2 selo bg-amber/15 text-amber">{qtdPendentes}</span>}
            {ativa && <span className="absolute left-0 right-0 -bottom-px h-0.5 bg-cyan rounded-full" />}
          </Link>
        );
      })}
    </div>
  );
}

// Abas dos Relatorios
export function AbasRelatorios() {
  const pathname = usePathname();
  const abas = [["/relatorios", "PI — orçado × realizado"], ["/relatorios/horas", "Controle de Horas"]];
  return (
    <div className="flex gap-1 border-b border-line mb-5 overflow-x-auto print:hidden" role="tablist">
      {abas.map(([href, rotulo]) => {
        const ativa = pathname === href;
        return (
          <Link key={href} href={href} role="tab" aria-selected={ativa}
            className={`relative px-4 py-2.5 text-sm font-semibold whitespace-nowrap transition-colors ${ativa ? "text-cyan" : "text-muted hover:text-textmain"}`}>
            {rotulo}
            {ativa && <span className="absolute left-0 right-0 -bottom-px h-0.5 bg-cyan rounded-full" />}
          </Link>
        );
      })}
    </div>
  );
}

// ---------------- seletor de PI com busca (nº, cliente ou projeto), em ordem numérica ----------------
// Substitui as listas suspensas comuns de PI. `vazio`: texto da opção "nenhum/todos" (valor "").
const ordemPi = (a, b) => String(a.codigo || "").localeCompare(String(b.codigo || ""), "pt-BR", { numeric: true });
export function SeletorPi({ pis = [], value, onChange, vazio = null, className = "input", ariaLabel = "Selecionar PI", desabilitado = false }) {
  const [aberto, setAberto] = useState(false);
  const [busca, setBusca] = useState("");
  const ancoraRef = useRef(null);
  const atual = pis.find((p) => p.id === value);
  const termo = busca.trim().toLowerCase();
  const lista = [...pis].sort(ordemPi).filter((p) => !termo || [p.codigo, p.cliente, p.projeto].some((c) => (c || "").toLowerCase().includes(termo)));
  const escolher = (id) => { onChange(id); setAberto(false); setBusca(""); };
  const rotulo = (p) => `${p.codigo} — ${p.cliente || ""}${p.projeto ? ` — ${p.projeto}` : ""}`;
  return (
    <div ref={ancoraRef} className="relative min-w-0">
      <button type="button" disabled={desabilitado} onClick={() => setAberto((v) => !v)} aria-label={ariaLabel} aria-expanded={aberto}
        className={`${className} !flex items-center gap-2 text-left cursor-pointer`}>
        <span className={`flex-1 min-w-0 truncate ${atual ? "" : "text-muted"}`}>{atual ? rotulo(atual) : vazio || "Selecione o PI..."}</span>
        <Icone nome="buscar" className="w-4 h-4 shrink-0 text-muteddim" />
      </button>
      <PainelSuspenso ancoraRef={ancoraRef} aberto={aberto} onFechar={() => { setAberto(false); setBusca(""); }} largura={420} alturaMax={420}>
        <div className="p-1 sticky top-0 bg-white z-10">
          <input autoFocus value={busca} onChange={(e) => setBusca(e.target.value)} placeholder="Buscar por nº, cliente ou projeto"
            onKeyDown={(e) => { if (e.key === "Enter" && lista.length === 1) escolher(lista[0].id); }} className="input !py-1.5 text-sm" aria-label="Buscar PI" />
        </div>
        {vazio && !termo && (
          <button type="button" onClick={() => escolher("")} className={`w-full text-left px-2.5 py-2 rounded-lg text-sm hover:bg-panel ${!value ? "font-semibold text-cyan" : "text-muted"}`}>{vazio}</button>
        )}
        {lista.map((p) => (
          <button type="button" key={p.id} onClick={() => escolher(p.id)}
            className={`w-full text-left px-2.5 py-2 rounded-lg text-sm hover:bg-panel ${p.id === value ? "bg-cyan/10" : ""}`}>
            <span className="font-mono font-semibold text-cyan">{p.codigo}</span> <span className="font-medium">{p.cliente}</span>
            {p.projeto && <span className="block text-xs text-muted truncate">{p.projeto}</span>}
          </button>
        ))}
        {!lista.length && <div className="px-2.5 py-3 text-sm text-muteddim">Nenhum PI encontrado.</div>}
      </PainelSuspenso>
    </div>
  );
}

// Filtro de múltipla escolha: `valor` é uma lista; lista vazia = todos.
// `opcoes`: [[valor, rotulo, detalhe?], ...]. Use `listaPis(pis)` para montar as opções de PI.
export function FiltroMulti({ opcoes = [], valor = [], onChange, todos = "Todos", className = "input", ariaLabel = "Filtro" }) {
  const [aberto, setAberto] = useState(false);
  const [busca, setBusca] = useState("");
  const ancoraRef = useRef(null);
  const termo = busca.trim().toLowerCase();
  const lista = opcoes.filter(([, r, d]) => !termo || `${r} ${d || ""}`.toLowerCase().includes(termo))
    .sort((a, b) => String(a[1] ?? "").localeCompare(String(b[1] ?? ""), "pt-BR", { numeric: true, sensitivity: "base" }));
  const alternar = (v) => onChange(valor.includes(v) ? valor.filter((x) => x !== v) : [...valor, v]);
  const nomes = opcoes.filter(([v]) => valor.includes(v)).map(([, r]) => r);
  const resumo = !valor.length ? todos : nomes.length === 1 ? nomes[0] : `${nomes.length} selecionados`;
  return (
    <div ref={ancoraRef} className="relative min-w-0">
      <button type="button" onClick={() => setAberto((v) => !v)} aria-label={ariaLabel} aria-expanded={aberto} title={nomes.join("\n")}
        className={`${className} !flex items-center gap-2 text-left cursor-pointer`}>
        <span className={`flex-1 min-w-0 truncate ${valor.length ? "" : "text-muted"}`}>{resumo}</span>
        {valor.length > 1 && <span className="selo bg-cyan/10 text-cyan shrink-0">{valor.length}</span>}
        <svg viewBox="0 0 24 24" className="w-4 h-4 shrink-0 text-muteddim" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round"><path d="m6 9 6 6 6-6" /></svg>
      </button>
      <PainelSuspenso ancoraRef={ancoraRef} aberto={aberto} onFechar={() => { setAberto(false); setBusca(""); }} largura={340} alturaMax={400}>
        <div className="p-1 sticky top-0 bg-white z-10 flex flex-col gap-1">
          {opcoes.length > 7 && <input autoFocus value={busca} onChange={(e) => setBusca(e.target.value)} placeholder="Buscar..." className="input !py-1.5 text-sm" aria-label="Buscar opção" />}
          <div className="flex items-center justify-between px-1.5 text-xs">
            <button type="button" onClick={() => onChange([...new Set([...valor, ...lista.map(([v]) => v)])])} className="text-cyan hover:underline">Marcar {termo ? "encontrados" : "todos"}</button>
            <button type="button" onClick={() => onChange([])} className="text-muted hover:underline">Limpar ({todos.toLowerCase()})</button>
          </div>
        </div>
        {lista.map(([v, r, d]) => (
          <label key={v} className={`flex items-start gap-2.5 px-2.5 py-2 rounded-lg text-sm cursor-pointer hover:bg-panel ${valor.includes(v) ? "bg-cyan/10" : ""}`}>
            <input type="checkbox" checked={valor.includes(v)} onChange={() => alternar(v)} className="mt-0.5 accent-cyan" />
            <span className="min-w-0"><span className="font-medium">{r}</span>{d && <span className="block text-xs text-muted truncate">{d}</span>}</span>
          </label>
        ))}
        {!lista.length && <div className="px-2.5 py-3 text-sm text-muteddim">Nada encontrado.</div>}
      </PainelSuspenso>
    </div>
  );
}
export const listaPis = (pis) => [...pis].sort(ordemPi).map((p) => [p.id, `${p.codigo} — ${p.cliente || ""}`, p.projeto]);
// lista vazia = sem filtro
export const passa = (lista, v) => !lista.length || lista.includes(v);
// filtros encadeados: mantém só as opções presentes em `existentes` (Set) — e as já marcadas, para poder desmarcar
export const disponiveis = (opcoes, existentes, marcados = []) => opcoes.filter(([v]) => existentes.has(v) || marcados.includes(v));
// botão "Limpar filtros" padrão; some quando não há filtro ativo
export function BotaoLimpar({ qtd, onClick, className = "" }) {
  if (!qtd) return null;
  return (
    <button type="button" onClick={onClick} className={`btn btn-contorno btn-sm whitespace-nowrap shrink-0 ${className}`}>
      <svg viewBox="0 0 24 24" className="w-4 h-4" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round"><path d="M18 6 6 18M6 6l12 12" /></svg>
      Limpar filtros ({qtd})
    </button>
  );
}