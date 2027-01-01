import type { Metadata } from "next";
import View from "@/views/Marketplace";

export const metadata: Metadata = { title: "Voice Marketplace" };

export default function Page() {
  return <View />;
}
