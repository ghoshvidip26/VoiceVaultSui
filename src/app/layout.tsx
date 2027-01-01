import type { Metadata, Viewport } from "next";
import type { ReactNode } from "react";
import "@/index.css";
import { Providers } from "./providers";

export const metadata: Metadata = {
  title: { default: "VoiceVault - Own Your Voice. Deploy Your Agent. Earn Forever.", template: "%s - VoiceVault" },
  description: "Clone your voice, register ownership on Sui, license it in the marketplace and deploy voice agents.",
  icons: { icon: "/logo.png" },
};

export const viewport: Viewport = { themeColor: "#00D4FF" };

export default function RootLayout({ children }: { children: ReactNode }) {
  return (
    <html lang="en">
      <body>
        <Providers>{children}</Providers>
      </body>
    </html>
  );
}
