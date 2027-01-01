import type { Metadata } from "next";
import View from "@/views/Dashboard";

export const metadata: Metadata = { title: "Creator Dashboard" };

export default function Page() {
  return <View />;
}
