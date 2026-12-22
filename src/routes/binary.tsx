import { createFileRoute } from "@tanstack/react-router";
import { MarketView } from "@/components/app/MarketView";
import { useIsDesktop } from "@/hooks/use-desktop";

export const Route = createFileRoute("/binary")({
  head: () => ({ meta: [{ title: "Binary Trading · FX SUMMIT" }, { name: "description", content: "Trade binary contracts in the FX SUMMIT market workspace." }] }),
  component: BinaryPage,
});

function BinaryPage() {
  const desktop = useIsDesktop();
  return <MarketView binary desktop={desktop} />;
}
