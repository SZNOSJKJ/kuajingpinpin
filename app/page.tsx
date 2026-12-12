import Link from "next/link";
import { redirect } from "next/navigation";
import { getSessionUser } from "@/lib/auth";
import { Button } from "@/components/ui/button";

export default async function HomePage() {
  const user = await getSessionUser();

  if (user) {
    if (user.role === "ADMIN") redirect("/admin");
    if (user.role === "CS") redirect("/cs");
    redirect("/shipments");
  }

  const features = [
    {
      title: "同渠道拼单",
      body: "仅允许同货代渠道、同目的国、同起运城市的货件拼单，合并计费重后按 MAX(Σ实重, Σ体积重) 计费。",
    },
    {
      title: "节约透明",
      body: "节约额 S = 计费重节约 × 渠道单价，平台服务费固定 30%，剩余 70% 由双方各得一半。",
    },
    {
      title: "拼成立即投保",
      body: "拼单成立即自动生成保单，保障覆盖全程，保单原件支持在线下载。",
    },
    {
      title: "全程轨迹",
      body: "货代节点统一归一为 7 个标准节点，乱序事件不覆盖最新状态，到港自动解锁提货。",
    },
  ];

  return (
    <div>
      <section className="border-b bg-gradient-to-b from-secondary/60 to-background">
        <div className="container py-20 text-center">
          <p className="text-sm font-medium text-primary">跨境物流拼单平台</p>
          <h1 className="mx-auto mt-4 max-w-3xl text-4xl font-bold tracking-tight sm:text-5xl">
            同一个渠道，拼一票更省
          </h1>
          <p className="mx-auto mt-4 max-w-2xl text-muted-foreground">
            发布货件、匹配同线路卖家、双方确认即成单。合并计费重降低运费，平台只收 30% 节约额作为服务费。
          </p>
          <div className="mt-8 flex justify-center gap-3">
            <Button size="lg" asChild>
              <Link href="/register">免费注册卖家</Link>
            </Button>
            <Button size="lg" variant="outline" asChild>
              <Link href="/login">登录</Link>
            </Button>
          </div>
        </div>
      </section>

      <section className="container grid gap-4 py-14 sm:grid-cols-2">
        {features.map((feature) => (
          <div key={feature.title} className="rounded-xl border p-6">
            <h2 className="text-base font-semibold">{feature.title}</h2>
            <p className="mt-2 text-sm leading-relaxed text-muted-foreground">{feature.body}</p>
          </div>
        ))}
      </section>
    </div>
  );
}
