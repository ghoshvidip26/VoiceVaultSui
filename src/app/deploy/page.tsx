import type { Metadata } from "next";
import View from "@/views/Deploy";

export const metadata: Metadata = { title: "Deploy Agent" };

export default function Page() {
  return <View />;
}
