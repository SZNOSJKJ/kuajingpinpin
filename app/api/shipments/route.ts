import { prisma } from "@/lib/db";
import { handle, ok, parseJson, ApiError } from "@/lib/api";
import { requireRole } from "@/lib/auth";
import { createShipment, createShipmentSchema } from "@/lib/services/shipments";

export const GET = handle(async (req) => {
  const user = await requireRole(["SELLER", "ADMIN"]);
  const url = new URL(req.url);
  const status = url.searchParams.get("status");

  const shipments = await prisma.shipment.findMany({
    where: {
      ...(user.role === "SELLER" ? { userId: user.id } : {}),
      ...(status ? { status: status as "DRAFT" | "PENDING_REVIEW" | "MATCHED" | "LOCKED" | "CLOSED" } : {}),
    },
    orderBy: { createdAt: "desc" },
    include: {
      channel: { include: { forwarder: true, country: true } },
      originCity: true,
      warehouse: true,
      port: true,
      priceList: { select: { id: true, status: true, version: true, parseStatus: true } },
      matchParty: {
        include: {
          match: {
            select: { id: true, code: true, status: true, savingTotal: true, createdAt: true },
          },
        },
      },
    },
  });

  return ok(
    shipments.map((shipment) => ({
      id: shipment.id,
      productName: shipment.productName,
      pieces: shipment.pieces,
      lengthCm: shipment.lengthCm.toFixed(2),
      widthCm: shipment.widthCm.toFixed(2),
      heightCm: shipment.heightCm.toFixed(2),
      grossWeightKg: shipment.grossWeightKg.toFixed(2),
      volumeWeightKg: shipment.volumeWeightKg.toFixed(2),
      chargeableKg: shipment.chargeableKg.toFixed(2),
      originalFreight: shipment.originalFreight.toFixed(2),
      declaredValue: shipment.declaredValue?.toFixed(2) ?? null,
      status: shipment.status,
      departDate: shipment.departDate.toISOString(),
      deadline: shipment.deadline?.toISOString() ?? null,
      createdAt: shipment.createdAt.toISOString(),
      originCity: {
        id: shipment.originCity.id,
        nameCn: shipment.originCity.nameCn,
        province: shipment.originCity.province,
      },
      warehouseCode: shipment.warehouse.code,
      warehouse: {
        id: shipment.warehouse.id,
        code: shipment.warehouse.code,
        name: shipment.warehouse.name,
      },
      port: {
        id: shipment.port.id,
        code: shipment.port.code,
        nameCn: shipment.port.nameCn,
      },
      country: { id: shipment.channel.country.id, nameCn: shipment.channel.country.nameCn },
      channel: {
        id: shipment.channel.id,
        name: shipment.channel.name,
        transitDays: shipment.channel.transitDays,
      },
      forwarder: { id: shipment.channel.forwarder.id, name: shipment.channel.forwarder.name },
      priceList: shipment.priceList,
      match: shipment.matchParty?.match ?? null,
    })),
  );
});

export const POST = handle(async (req) => {
  const user = await requireRole(["SELLER"]);
  const body = createShipmentSchema.parse(await parseJson(req));
  const result = await createShipment(user.id, body);

  return ok(
    {
      id: result.shipment.id,
      status: result.shipment.status,
      chargeableKg: result.shipment.chargeableKg.toFixed(2),
      originalFreight: result.shipment.originalFreight.toFixed(2),
      referenceFreight: result.referenceFreight.toFixed(2),
      cargoType: result.cargoType,
      unitPrice: result.unitPrice.toFixed(2),
      publicView: result.publicView,
      message: "货件已提交，价格表过审后进入拼单广场",
    },
    { status: 201 },
  );
});

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
