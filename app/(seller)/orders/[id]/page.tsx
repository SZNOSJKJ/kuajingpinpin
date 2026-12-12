import { MatchDetail } from "./match-detail";

export default function OrderDetailPage({ params }: { params: { id: string } }) {
  return <MatchDetail matchId={params.id} />;
}
