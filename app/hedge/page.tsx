import type { Metadata } from "next";
import Hedge from "@/components/Hedge";

export const metadata: Metadata = {
  title: "Hedge finder",
  description: "Football moneylines across the books: the best price on each side, when covering both sides pays, how to split stakes, and the model's surest picks.",
};

export default function HedgePage() {
  return <Hedge />;
}
