import { normalizeText } from "../sensitive";

export interface ShipmentParseContext {
  cities: { id: string; nameCn: string; shortName: string; province: string; pinyin: string }[];
  channels: { id: string; name: string; countryId: string; countryName: string; forwarderName: string }[];
  ports: { id: string; countryId: string; code: string; nameCn: string; nameEn: string }[];
  warehouses: { id: string; code: string; name: string }[];
}

export interface ShipmentRecognizedFields {
  productName: string | null;
  pieces: number | null;
  lengthCm: number | null;
  widthCm: number | null;
  heightCm: number | null;
  grossWeightKg: number | null;
  originalFreight: number | null;
  declaredValue: number | null;
  departDate: string | null;
  deadline: string | null;
}

export interface ShipmentRecognizedMatches {
  originCity: { id: string; nameCn: string; province: string } | null;
  channel: { id: string; name: string; countryId: string } | null;
  warehouse: { id: string; code: string } | null;
  port: { id: string; code: string; nameCn: string; countryId: string } | null;
}

export interface ShipmentRecognitionResult {
  fields: ShipmentRecognizedFields;
  matches: ShipmentRecognizedMatches;
  /** 已识别字段的中文名，便于前端提示 */
  recognizedFields: string[];
  /** 仍缺失的必填字段中文名 */
  missingFields: string[];
  warnings: string[];
  /** 从文件中读到的原始文本，便于人工核对 */
  rawTexts: {
    originCity: string | null;
    channel: string | null;
    country: string | null;
    warehouse: string | null;
    port: string | null;
  };
}

type ColumnKind =
  | "productName"
  | "pieces"
  | "grossWeightKg"
  | "dimensions"
  | "lengthCm"
  | "widthCm"
  | "heightCm"
  | "originalFreight"
  | "declaredValue"
  | "departDate"
  | "deadline"
  | "originCity"
  | "channel"
  | "country"
  | "warehouse"
  | "port";

const FIELD_LABELS: Record<keyof ShipmentRecognizedFields, string> = {
  productName: "品名",
  pieces: "件数",
  lengthCm: "长",
  widthCm: "宽",
  heightCm: "高",
  grossWeightKg: "毛重",
  originalFreight: "原运费",
  declaredValue: "申报货值",
  departDate: "计划发运日期",
  deadline: "最晚派送日期",
};

const REQUIRED_FIELDS: (keyof ShipmentRecognizedFields)[] = [
  "productName",
  "pieces",
  "lengthCm",
  "widthCm",
  "heightCm",
  "grossWeightKg",
  "originalFreight",
  "departDate",
];

const COLUMN_RULES: { kind: ColumnKind; test: RegExp }[] = [
  { kind: "productName", test: /品名|货物名称|商品名称|产品名称|product\s*name|description|goods/i },
  { kind: "pieces", test: /件数|箱数|总箱数|总件数|pieces|cartons?|ctns?|pcs|qty|quantity/i },
  { kind: "grossWeightKg", test: /毛重|总毛重|整票实重|实重|gross|g\.?\s*w\.?/i },
  { kind: "dimensions", test: /尺寸|长宽高|dimension|size|规格/i },
  { kind: "lengthCm", test: /^长(?:度)?(?:[（(]?cm[)）]?)?$/i },
  { kind: "widthCm", test: /^宽(?:度)?(?:[（(]?cm[)）]?)?$/i },
  { kind: "heightCm", test: /^高(?:度)?(?:[（(]?cm[)）]?)?$/i },
  { kind: "originalFreight", test: /原运费|运费|freight|shipping\s*cost/i },
  { kind: "declaredValue", test: /申报货值|货值|declared|invoice\s*value/i },
  { kind: "departDate", test: /发运日期|出运日期|计划发运|预计出运|depart|etd/i },
  { kind: "deadline", test: /最晚派送|截止|deadline|latest/i },
  { kind: "originCity", test: /起运城市|起运地|发货地|发货城市|origin/i },
  { kind: "channel", test: /货代渠道|渠道|channel/i },
  { kind: "country", test: /目的国|国家|country/i },
  { kind: "warehouse", test: /仓库|warehouse/i },
  { kind: "port", test: /目的港|港口|port/i },
];

/** 表头/标签专用：去掉空格与冒号后再匹配 */
function classifyLabel(raw: string): ColumnKind | null {
  const text = raw.replace(/[\s:：]/g, "");
  if (text === "" || text.length > 16) return null;
  for (const rule of COLUMN_RULES) {
    if (rule.test.test(text)) return rule.kind;
  }
  return null;
}

function classifyHeader(raw: string): ColumnKind | null {
  const text = raw.replace(/\s+/g, "");
  if (text === "") return null;
  for (const rule of COLUMN_RULES) {
    if (rule.test.test(text)) return rule.kind;
  }
  return null;
}

/** 兼容逗号/制表符/分号分隔，并简单处理双引号包裹 */
function splitCells(line: string): string[] {
  const cells: string[] = [];
  let current = "";
  let quoted = false;
  for (let i = 0; i < line.length; i += 1) {
    const char = line[i];
    if (char === '"') {
      if (quoted && line[i + 1] === '"') {
        current += '"';
        i += 1;
      } else {
        quoted = !quoted;
      }
      continue;
    }
    if (!quoted && (char === "," || char === "\t" || char === ";" || char === "，")) {
      cells.push(current.trim());
      current = "";
      continue;
    }
    current += char;
  }
  cells.push(current.trim());
  return cells;
}

// 用于拆分「一行内多个 标签:值」的 OCR 结果（如：起运城市:深圳目的港:洛杉矶）
const LABEL_TOKENS = [
  "起运城市",
  "发货城市",
  "起运地",
  "发货地",
  "货代渠道",
  "渠道",
  "目的国",
  "目的港",
  "仓库代码",
  "仓库",
  "计划发运日期",
  "预计出运日期",
  "发运日期",
  "出运日期",
  "最晚派送日期",
  "最晚派送",
  "截止日期",
  "申报货值",
  "原运费",
  "运费",
  "货物名称",
  "商品名称",
  "产品名称",
  "品名",
  "总件数",
  "总箱数",
  "件数",
  "箱数",
  "总毛重",
  "毛重",
  "外箱尺寸",
  "长宽高",
  "尺寸",
].sort((a, b) => b.length - a.length);

function parseInlinePairs(line: string): { kind: ColumnKind; value: string }[] {
  const hits: { index: number; label: string; kind: ColumnKind }[] = [];
  for (const token of LABEL_TOKENS) {
    let from = 0;
    while (from < line.length) {
      const index = line.indexOf(token, from);
      if (index === -1) break;
      const kind = classifyLabel(token);
      if (kind) hits.push({ index, label: token, kind });
      from = index + token.length;
    }
  }
  hits.sort((a, b) => a.index - b.index || b.label.length - a.label.length);

  const filtered: typeof hits = [];
  for (const hit of hits) {
    const previous = filtered[filtered.length - 1];
    if (previous && hit.index < previous.index + previous.label.length) continue;
    filtered.push(hit);
  }

  const pairs: { kind: ColumnKind; value: string }[] = [];
  filtered.forEach((hit, index) => {
    const start = hit.index + hit.label.length;
    const end = index + 1 < filtered.length ? filtered[index + 1].index : line.length;
    const value = line
      .slice(start, end)
      .replace(/^[\s:：]+/, "")
      .trim();
    if (value !== "") pairs.push({ kind: hit.kind, value });
  });
  return pairs;
}

const INLINE_RULES: { kind: ColumnKind; pattern: RegExp }[] = [
  { kind: "pieces", pattern: /(?:件数|总件数|箱数|pieces|cartons?|ctns?|pcs)[^\d\n]{0,6}(\d{1,4})/i },
  {
    kind: "grossWeightKg",
    pattern: /(?:毛重|总毛重|整票实重|实重|gross\s*weight|g\.?\s*w\.?)[^\d\n]{0,6}([\d.,]+)\s*(?:kg|公斤|千克)?/i,
  },
  {
    kind: "dimensions",
    pattern: /(?:尺寸|外箱尺寸|长宽高|dimensions?|size)[^\d\n]{0,6}(\d+(?:\.\d+)?\s*[x×*]\s*\d+(?:\.\d+)?\s*[x×*]\s*\d+(?:\.\d+)?)/i,
  },
  { kind: "originalFreight", pattern: /(?:原运费|运费|freight)[^\d\n]{0,6}([\d.,]+)/i },
  { kind: "declaredValue", pattern: /(?:申报货值|货值|declared\s*value)[^\d\n]{0,6}([\d.,]+)/i },
  {
    kind: "departDate",
    pattern: /(?:计划发运日期|发运日期|出运日期|预计出运(?:日期)?|depart(?:ure)?\s*date|etd)[^\d\n]{0,6}(\d{4}[-/.]\d{1,2}[-/.]\d{1,2})/i,
  },
  {
    kind: "deadline",
    pattern: /(?:最晚派送日期|最晚派送|截止日期|deadline)[^\d\n]{0,6}(\d{4}[-/.]\d{1,2}[-/.]\d{1,2})/i,
  },
];

/** 从「表头 + 数据行」式表格中取第一行数据 */
function parseTable(lines: string[]): Partial<Record<ColumnKind, string>> {
  for (let i = 0; i < lines.length; i += 1) {
    const headerCells = splitCells(lines[i]);
    if (headerCells.length < 3) continue;
    const kinds = headerCells.map((cell) => classifyHeader(cell));
    if (kinds.filter(Boolean).length < 3) continue;

    for (let j = i + 1; j < lines.length; j += 1) {
      const dataCells = splitCells(lines[j]);
      if (dataCells.every((cell) => cell === "")) continue;
      const values: Partial<Record<ColumnKind, string>> = {};
      kinds.forEach((kind, index) => {
        if (kind && dataCells[index]) values[kind] = dataCells[index];
      });
      if (Object.keys(values).length > 0) return values;
      break;
    }
  }
  return {};
}

/** 从「标签: 值」或「标签,值」式文本中取字段 */
function parseLabelledRows(lines: string[]): Partial<Record<ColumnKind, string>> {
  const values: Partial<Record<ColumnKind, string>> = {};
  const put = (kind: ColumnKind, raw: string) => {
    if (values[kind] === undefined && raw.trim() !== "") values[kind] = raw.trim();
  };

  for (const line of lines) {
    const trimmed = line.trim();
    if (trimmed === "") continue;

    if (/[:：]/.test(trimmed)) {
      for (const pair of parseInlinePairs(trimmed)) put(pair.kind, pair.value);
      continue;
    }

    const cells = splitCells(trimmed);
    if (cells.length < 2) continue;
    const labelFlags = cells.map((cell) => classifyLabel(cell) !== null);
    const labelCount = labelFlags.filter(Boolean).length;

    if (labelCount >= 2) {
      // 「标签,值,标签,值」横向排列：逐对取值；纯表头行（全是标签）直接跳过
      let pairs = 0;
      let alternating = cells.length % 2 === 0;
      for (let index = 0; alternating && index + 1 < cells.length; index += 2) {
        if (labelFlags[index] && !labelFlags[index + 1] && cells[index + 1] !== "") {
          pairs += 1;
        } else {
          alternating = false;
        }
      }
      if (alternating && pairs >= 2) {
        for (let index = 0; index + 1 < cells.length; index += 2) {
          const kind = classifyLabel(cells[index]);
          if (kind) put(kind, cells[index + 1]);
        }
      }
      continue;
    }

    const kind = classifyLabel(cells[0]);
    if (kind) put(kind, cells[1]);
  }
  return values;
}

function parseInline(text: string): Partial<Record<ColumnKind, string>> {
  const values: Partial<Record<ColumnKind, string>> = {};
  for (const rule of INLINE_RULES) {
    const hit = text.match(rule.pattern);
    if (hit && hit[1]) values[rule.kind] = hit[1].trim();
  }
  return values;
}

function parseNumber(raw: string | undefined, options?: { integer?: boolean; max?: number }): number | null {
  if (!raw) return null;
  const hit = raw.replace(/,/g, "").match(/\d+(?:\.\d+)?/);
  if (!hit) return null;
  const value = Number(hit[0]);
  if (!Number.isFinite(value) || value <= 0) return null;
  if (options?.integer && !Number.isInteger(value)) return null;
  if (options?.max !== undefined && value > options.max) return null;
  return value;
}

function pad(value: number): string {
  return String(value).padStart(2, "0");
}

function parseDateString(raw: string | undefined): string | null {
  if (!raw) return null;
  const hit = raw.match(/(\d{4})[-/.年](\d{1,2})[-/.月](\d{1,2})/);
  if (!hit) return null;
  const year = Number(hit[1]);
  const month = Number(hit[2]);
  const day = Number(hit[3]);
  if (month < 1 || month > 12 || day < 1 || day > 31) return null;
  return `${year}-${pad(month)}-${pad(day)}`;
}

const LABEL_WORDS = new Set(
  [
    "品名",
    "货物名称",
    "商品名称",
    "产品名称",
    "件数",
    "箱数",
    "毛重",
    "尺寸",
    "长",
    "宽",
    "高",
    "运费",
    "原运费",
    "申报货值",
    "货值",
    "发运日期",
    "最晚派送日期",
    "起运城市",
    "渠道",
    "目的国",
    "仓库代码",
    "目的港",
  ].map((word) => normalizeText(word)),
);

function sanitizeText(raw: string | undefined, maxLength: number): string | null {
  if (!raw) return null;
  const value = raw.replace(/\s+/g, " ").trim();
  if (value === "" || LABEL_WORDS.has(normalizeText(value))) return null;
  return value.slice(0, maxLength);
}

function matchCity(
  raw: string | undefined,
  cities: ShipmentParseContext["cities"],
): { item: ShipmentParseContext["cities"][number] | null; ambiguous: boolean } {
  const needle = normalizeText(raw);
  if (!needle) return { item: null, ambiguous: false };

  const exact = cities.find((city) =>
    [city.nameCn, city.shortName, city.pinyin].some((value) => normalizeText(value) === needle),
  );
  if (exact) return { item: exact, ambiguous: false };

  const matches = cities.filter((city) => {
    const name = normalizeText(city.nameCn);
    const short = normalizeText(city.shortName);
    return (
      (name.length >= 2 && needle.includes(name)) ||
      (short.length >= 2 && needle.includes(short)) ||
      (needle.length >= 2 && name.includes(needle))
    );
  });
  if (matches.length === 1) return { item: matches[0], ambiguous: false };
  return { item: null, ambiguous: matches.length > 1 };
}

function matchChannel(
  raw: string | undefined,
  channels: ShipmentParseContext["channels"],
): { item: ShipmentParseContext["channels"][number] | null; ambiguous: boolean } {
  const needle = normalizeText(raw);
  if (!needle) return { item: null, ambiguous: false };

  const exact = channels.find(
    (channel) =>
      normalizeText(channel.name) === needle ||
      normalizeText(`${channel.countryName}${channel.name}`) === needle,
  );
  if (exact) return { item: exact, ambiguous: false };

  const matches = channels.filter((channel) => {
    const name = normalizeText(channel.name);
    if (name.length >= 2 && needle.includes(name)) return true;
    if (needle.length >= 2 && name.includes(needle)) return true;
    const forwarder = normalizeText(channel.forwarderName);
    return forwarder.length >= 2 && needle.includes(forwarder);
  });
  if (matches.length === 1) return { item: matches[0], ambiguous: false };

  const byForwarder = matches.filter((channel) => {
    const forwarder = normalizeText(channel.forwarderName);
    return forwarder.length >= 2 && needle.includes(forwarder);
  });
  if (byForwarder.length === 1) return { item: byForwarder[0], ambiguous: false };
  return { item: null, ambiguous: matches.length > 1 };
}

function matchWarehouse(
  raw: string | undefined,
  warehouses: ShipmentParseContext["warehouses"],
): { item: ShipmentParseContext["warehouses"][number] | null; ambiguous: boolean } {
  const needle = normalizeText(raw);
  if (!needle) return { item: null, ambiguous: false };

  const exact = warehouses.find(
    (warehouse) => normalizeText(warehouse.code) === needle || normalizeText(warehouse.name) === needle,
  );
  if (exact) return { item: exact, ambiguous: false };

  const matches = warehouses.filter((warehouse) => {
    const code = normalizeText(warehouse.code);
    return code.length >= 2 && needle.includes(code);
  });
  if (matches.length === 1) return { item: matches[0], ambiguous: false };
  return { item: null, ambiguous: matches.length > 1 };
}

function matchPort(
  raw: string | undefined,
  ports: ShipmentParseContext["ports"],
  countryId: string | null,
): { item: ShipmentParseContext["ports"][number] | null; ambiguous: boolean } {
  const needle = normalizeText(raw);
  if (!needle) return { item: null, ambiguous: false };

  const pool = countryId ? ports.filter((port) => port.countryId === countryId) : ports;
  const exact = pool.find(
    (port) =>
      normalizeText(port.code) === needle ||
      normalizeText(port.nameCn) === needle ||
      normalizeText(port.nameEn) === needle,
  );
  if (exact) return { item: exact, ambiguous: false };

  const matches = pool.filter((port) => {
    const code = normalizeText(port.code);
    const name = normalizeText(port.nameCn);
    return (
      (code.length >= 2 && needle.includes(code)) ||
      (name.length >= 2 && (needle.includes(name) || name.includes(needle)))
    );
  });
  if (matches.length === 1) return { item: matches[0], ambiguous: false };
  return { item: null, ambiguous: matches.length > 1 };
}

/**
 * 解析装箱单/货件信息文件文本，返回可直接回填表单的字段。
 * 只做识别，不落库；无法匹配平台预置数据的项返回 null 并给出提示，由卖家手动选择。
 */
export function parseShipmentFileText(text: string, ctx: ShipmentParseContext): ShipmentRecognitionResult {
  const lines = text
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter((line) => line !== "");

  const tableValues = parseTable(lines);
  const labelledValues = parseLabelledRows(lines);
  const inlineValues = parseInline(text);
  const values: Partial<Record<ColumnKind, string>> = {
    ...inlineValues,
    ...labelledValues,
    ...tableValues,
  };

  let lengthCm = parseNumber(values.lengthCm, { max: 2000 });
  let widthCm = parseNumber(values.widthCm, { max: 2000 });
  let heightCm = parseNumber(values.heightCm, { max: 2000 });
  if (values.dimensions) {
    const dims = values.dimensions.replace(/,/g, "").match(/(\d+(?:\.\d+)?)[^\d]+(\d+(?:\.\d+)?)[^\d]+(\d+(?:\.\d+)?)/);
    if (dims) {
      const parsed = [Number(dims[1]), Number(dims[2]), Number(dims[3])];
      if (parsed.every((value) => Number.isFinite(value) && value > 0 && value <= 2000)) {
        [lengthCm, widthCm, heightCm] = parsed;
      }
    }
  }

  const fields: ShipmentRecognizedFields = {
    productName: sanitizeText(values.productName, 120),
    pieces: parseNumber(values.pieces, { integer: true, max: 999 }),
    lengthCm,
    widthCm,
    heightCm,
    grossWeightKg: parseNumber(values.grossWeightKg, { max: 100000 }),
    originalFreight: parseNumber(values.originalFreight, { max: 10_000_000 }),
    declaredValue: parseNumber(values.declaredValue, { max: 100_000_000 }),
    departDate: parseDateString(values.departDate),
    deadline: parseDateString(values.deadline),
  };

  const warnings: string[] = [];

  const cityMatch = matchCity(values.originCity, ctx.cities);
  const channelMatch = matchChannel(values.channel, ctx.channels);
  const warehouseMatch = matchWarehouse(values.warehouse, ctx.warehouses);

  const channelCountryId = channelMatch.item?.countryId ?? null;
  const portMatch = matchPort(values.port, ctx.ports, channelCountryId);

  const rawTexts = {
    originCity: sanitizeText(values.originCity, 60),
    channel: sanitizeText(values.channel, 60),
    country: sanitizeText(values.country, 60),
    warehouse: sanitizeText(values.warehouse, 60),
    port: sanitizeText(values.port, 60),
  };

  if (rawTexts.originCity && !cityMatch.item) {
    warnings.push(`未能匹配平台预置起运城市「${rawTexts.originCity}」，请手动选择`);
  } else if (cityMatch.ambiguous) {
    warnings.push(`起运城市匹配到多个候选，请手动确认`);
  }

  if (rawTexts.channel && !channelMatch.item) {
    warnings.push(`未能匹配平台货代渠道「${rawTexts.channel}」，请手动选择`);
  } else if (channelMatch.ambiguous) {
    warnings.push(`货代渠道匹配到多个候选，请手动确认`);
  }

  if (rawTexts.warehouse && !warehouseMatch.item) {
    warnings.push(`未能匹配仓库代码「${rawTexts.warehouse}」，请手动选择`);
  }

  if (rawTexts.port && !portMatch.item) {
    warnings.push(
      channelCountryId
        ? `该渠道目的国下未找到港口「${rawTexts.port}」，请手动选择`
        : `未能匹配目的港「${rawTexts.port}」，请手动选择`,
    );
  } else if (portMatch.ambiguous) {
    warnings.push(`目的港匹配到多个候选，请手动确认`);
  }

  const recognizedFields = (Object.keys(FIELD_LABELS) as (keyof ShipmentRecognizedFields)[])
    .filter((key) => fields[key] !== null)
    .map((key) => FIELD_LABELS[key]);

  const missingFields = REQUIRED_FIELDS.filter((key) => fields[key] === null).map((key) => FIELD_LABELS[key]);

  if (recognizedFields.length === 0) {
    warnings.push("未识别到可用字段，请检查文件内容是否包含「品名 / 件数 / 尺寸 / 毛重」等标签");
  }

  return {
    fields,
    matches: {
      originCity: cityMatch.item
        ? { id: cityMatch.item.id, nameCn: cityMatch.item.nameCn, province: cityMatch.item.province }
        : null,
      channel: channelMatch.item
        ? { id: channelMatch.item.id, name: channelMatch.item.name, countryId: channelMatch.item.countryId }
        : null,
      warehouse: warehouseMatch.item
        ? { id: warehouseMatch.item.id, code: warehouseMatch.item.code }
        : null,
      port: portMatch.item
        ? {
            id: portMatch.item.id,
            code: portMatch.item.code,
            nameCn: portMatch.item.nameCn,
            countryId: portMatch.item.countryId,
          }
        : null,
    },
    recognizedFields,
    missingFields,
    warnings,
    rawTexts,
  };
}
