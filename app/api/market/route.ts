import { prisma } from "@/lib/db";
import { handle, ok, ApiError } from "@/lib/api";
import { requireRole } from "@/lib/auth";
import { searchMarket } from "@/lib/services/market";

export const GET = handle(async (req) => {
  const user = await requireRole(["SELLER"]);
  const url = new URL(req.url);

  const myShipmentId = url.searchParams.get("myShipmentId");
  if (myShipmentId) {
    const owned = await prisma.shipment.findUnique({
      where: { id: myShipmentId },
      select: { userId: true },
    });
    if (!owned || owned.userId !== user.id) {
      throw new ApiError(403, "NOT_OWNER", "只能使用自己的货件计算预估节约");
    }
  }

  const result = await searchMarket({
    userId: user.id,
    myShipmentId,
    countryId: url.searchParams.get("countryId"),
    originCityId: url.searchParams.get("originCityId"),
    forwarderId: url.searchParams.get("forwarderId"),
    channelId: url.searchParams.get("channelId"),
    warehouseId: url.searchParams.get("warehouseId"),
    portId: url.searchParams.get("portId"),
    city: url.searchParams.get("city"),
    deadlineWithinDays: url.searchParams.get("deadlineWithinDays")
      ? Number(url.searchParams.get("deadlineWithinDays"))
      : null,
    departFrom: url.searchParams.get("departFrom") ? new Date(url.searchParams.get("departFrom")!) : null,
    departTo: url.searchParams.get("departTo") ? new Date(url.searchParams.get("departTo")!) : null,
    q: url.searchParams.get("q"),
    laneMatchedOnly: url.searchParams.get("laneMatchedOnly") === "1",
    usLocalTruckOnly: url.searchParams.get("usLocalTruck") === "1",
    amazonWarehouseOnly: url.searchParams.get("amazonWarehouseOnly") === "1",
    expressFirstMileOnly: url.searchParams.get("expressFirstMile") === "1",
    page: Number(url.searchParams.get("page") ?? 1),
    pageSize: Number(url.searchParams.get("pageSize") ?? 12),
  });

  return ok(result);
});

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
