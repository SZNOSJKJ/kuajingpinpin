import { Prisma } from "@prisma/client";
import { prisma } from "../../lib/db";
import mockData from "./payment-flow.mock.json";

type MockFile = {
  base: {
    country: Prisma.CountryUncheckedCreateInput;
    originCity: Prisma.OriginCityUncheckedCreateInput;
    warehouse: Prisma.WarehouseUncheckedCreateInput;
    port: Prisma.PortUncheckedCreateInput;
    forwarder: Prisma.ForwarderUncheckedCreateInput;
    channel: Prisma.ChannelUncheckedCreateInput;
    priceList: Prisma.PriceListUncheckedCreateInput;
  };
  users: Record<"sellerA" | "sellerB" | "admin", Prisma.UserUncheckedCreateInput>;
  shipments: Prisma.ShipmentUncheckedCreateInput[];
  match: Prisma.MatchUncheckedCreateInput;
  parties: Prisma.MatchPartyUncheckedCreateInput[];
  payments: Prisma.PaymentUncheckedCreateInput[];
  relation: Prisma.InviteRelationUncheckedCreateInput;
};

const MOCK_FILE = mockData as unknown as MockFile;

export interface PaymentFlowFixture {
  prefix: string;
  createdAt: Date;
  matchId: string;
  matchCode: string;
  paymentIds: string[];
  platformAId: string;
  platformBId: string;
  sellerA: { id: string; email: string };
  sellerB: { id: string; email: string };
  admin: { id: string; email: string };
  shipmentAId: string;
  shipmentBId: string;
  relationId: string;
  base: {
    countryId: string;
    originCityId: string;
    warehouseId: string;
    portId: string;
    forwarderId: string;
    channelId: string;
    priceListId: string;
  };
}

export interface PaymentFlowFixtureHandle extends PaymentFlowFixture {
  reset: () => Promise<void>;
  cleanup: () => Promise<void>;
}

type PartialFixture = Omit<Partial<PaymentFlowFixture>, "base"> & {
  base?: Partial<PaymentFlowFixture["base"]>;
};

/** 将 JSON 中的 {{placeholder}} 替换为本次运行的实际值 */
function interpolate<T>(value: T, context: Record<string, string>): T {
  if (typeof value === "string") {
    return value.replace(/\{\{(\w+)\}\}/g, (_, key: string) => context[key] ?? "") as T;
  }
  if (Array.isArray(value)) {
    return value.map((item) => interpolate(item, context)) as T;
  }
  if (value && typeof value === "object") {
    return Object.fromEntries(
      Object.entries(value as Record<string, unknown>).map(([key, item]) => [
        key,
        interpolate(item, context),
      ]),
    ) as T;
  }
  return value;
}

async function removeFixture(state: PartialFixture) {
  const userIds = [state.sellerA?.id, state.sellerB?.id, state.admin?.id].filter(
    (id): id is string => Boolean(id),
  );
  const paymentIds = state.paymentIds ?? [];
  const createdAt = state.createdAt;

  if (state.matchId || paymentIds.length || userIds.length || createdAt) {
    await prisma.auditLog.deleteMany({
      where: {
        OR: [
          ...(state.matchId ? [{ targetId: state.matchId }] : []),
          ...(paymentIds.length ? [{ targetId: { in: paymentIds } }] : []),
          ...(userIds.length ? [{ actorId: { in: userIds } }] : []),
          ...(createdAt ? [{ targetType: "Coupon", createdAt: { gte: createdAt } }] : []),
        ],
      },
    });
  }

  if (userIds.length || state.relationId) {
    await prisma.coupon.deleteMany({
      where: {
        OR: [
          ...(userIds.length ? [{ userId: { in: userIds } }] : []),
          ...(state.relationId ? [{ inviteRelationId: state.relationId }] : []),
        ],
      },
    });
  }
  if (state.relationId) {
    await prisma.inviteRelation.deleteMany({ where: { id: state.relationId } });
  }
  if (state.matchId) {
    await prisma.payment.deleteMany({ where: { matchId: state.matchId } });
    await prisma.matchParty.deleteMany({ where: { matchId: state.matchId } });
    await prisma.match.deleteMany({ where: { id: state.matchId } });
  }

  const shipmentIds = [state.shipmentAId, state.shipmentBId].filter(
    (id): id is string => Boolean(id),
  );
  if (shipmentIds.length) {
    await prisma.shipment.deleteMany({ where: { id: { in: shipmentIds } } });
  }

  const base = state.base ?? {};
  if (base.priceListId) await prisma.priceList.deleteMany({ where: { id: base.priceListId } });
  if (base.channelId) await prisma.channel.deleteMany({ where: { id: base.channelId } });
  if (base.forwarderId) await prisma.forwarder.deleteMany({ where: { id: base.forwarderId } });
  if (base.portId) await prisma.port.deleteMany({ where: { id: base.portId } });
  if (base.warehouseId) await prisma.warehouse.deleteMany({ where: { id: base.warehouseId } });
  if (base.originCityId) await prisma.originCity.deleteMany({ where: { id: base.originCityId } });
  if (base.countryId) await prisma.country.deleteMany({ where: { id: base.countryId } });
  if (userIds.length) {
    await prisma.user.deleteMany({ where: { id: { in: userIds } } });
  }
}

/**
 * 从静态 JSON 模板创建一套隔离的支付流转测试数据：
 * 2 个卖家、1 个管理员、2 个货件、1 个已成立拼单、4 笔待支付单、1 条邀请关系。
 */
export async function createPaymentFlowFixture(options?: {
  prefix?: string;
}): Promise<PaymentFlowFixtureHandle> {
  const prefix = options?.prefix ?? "IT";
  const suffix = `${prefix}${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`.toUpperCase();
  const now = new Date();
  const data = interpolate(MOCK_FILE, {
    prefix,
    suffix,
    suffixLower: suffix.toLowerCase(),
    now: now.toISOString(),
    deadline1h: new Date(now.getTime() + 60 * 60 * 1000).toISOString(),
    deadline24h: new Date(now.getTime() + 24 * 60 * 60 * 1000).toISOString(),
    departDate: new Date(now.getTime() + 7 * 24 * 60 * 60 * 1000).toISOString(),
  });
  const state: PartialFixture = { prefix, createdAt: now, paymentIds: [], base: {} };

  try {
    await prisma.country.create({ data: data.base.country });
    state.base!.countryId = data.base.country.id as string;

    await Promise.all([
      prisma.originCity.create({ data: data.base.originCity }),
      prisma.warehouse.create({ data: data.base.warehouse }),
      prisma.forwarder.create({ data: data.base.forwarder }),
    ]);
    state.base!.originCityId = data.base.originCity.id as string;
    state.base!.warehouseId = data.base.warehouse.id as string;
    state.base!.forwarderId = data.base.forwarder.id as string;

    await Promise.all([
      prisma.port.create({ data: data.base.port }),
      prisma.channel.create({ data: data.base.channel }),
    ]);
    state.base!.portId = data.base.port.id as string;
    state.base!.channelId = data.base.channel.id as string;

    await prisma.priceList.create({ data: data.base.priceList });
    state.base!.priceListId = data.base.priceList.id as string;

    const [sellerA, sellerB, admin] = await Promise.all([
      prisma.user.create({ data: data.users.sellerA }),
      prisma.user.create({ data: data.users.sellerB }),
      prisma.user.create({ data: data.users.admin }),
    ]);
    state.sellerA = { id: sellerA.id, email: sellerA.email };
    state.sellerB = { id: sellerB.id, email: sellerB.email };
    state.admin = { id: admin.id, email: admin.email };

    await Promise.all(data.shipments.map((shipment) => prisma.shipment.create({ data: shipment })));
    state.shipmentAId = data.shipments[0].id as string;
    state.shipmentBId = data.shipments[1].id as string;

    const match = await prisma.match.create({ data: data.match });
    state.matchId = match.id;
    state.matchCode = match.code;

    await prisma.matchParty.createMany({ data: data.parties });

    const payments = await Promise.all(
      data.payments.map((payment) => prisma.payment.create({ data: payment })),
    );
    state.paymentIds = payments.map((payment) => payment.id);
    state.platformAId = payments.find(
      (payment) => payment.userId === sellerA.id && payment.type === "PLATFORM_FEE",
    )!.id;
    state.platformBId = payments.find(
      (payment) => payment.userId === sellerB.id && payment.type === "PLATFORM_FEE",
    )!.id;

    const relation = await prisma.inviteRelation.create({ data: data.relation });
    state.relationId = relation.id;

    const fixture = state as PaymentFlowFixture;
    return {
      ...fixture,
      reset: () => resetPaymentFlowFixture(fixture),
      cleanup: () => cleanupPaymentFlowFixture(fixture),
    };
  } catch (error) {
    await removeFixture(state);
    throw error;
  }
}

/** 按夹具信息清理整套数据（可用于独立 Mock 脚本的清理模式） */
export async function cleanupPaymentFlowFixture(fixture: PaymentFlowFixture) {
  await removeFixture(fixture);
}

/** 将拼单与支付单恢复到初始状态，供每个用例独立运行 */
export async function resetPaymentFlowFixture(fixture: PaymentFlowFixture) {
  await prisma.match.update({
    where: { id: fixture.matchId },
    data: {
      status: "FEE_PENDING",
      paymentDeadline: new Date(Date.now() + 60 * 60 * 1000),
      arrivedAt: null,
    },
  });
  await prisma.payment.updateMany({
    where: { matchId: fixture.matchId },
    data: {
      status: "UNPAID",
      rejectReason: null,
      proofUrl: null,
      bankRef: null,
      submittedAt: null,
      confirmedBy: null,
      confirmedAt: null,
      paidAt: null,
      channelRef: null,
      refundedAt: null,
      refundedBy: null,
    },
  });
  await prisma.shipment.updateMany({
    where: { id: { in: [fixture.shipmentAId, fixture.shipmentBId] } },
    data: { status: "MATCHED" },
  });
  await prisma.coupon.deleteMany({
    where: { userId: { in: [fixture.sellerA.id, fixture.sellerB.id] } },
  });
  await prisma.inviteRelation.update({
    where: { id: fixture.relationId },
    data: { qualifiedAt: null, qualifiedMatchId: null },
  });
  await prisma.auditLog.deleteMany({
    where: {
      OR: [
        { targetId: fixture.matchId },
        { targetId: { in: fixture.paymentIds } },
        { actorId: { in: [fixture.sellerA.id, fixture.sellerB.id, fixture.admin.id] } },
        { targetType: "Coupon", createdAt: { gte: fixture.createdAt } },
      ],
    },
  });
}
