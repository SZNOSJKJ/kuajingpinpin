/** @type {import('next').NextConfig} */
const nextConfig = {
  reactStrictMode: true,
  experimental: {
    serverComponentsExternalPackages: ["xlsx", "pinyin-pro", "tesseract.js", "pdfjs-dist", "pdf-to-img"],
    // 启用 instrumentation 钩子，用于注册聊天附件的内置清理定时器
    instrumentationHook: true,
  },
};

export default nextConfig;
