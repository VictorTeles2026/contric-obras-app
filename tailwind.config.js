/** @type {import('tailwindcss').Config} */
// Cores como variáveis CSS (definidas em app/globals.css): o modo claro/escuro troca
// só os valores das variáveis, e todas as classes (bg-panel, text-muted, border-line…)
// acompanham sozinhas. Formato "R G B" para manter as opacidades (bg-cyan/10 etc.).
const cor = (nome) => `rgb(var(--cor-${nome}) / <alpha-value>)`;

// ESCALA DE FONTES: só 4 tamanhos no sistema inteiro (apoio 12 · corpo 14 · título 16 · destaque 24).
// Os nomes antigos do Tailwind continuam valendo, mas caem sempre em um dos quatro.
const APOIO = ["12px", "16px"], CORPO = ["14px", "20px"], TITULO = ["16px", "24px"], DESTAQUE = ["24px", "32px"];

// GRADE: celular em 8 pontos (meio passo de 4) e computador em 4 pontos (mais denso, para tabelas).
// Os passos "quebrados" do Tailwind são variáveis, com valores por tela em app/globals.css.
const grade = {
  0.5: "var(--g-05)", 1.5: "var(--g-15)", 2.5: "var(--g-25)", 3: "var(--g-3)", 3.5: "var(--g-35)",
  5: "var(--g-5)", 7: "var(--g-7)", 9: "var(--g-9)", 11: "var(--g-11)",
};

module.exports = {
  // lib/ também tem classes (Toast, constantes de status) — sem ela aqui, essas classes não eram geradas
  content: ["./app/**/*.{js,jsx}", "./components/**/*.{js,jsx}", "./lib/**/*.{js,jsx}"],
  theme: {
    fontSize: {
      xs: APOIO, sm: CORPO, base: TITULO, lg: TITULO,
      xl: DESTAQUE, "2xl": DESTAQUE, "3xl": DESTAQUE, "4xl": DESTAQUE,
    },
    extend: {
      padding: grade, margin: grade, gap: grade, space: grade,
      colors: {
        navy: cor("navy"), // cores do logo Contric
        navysoft: cor("navysoft"),
        cyan: cor("cyan"),
        green: cor("green"),
        amber: cor("amber"),
        red: cor("red"),
        panel: cor("panel"),          // fundo das páginas
        superficie: cor("superficie"), // cartões, campos, barras
        line: cor("line"),
        muted: cor("muted"),
        muteddim: cor("muteddim"),
        textmain: cor("textmain"),
      },
      fontFamily: {
        head: ["Geist", "'Segoe UI'", "system-ui", "sans-serif"],
        body: ["Geist", "'Segoe UI'", "system-ui", "sans-serif"],
        mono: ["'Geist Mono'", "Consolas", "monospace"],
      },
    },
  },
  plugins: [],
};
