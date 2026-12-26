/** @type {import('next').NextConfig} */
// versão desta publicação (commit do GitHub na Vercel). Vai embutida nas telas E num cabeçalho de toda resposta:
// a tela aberta compara as duas e, se mudou, avisa/atualiza sozinha (lib/Toast.js → AvisoNovaVersao)
const VERSAO_APP = process.env.VERCEL_GIT_COMMIT_SHA || process.env.VERCEL_DEPLOYMENT_ID || String(Date.now());
const nextConfig = {
  reactStrictMode: true,
  env: { NEXT_PUBLIC_VERSAO_APP: VERSAO_APP },
  // a página "Utilização" virou uma aba da página Recursos — links antigos continuam funcionando
  // cabeçalhos de segurança em todas as páginas
  async headers() {
    return [{
      source: "/:path*",
      headers: [
        { key: "X-Versao-App", value: VERSAO_APP },
        { key: "X-Frame-Options", value: "DENY" },                       // impede o site de ser embutido em outro (clickjacking)
        { key: "X-Content-Type-Options", value: "nosniff" },
        { key: "Referrer-Policy", value: "strict-origin-when-cross-origin" },
        { key: "Strict-Transport-Security", value: "max-age=63072000; includeSubDomains" }, // sempre HTTPS
        { key: "Permissions-Policy", value: "camera=(self), microphone=(self), geolocation=(), payment=()" },
      ],
    }];
  },
  async redirects() {
    return [{ source: "/utilizacao-recursos", destination: "/recursos?aba=utilizacao", permanent: false }];
  },
};

module.exports = nextConfig;