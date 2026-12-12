import * as XLSX from "xlsx";
import { prisma } from "../db";
import { ApiError } from "../api";
import { calcChargeable, resolveUnitPrice } from "../pricing";
import {
  createShipment,
  resolveTermsAcceptance,
  TERMS_ERROR_CODE,
  type CreateShipmentInput,
} from "./shipments";

/** 与 public/templates/shipment-import-template.xlsx 的表头保持一致 */
export const IMPORT_HEADERS = [
  "渠道名称",
  "货代收货城市",
  "仓库代码",
  "目的港代码",
  "品名",
  "件数",
  "长(cm)",
  "宽(cm)",
  "高(cm)",
  "毛重(kg)",
  "声明价值(元)",
  "预计开船日期",
  "拼单截止时间",
] as const;

export const MAX_IMPORT_ROWS = 200;

type ImportColumn = (typeof IMPORT_HEADERS)[number];

interface ParsedImportRow {
  /** Excel 行号（含表头，从 1 开始），便于用户定位 */
  rowNumber: number;
  cells: Record<ImportColumn, unknown>;
}

export interface ShipmentImportFailure {
  row: number;
  reason: string;
}

export interface ShipmentImportResult {
  total: number;
  imported: number;
  failed: ShipmentImportFailure[];
}

interface ChannelLookup {
  id: string;
  name: string;
  countryId: string;
  divisor: unknown;
  priceTiers: unknown;
}

interface CityLookup {
  id: string;
  nameCn: string;
  shortName: string;
  province: string;
}

interface WarehouseLookup {
  id: string;
  code: string;
}

interface PortLookup {
  id: string;
  code: string;
  countryId: string;
}

const REGION_SUFFIX = /(壮族自治区|回族自治区|维吾尔自治区|特别行政区|自治区|省|市)$/;

/** 去除空白并统一全角括号，用于表头/文本比较 */
function normalizeText(value: unknown): string {
  return String(value ?? "")
    .replace(/[\u3000\s]+/g, "")
    .replace(/（/g, "(")
    .replace(/）/g, ")")
    .trim();
}

function toText(value: unknown): string {
  return String(value ?? "").trim();
}

function parseImportNumber(value: unknown): number | null {
  if (value === null || value === undefined || value === "") return null;
  const normalized = typeof value === "number" ? value : Number(String(value).replace(/,/g, "").trim());
  return Number.isFinite(normalized) ? normalized : null;
}

/** 支持 Excel 日期序列、Date 对象、YYYY-MM-DD 与 YYYY-MM-DD HH:mm */
function parseImportDate(value: unknown): Date | null {
  if (value === null || value === undefined || value === "") return null;

  if (value instanceof Date) {
    return Number.isNaN(value.getTime()) ? null : value;
  }

  if (typeof value === "number") {
    const parts = XLSX.SSF.parse_date_code(value);
    if (!parts) return null;
    return new Date(
      `${parts.y}-${String(parts.m).padStart(2, "0")}-${String(parts.d).padStart(2, "0")}T${String(
        parts.H,
      ).padStart(2, "0")}:${String(parts.M).padStart(2, "0")}:${String(parts.S).padStart(2, "0")}+08:00`,
    );
  }

  const text = String(value)
    .trim()
    .replace(/[./]/g, "-")
    .replace(/[Tt]/, " ");
  const dateOnly = /^(\d{4})-(\d{1,2})-(\d{1,2})$/.exec(text);
  if (dateOnly) {
    return new Date(
      `${dateOnly[1]}-${dateOnly[2].padStart(2, "0")}-${dateOnly[3].padStart(2, "0")}T00:00:00+08:00`,
    );
  }
  const withTime = /^(\d{4})-(\d{1,2})-(\d{1,2})\s+(\d{1,2}):(\d{1,2})(?::(\d{1,2}))?$/.exec(text);
  if (withTime) {
    return new Date(
      `${withTime[1]}-${withTime[2].padStart(2, "0")}-${withTime[3].padStart(2, "0")}T${withTime[4].padStart(
        2,
        "0",
      )}:${withTime[5].padStart(2, "0")}:${(withTime[6] ?? "0").padStart(2, "0")}+08:00`,
    );
  }
  return null;
}

function mapHeaderRow(row: unknown[]): Map<ImportColumn, number> {
  const indexByHeader = new Map<string, number>();
  row.forEach((cell, index) => {
    const header = normalizeText(cell);
    if (header) indexByHeader.set(header, index);
  });
  const result = new Map<ImportColumn, number>();
  for (const header of IMPORT_HEADERS) {
    const index = indexByHeader.get(normalizeText(header));
    if (index !== undefined) result.set(header, index);
  }
  return result;
}

function isBlankRow(row: unknown[] | undefined): boolean {
  return !row || row.every((cell) => normalizeText(cell) === "");
}

/**
 * 解析上传的 xlsx / xls / csv，返回去掉表头后的数据行。
 * 自动在工作簿中查找含「渠道名称」表头的工作表，兼容模板的「填写说明」页。
 */
function readWorkbook(buffer: Buffer): XLSX.WorkBook {
  const isZip = buffer.length > 4 && buffer[0] === 0x50 && buffer[1] === 0x4b;
  const isOle =
    buffer.length > 8 && buffer[0] === 0xd0 && buffer[1] === 0xcf && buffer[2] === 0x11 && buffer[3] === 0xe0;
  if (isZip || isOle) {
    return XLSX.read(buffer, { type: "buffer", cellDates: true });
  }

  // CSV 文本：优先按 UTF-8 解码（兼容无 BOM），中文乱码时回退 GBK
  let text = new TextDecoder("utf-8").decode(buffer);
  if (text.includes("\uFFFD")) {
    try {
      text = new TextDecoder("gbk").decode(buffer);
    } catch {
      // 保留 UTF-8 结果
    }
  }
  return XLSX.read(text.replace(/^\uFEFF/, ""), { type: "string", cellDates: true });
}

export function parseShipmentImportFile(buffer: Buffer): ParsedImportRow[] {
  let workbook: XLSX.WorkBook;
  try {
    workbook = readWorkbook(buffer);
  } catch {
    throw new ApiError(422, "IMPORT_FILE_INVALID", "无法解析文件，请使用导入模板（xlsx / xls / csv）");
  }

  for (const sheetName of workbook.SheetNames) {
    const sheet = workbook.Sheets[sheetName];
    if (!sheet) continue;
    const matrix = XLSX.utils.sheet_to_json<unknown[]>(sheet, { header: 1, raw: true, defval: "" });
    const headerRowIndex = matrix.findIndex((row) => {
      const headers = new Set(row.map((cell) => normalizeText(cell)));
      return headers.has("渠道名称") && headers.has("仓库代码") && headers.has("品名");
    });
    if (headerRowIndex < 0) continue;

    const columnIndex = mapHeaderRow(matrix[headerRowIndex] ?? []);
    const missing = IMPORT_HEADERS.filter((header) => !columnIndex.has(header));
    if (missing.length > 0) {
      throw new ApiError(422, "IMPORT_TEMPLATE_MISMATCH", `模板缺少列：${missing.join("、")}`, { missing });
    }

    const rows: ParsedImportRow[] = [];
    for (let index = headerRowIndex + 1; index < matrix.length; index += 1) {
      const row = matrix[index];
      if (isBlankRow(row)) continue;
      const cells = {} as Record<ImportColumn, unknown>;
      for (const header of IMPORT_HEADERS) {
        cells[header] = row?.[columnIndex.get(header)!] ?? "";
      }
      rows.push({ rowNumber: index + 1, cells });
    }

    if (rows.length === 0) {
      throw new ApiError(422, "IMPORT_EMPTY", "文件中没有可导入的数据行，请先填写模板");
    }
    if (rows.length > MAX_IMPORT_ROWS) {
      throw new ApiError(
        422,
        "IMPORT_ROW_LIMIT",
        `单次最多导入 ${MAX_IMPORT_ROWS} 行，当前 ${rows.length} 行，请拆分文件后重试`,
      );
    }
    return rows;
  }

  throw new ApiError(422, "IMPORT_TEMPLATE_MISMATCH", "未找到导入模板表头，请下载最新模板填写后再上传");
}

function splitCity(raw: string): { province: string; city: string } {
  const compact = raw.replace(/\s+/g, "");
  const parts = compact.split(/[·・•/／]/).filter(Boolean);
  if (parts.length >= 2) return { province: parts[0], city: parts[1] };
  return { province: "", city: parts[0] ?? "" };
}

function bareRegion(value: string): string {
  return value.replace(REGION_SUFFIX, "");
}

function buildRowInput(params: {
  row: ParsedImportRow;
  channels: Map<string, ChannelLookup[]>;
  cities: CityLookup[];
  warehouses: Map<string, WarehouseLookup>;
  ports: PortLookup[];
  priceListByChannel: Map<string, string>;
}): CreateShipmentInput {
  const { cells, rowNumber } = params.row;
  const rowError = (message: string, code = "IMPORT_ROW_INVALID") =>
    new ApiError(422, code, message, { row: rowNumber });

  const channelName = toText(cells["渠道名称"]);
  if (!channelName) throw rowError("渠道名称不能为空");
  const matchedChannels = params.channels.get(channelName) ?? [];
  if (matchedChannels.length === 0) throw rowError(`渠道「${channelName}」不存在或已下线`);
  if (matchedChannels.length > 1) throw rowError(`渠道「${channelName}」存在多个同名渠道，请联系客服确认`);
  const channel = matchedChannels[0];

  const cityRaw = toText(cells["货代收货城市"]);
  if (!cityRaw) throw rowError("货代收货城市不能为空");
  const { province, city: cityName } = splitCity(cityRaw);
  const matchedCity = params.cities.find(
    (city) =>
      (!province || bareRegion(city.province) === bareRegion(province)) &&
      (city.nameCn === cityName || city.shortName === cityName),
  );
  if (!matchedCity) throw rowError(`货代收货城市「${cityRaw}」不存在或已停用，请按「省·市」填写`);

  const warehouseCode = toText(cells["仓库代码"]).toUpperCase();
  if (!warehouseCode) throw rowError("仓库代码不能为空");
  const matchedWarehouse = params.warehouses.get(warehouseCode);
  if (!matchedWarehouse) throw rowError(`仓库代码「${warehouseCode}」不存在或已停用，请联系客服`);

  const portCode = toText(cells["目的港代码"]).toUpperCase();
  if (!portCode) throw rowError("目的港代码不能为空");
  const matchedPort = params.ports.find(
    (port) => port.countryId === channel.countryId && port.code.toUpperCase() === portCode,
  );
  if (!matchedPort) throw rowError(`目的港代码「${portCode}」不属于该渠道目的国，请核对`);

  const productName = toText(cells["品名"]);
  if (productName.length < 2) throw rowError("品名至少 2 个字符");

  const pieces = parseImportNumber(cells["件数"]);
  if (pieces === null) throw rowError("件数必须是数字");
  const lengthCm = parseImportNumber(cells["长(cm)"]);
  const widthCm = parseImportNumber(cells["宽(cm)"]);
  const heightCm = parseImportNumber(cells["高(cm)"]);
  if (lengthCm === null || widthCm === null || heightCm === null) {
    throw rowError("长、宽、高必须是数字");
  }
  const grossWeightKg = parseImportNumber(cells["毛重(kg)"]);
  if (grossWeightKg === null) throw rowError("毛重必须是数字");

  let declaredValue: number | undefined;
  const declaredRaw = cells["声明价值(元)"];
  if (toText(declaredRaw) !== "") {
    const parsed = parseImportNumber(declaredRaw);
    if (parsed === null) throw rowError("声明价值必须是数字");
    if (parsed <= 0) throw rowError("声明价值必须大于 0");
    declaredValue = parsed;
  }

  const departDate = parseImportDate(cells["预计开船日期"]);
  if (!departDate) throw rowError("预计开船日期格式不正确，应为 YYYY-MM-DD");

  let deadline: Date | undefined;
  if (toText(cells["拼单截止时间"]) !== "") {
    const parsed = parseImportDate(cells["拼单截止时间"]);
    if (!parsed) throw rowError("拼单截止时间格式不正确，应为 YYYY-MM-DD HH:mm");
    deadline = parsed;
  }

  const priceListId = params.priceListByChannel.get(channel.id);
  if (!priceListId) {
    throw rowError(`渠道「${channel.name}」暂无你上传且审核通过的价格表，请先上传价格表并等待审核`);
  }

  const chargeable = calcChargeable({
    pieces,
    lengthCm,
    widthCm,
    heightCm,
    grossWeightKg,
    divisor: channel.divisor as string | number,
  });
  const unitPrice = resolveUnitPrice(channel.priceTiers, chargeable.chargeableKg);
  if (!unitPrice) {
    throw rowError(`渠道「${channel.name}」价格表缺少对应重量档位单价，暂不可发布`);
  }
  const originalFreight = Number(chargeable.chargeableKg.times(unitPrice).toFixed(2));
  if (!(originalFreight > 0)) throw rowError("按价格表计算的运费为 0，请检查尺寸与重量");

  return {
    channelId: channel.id,
    originCityId: matchedCity.id,
    warehouseId: matchedWarehouse.id,
    portId: matchedPort.id,
    productName,
    pieces,
    lengthCm,
    widthCm,
    heightCm,
    grossWeightKg,
    originalFreight,
    declaredValue,
    departDate,
    deadline,
    priceListId,
  };
}

/**
 * 批量导入货件：逐行独立校验与发布，单行失败不影响其他行。
 * 运费由平台按渠道价格表与计费重自动计算（模板不提供原运费列）。
 */
export async function importShipmentsForSeller(params: {
  userId: string;
  buffer: Buffer;
  termsAccepted?: boolean;
}): Promise<ShipmentImportResult> {
  const rows = parseShipmentImportFile(params.buffer);

  const priorShipments = await prisma.shipment.count({ where: { userId: params.userId } });
  const terms = resolveTermsAcceptance(priorShipments, params.termsAccepted);
  if (terms.shouldRequireCheck) {
    throw new ApiError(422, TERMS_ERROR_CODE, "首次发布需确认发布免责声明");
  }

  const [channelRows, cityRows, warehouseRows, portRows, priceListRows] = await Promise.all([
    prisma.channel.findMany({
      where: { active: true },
      select: { id: true, name: true, countryId: true, divisor: true, priceTiers: true },
    }),
    prisma.originCity.findMany({
      where: { active: true },
      select: { id: true, nameCn: true, shortName: true, province: true },
    }),
    prisma.warehouse.findMany({
      where: { active: true },
      select: { id: true, code: true },
    }),
    prisma.port.findMany({
      where: { active: true },
      select: { id: true, code: true, countryId: true },
    }),
    prisma.priceList.findMany({
      where: { status: "APPROVED", uploadedBy: params.userId },
      orderBy: { createdAt: "desc" },
      select: { id: true, channelId: true },
    }),
  ]);

  const channelByName = new Map<string, ChannelLookup[]>();
  for (const channel of channelRows) {
    const key = channel.name.trim();
    const list = channelByName.get(key) ?? [];
    list.push(channel);
    channelByName.set(key, list);
  }

  const warehouseByCode = new Map(warehouseRows.map((warehouse) => [warehouse.code.toUpperCase(), warehouse]));

  const priceListByChannel = new Map<string, string>();
  for (const priceList of priceListRows) {
    if (!priceList.channelId || priceListByChannel.has(priceList.channelId)) continue;
    priceListByChannel.set(priceList.channelId, priceList.id);
  }

  let imported = 0;
  const failed: ShipmentImportFailure[] = [];

  for (const row of rows) {
    try {
      const input = buildRowInput({
        row,
        channels: channelByName,
        cities: cityRows,
        warehouses: warehouseByCode,
        ports: portRows,
        priceListByChannel,
      });
      await createShipment(params.userId, { ...input, termsAccepted: params.termsAccepted });
      imported += 1;
    } catch (error) {
      if (error instanceof ApiError) {
        failed.push({ row: row.rowNumber, reason: error.message });
      } else {
        console.error("[shipments-import] row failed", row.rowNumber, error instanceof Error ? error.message : error);
        failed.push({ row: row.rowNumber, reason: "导入失败，请稍后重试" });
      }
    }
  }

  return { total: rows.length, imported, failed };
}
