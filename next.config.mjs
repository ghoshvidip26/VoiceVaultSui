/** @type {import('next').NextConfig} */
const nextConfig = {
  // Loaded only for local development and tests; keep its WASM out of the bundle.
  serverExternalPackages: ["@electric-sql/pglite"],
};

export default nextConfig;
