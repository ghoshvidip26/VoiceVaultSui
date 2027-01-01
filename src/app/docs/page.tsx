import type { Metadata } from "next";
import View from "@/views/Docs";

export const metadata: Metadata = { title: "Documentation" };

export default function Page() {
  return <View />;
}
