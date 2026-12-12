"use client";

import { MarketBoard } from "@/components/market/market-board";

export default function MarketNoForwarderPage() {
  return <MarketBoard allowForwarder={false} />;
}
