"use client";
import dynamic from "next/dynamic";

// The dApp Kit button is a web component, which only exists in the browser.
export const WalletConnectButton = dynamic(
  () => import("@mysten/dapp-kit-react/ui").then((m) => m.ConnectButton),
  { ssr: false, loading: () => <div className="h-10 w-32" /> },
);
