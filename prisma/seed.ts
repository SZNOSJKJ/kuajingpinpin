import { createHash } from "node:crypto";
import { mkdir, writeFile } from "node:fs/promises";
import path from "node:path";
import bcrypt from "bcryptjs";
import { pinyin } from "pinyin-pro";
import { Prisma, PrismaClient } from "@prisma/client";
import { calcCombined, resolveUnitPrice } from "../lib/pricing";
import { COVERAGE_TEXT } from "../lib/insurance";

// china-division 提供官方行政区划代码（构建期数据，不引入运行期依赖）
// eslint-disable-next-line @typescript-eslint/no-var-requires
const provincesData = require("china-division/dist/provinces.json") as { code: string; name: string }[];
// eslint-disable-next-line @typescript-eslint/no-var-requires
const citiesData = require("china-division/dist/cities.json") as {
  code: string;
  name: string;
  provinceCode: string;
}[];

const prisma = new PrismaClient();

const EXCLUDED_CITY_NAMES = new Set([
  "市辖区",
  "县",
  "省直辖县级行政区划",
  "自治区直辖县级行政区划",
]);

const ETHNIC_GROUP_PATTERN =
  /(蒙古族|藏族|回族|维吾尔族|苗族|彝族|壮族|布依族|朝鲜族|满族|侗族|瑶族|白族|土家族|哈尼族|哈萨克族|傣族|黎族|傈僳族|佤族|畲族|高山族|拉祜族|水族|东乡族|纳西族|景颇族|柯尔克孜族|土族|达斡尔族|仫佬族|羌族|布朗族|撒拉族|毛南族|仡佬族|锡伯族|阿昌族|普米族|塔吉克族|怒族|乌孜别克族|俄罗斯族|鄂温克族|德昂族|保安族|裕固族|京族|塔塔尔族|独龙族|鄂伦春族|赫哲族|门巴族|珞巴族|基诺族)+/g;

function shortNameOf(name: string): string {
  const stripped = name
    .replace(/(特别行政区|自治州|地区|林区|盟|市|县)$/g, "")
    .replace(ETHNIC_GROUP_PATTERN, "");
  return (stripped || name).slice(0, 6);
}

function pinyinOf(name: string): string {
  return pinyin(name, { toneType: "none", type: "array" }).join("").toLowerCase();
}

function priceTiersFor(base: number) {
  return [
    { minKg: 0, maxKg: 50, unitPrice: base + 6 },
    { minKg: 50, maxKg: 200, unitPrice: base + 2 },
    { minKg: 200, maxKg: null, unitPrice: base },
  ];
}

const COUNTRIES = [
  ["US", "美国", "United States"],
  ["GB", "英国", "United Kingdom"],
  ["DE", "德国", "Germany"],
  ["FR", "法国", "France"],
  ["JP", "日本", "Japan"],
  ["KR", "韩国", "South Korea"],
  ["AU", "澳大利亚", "Australia"],
  ["CA", "加拿大", "Canada"],
  ["SG", "新加坡", "Singapore"],
  ["MY", "马来西亚", "Malaysia"],
  ["TH", "泰国", "Thailand"],
  ["VN", "越南", "Vietnam"],
  ["AE", "阿联酋", "United Arab Emirates"],
  ["SA", "沙特阿拉伯", "Saudi Arabia"],
  ["BR", "巴西", "Brazil"],
  ["MX", "墨西哥", "Mexico"],
  ["NL", "荷兰", "Netherlands"],
  ["ES", "西班牙", "Spain"],
  ["IT", "意大利", "Italy"],
  ["PL", "波兰", "Poland"],
  ["SE", "瑞典", "Sweden"],
  ["CH", "瑞士", "Switzerland"],
  ["NZ", "新西兰", "New Zealand"],
  ["IN", "印度", "India"],
  ["ID", "印度尼西亚", "Indonesia"],
  ["PH", "菲律宾", "Philippines"],
  ["ZA", "南非", "South Africa"],
  ["TR", "土耳其", "Turkey"],
  ["CL", "智利", "Chile"],
  ["IL", "以色列", "Israel"],
  ["BE", "比利时", "Belgium"],
  ["AT", "奥地利", "Austria"],
  ["DK", "丹麦", "Denmark"],
  ["NO", "挪威", "Norway"],
  ["FI", "芬兰", "Finland"],
  ["PT", "葡萄牙", "Portugal"],
  ["CZ", "捷克", "Czechia"],
  ["HU", "匈牙利", "Hungary"],
  ["RO", "罗马尼亚", "Romania"],
  ["AR", "阿根廷", "Argentina"],
] as const;

const SENSITIVE_GOODS = [
  ["充电宝", "带电", ["移动电源", "power bank", "行動電源"]],
  ["锂电池", "带电", ["锂离子电池", "lithium battery", "鋰電池"]],
  ["液体", "液体", ["液态", "液体物品", "liquid"]],
  ["粉末", "粉末", ["粉剂", "powder"]],
  ["磁性物品", "磁性", ["强磁", "磁铁", "magnet"]],
  ["仿牌", "侵权", ["仿冒", "山寨", "counterfeit"]],
  ["食品", "食品", ["零食", "保健品", "food"]],
  ["药品", "药品", ["处方药", "药品类", "medicine"]],
  ["危险品", "危险品", ["易燃", "易爆", "腐蚀性", "dangerous goods"]],
  ["管制刀具", "管制", ["刀具", "匕首"]],
  ["烟草", "烟草", ["香烟", "电子烟", "tobacco"]],
  ["酒类", "酒类", ["白酒", "红酒", "alcohol"]],
  ["种子", "动植物", ["植物种子", "seeds"]],
  ["动植物制品", "动植物", ["肉类", "燕窝", "皮毛制品"]],
] as const;

const FORWARDERS = [
  { name: "深圳市速航国际物流有限公司", contact: "王经理 0755-8888 1001", remark: "美线海运一手庄" },
  { name: "上海汇通跨境供应链有限公司", contact: "李经理 021-6666 2002", remark: "欧洲铁路+空运" },
  { name: "广州飞羚国际货运代理有限公司", contact: "陈经理 020-7777 3003", remark: "日韩东南亚专线" },
];

const CHANNELS = [
  { forwarder: 0, country: "US", name: "美森快船-美国", divisor: "6000", transit: "18-22天", base: 20, transitMode: "SEA" },
  { forwarder: 0, country: "US", name: "空运特快-美国", divisor: "6000", transit: "5-7天", base: 42, transitMode: "AIR" },
  { forwarder: 0, country: "US", name: "美国同城卡派-洛杉矶", divisor: "6000", transit: "2-4天", base: 12, transitMode: "TRUCK", usLocalTruck: true },
  { forwarder: 0, country: "US", name: "快递派头程-美国", divisor: "6000", transit: "4-7天", base: 38, transitMode: "AIR", expressFirstMile: true },
  { forwarder: 1, country: "GB", name: "欧洲铁路-英国", divisor: "6000", transit: "22-28天", base: 22, transitMode: "RAIL" },
  { forwarder: 1, country: "DE", name: "欧洲铁路-德国", divisor: "6000", transit: "24-30天", base: 21, transitMode: "RAIL" },
  { forwarder: 1, country: "FR", name: "欧洲空运-法国", divisor: "6000", transit: "6-9天", base: 40, transitMode: "AIR" },
  { forwarder: 2, country: "JP", name: "日本空运专线", divisor: "6000", transit: "3-5天", base: 36, transitMode: "AIR" },
  { forwarder: 2, country: "KR", name: "韩国海运专线", divisor: "6000", transit: "7-10天", base: 18, transitMode: "SEA" },
  { forwarder: 2, country: "SG", name: "新加坡空运专线", divisor: "6000", transit: "4-6天", base: 32, transitMode: "AIR" },
  { forwarder: 0, country: "CA", name: "加拿大海派专线", divisor: "6000", transit: "26-32天", base: 23, transitMode: "SEA" },
  { forwarder: 0, country: "AU", name: "澳洲海派专线", divisor: "6000", transit: "20-26天", base: 24, transitMode: "SEA" },
  { forwarder: 1, country: "NL", name: "欧洲铁路-荷兰", divisor: "6000", transit: "24-30天", base: 21, transitMode: "RAIL" },
  { forwarder: 1, country: "IT", name: "欧洲铁路-意大利", divisor: "6000", transit: "26-32天", base: 22, transitMode: "RAIL" },
];

// 目的港：平台预置，按目的国维护（UN/LOCODE）
const PORTS = [
  ["US", "USLAX", "洛杉矶", "Los Angeles"],
  ["US", "USLGB", "长滩", "Long Beach"],
  ["US", "USNYC", "纽约", "New York"],
  ["US", "USSEA", "西雅图", "Seattle"],
  ["GB", "GBFXT", "费利克斯托", "Felixstowe"],
  ["GB", "GBSOU", "南安普顿", "Southampton"],
  ["DE", "DEHAM", "汉堡", "Hamburg"],
  ["DE", "DEBRV", "不来梅哈芬", "Bremerhaven"],
  ["FR", "FRLEH", "勒阿弗尔", "Le Havre"],
  ["FR", "FRMRS", "马赛", "Marseille"],
  ["JP", "JPTYO", "东京", "Tokyo"],
  ["JP", "JPOSA", "大阪", "Osaka"],
  ["JP", "JPNGO", "名古屋", "Nagoya"],
  ["KR", "KRPUS", "釜山", "Busan"],
  ["KR", "KRINC", "仁川", "Incheon"],
  ["AU", "AUSYD", "悉尼", "Sydney"],
  ["AU", "AUMEL", "墨尔本", "Melbourne"],
  ["AU", "AUBNE", "布里斯班", "Brisbane"],
  ["CA", "CAVAN", "温哥华", "Vancouver"],
  ["CA", "CATOR", "多伦多", "Toronto"],
  ["SG", "SGSIN", "新加坡", "Singapore"],
  ["MY", "MYPKG", "巴生港", "Port Klang"],
  ["MY", "MYTPP", "丹戎帕拉帕斯", "Tanjung Pelepas"],
  ["TH", "THLCH", "林查班", "Laem Chabang"],
  ["TH", "THBKK", "曼谷", "Bangkok"],
  ["VN", "VNSGN", "胡志明", "Ho Chi Minh"],
  ["VN", "VNHPH", "海防", "Hai Phong"],
  ["AE", "AEJEA", "杰贝阿里", "Jebel Ali"],
  ["AE", "AEDXB", "迪拜", "Dubai"],
  ["SA", "SAJED", "吉达", "Jeddah"],
  ["SA", "SADMM", "达曼", "Dammam"],
  ["BR", "BRSSZ", "桑托斯", "Santos"],
  ["BR", "BRRIO", "里约热内卢", "Rio de Janeiro"],
  ["MX", "MXZLO", "曼萨尼约", "Manzanillo"],
  ["MX", "MXVER", "韦拉克鲁斯", "Veracruz"],
  ["NL", "NLRTM", "鹿特丹", "Rotterdam"],
  ["NL", "NLAMS", "阿姆斯特丹", "Amsterdam"],
  ["ES", "ESVLC", "瓦伦西亚", "Valencia"],
  ["ES", "ESBCN", "巴塞罗那", "Barcelona"],
  ["IT", "ITGOA", "热那亚", "Genoa"],
  ["IT", "ITSPE", "拉斯佩齐亚", "La Spezia"],
  ["PL", "PLGDN", "格但斯克", "Gdansk"],
  ["PL", "PLGDY", "格丁尼亚", "Gdynia"],
  ["SE", "SEGOT", "哥德堡", "Gothenburg"],
  ["SE", "SESTK", "斯德哥尔摩", "Stockholm"],
  ["CH", "CHBSL", "巴塞尔", "Basel"],
  ["CH", "CHZRH", "苏黎世", "Zurich"],
  ["NZ", "NZAKL", "奥克兰", "Auckland"],
  ["NZ", "NZWLG", "惠灵顿", "Wellington"],
  ["IN", "INNSA", "那瓦舍瓦", "Nhava Sheva"],
  ["IN", "INMAA", "钦奈", "Chennai"],
  ["ID", "IDJKT", "雅加达", "Jakarta"],
  ["ID", "IDSUB", "泗水", "Surabaya"],
  ["PH", "PHMNL", "马尼拉", "Manila"],
  ["PH", "PHCEB", "宿务", "Cebu"],
  ["ZA", "ZADUR", "德班", "Durban"],
  ["ZA", "ZACPT", "开普敦", "Cape Town"],
  ["TR", "TRIST", "伊斯坦布尔", "Istanbul"],
  ["TR", "TRMER", "梅尔辛", "Mersin"],
  ["CL", "CLVAP", "瓦尔帕莱索", "Valparaiso"],
  ["CL", "CLSAI", "圣安东尼奥", "San Antonio"],
  ["IL", "ILHFA", "海法", "Haifa"],
  ["IL", "ILASH", "阿什杜德", "Ashdod"],
  ["BE", "BEANR", "安特卫普", "Antwerp"],
  ["BE", "BEBRU", "布鲁塞尔", "Brussels"],
  ["AT", "ATVIE", "维也纳", "Vienna"],
  ["AT", "ATLNZ", "林茨", "Linz"],
  ["DK", "DKCPH", "哥本哈根", "Copenhagen"],
  ["DK", "DKAAR", "奥胡斯", "Aarhus"],
  ["NO", "NOOSL", "奥斯陆", "Oslo"],
  ["NO", "NOBGO", "卑尔根", "Bergen"],
  ["FI", "FIHEL", "赫尔辛基", "Helsinki"],
  ["FI", "FITKU", "图尔库", "Turku"],
  ["PT", "PTLIS", "里斯本", "Lisbon"],
  ["PT", "PTOPO", "波尔图", "Porto"],
  ["CZ", "CZPRG", "布拉格", "Prague"],
  ["CZ", "CZBRQ", "布尔诺", "Brno"],
  ["HU", "HUBUD", "布达佩斯", "Budapest"],
  ["RO", "ROBUH", "布加勒斯特", "Bucharest"],
  ["RO", "ROCND", "康斯坦察", "Constanta"],
  ["AR", "ARBUE", "布宜诺斯艾利斯", "Buenos Aires"],
] as const;

// 仓库代码：平台统一录入，卖家只能选择
const WAREHOUSES = [
  ["SZ-WH01", "深圳宝安一号仓", false],
  ["HGH-WH02", "杭州萧山二号仓", false],
  ["GZ-WH03", "广州白云三号仓", false],
  // 亚马逊仓库：供「亚马逊快拼」按仓库代码筛选与拼单
  ["ONT8", "亚马逊安大略仓", true],
  ["LGB8", "亚马逊长滩仓", true],
  ["LAX9", "亚马逊洛杉矶仓", true],
  ["EWR4", "亚马逊新泽西仓", true],
] as const;

async function seedGeography() {
  const provinceNameByCode = new Map(provincesData.map((p) => [p.code, p.name]));
  const rows: { code: string; nameCn: string; province: string }[] = [];

  for (const city of citiesData) {
    if (EXCLUDED_CITY_NAMES.has(city.name)) continue;
    rows.push({
      code: city.code,
      nameCn: city.name,
      province: provinceNameByCode.get(city.provinceCode) ?? "",
    });
  }

  const municipalities = [
    { code: "1101", nameCn: "北京市", province: "北京市" },
    { code: "1201", nameCn: "天津市", province: "天津市" },
    { code: "3101", nameCn: "上海市", province: "上海市" },
    { code: "5001", nameCn: "重庆市", province: "重庆市" },
    { code: "8101", nameCn: "香港特别行政区", province: "香港特别行政区" },
    { code: "8201", nameCn: "澳门特别行政区", province: "澳门特别行政区" },
    { code: "7101", nameCn: "台北市", province: "台湾省" },
    { code: "7102", nameCn: "新北市", province: "台湾省" },
    { code: "7103", nameCn: "桃园市", province: "台湾省" },
    { code: "7104", nameCn: "台中市", province: "台湾省" },
    { code: "7105", nameCn: "台南市", province: "台湾省" },
    { code: "7106", nameCn: "高雄市", province: "台湾省" },
    { code: "7107", nameCn: "基隆市", province: "台湾省" },
    { code: "7108", nameCn: "新竹市", province: "台湾省" },
    { code: "7109", nameCn: "嘉义市", province: "台湾省" },
  ];

  const all = [...rows, ...municipalities];

  for (const city of all) {
    const shortName = shortNameOf(city.nameCn);
    await prisma.originCity.upsert({
      where: { code: city.code },
      update: {
        nameCn: city.nameCn,
        shortName,
        province: city.province,
        pinyin: pinyinOf(city.nameCn),
      },
      create: {
        code: city.code,
        nameCn: city.nameCn,
        shortName,
        province: city.province,
        pinyin: pinyinOf(city.nameCn),
        active: true,
      },
    });
  }

  console.log(`[seed] origin cities: ${all.length}`);
}

async function seedCountries() {
  for (const [code, nameCn, nameEn] of COUNTRIES) {
    await prisma.country.upsert({
      where: { code },
      update: { nameCn, nameEn },
      create: { code, nameCn, nameEn, active: true },
    });
  }
  console.log(`[seed] countries: ${COUNTRIES.length}`);
}

async function seedPorts() {
  const countries = await prisma.country.findMany({ select: { id: true, code: true } });
  const countryIdByCode = new Map(countries.map((country) => [country.code, country.id]));

  for (const [countryCode, code, nameCn, nameEn] of PORTS) {
    const countryId = countryIdByCode.get(countryCode);
    if (!countryId) continue;
    await prisma.port.upsert({
      where: { countryId_code: { countryId, code } },
      update: {
        nameCn,
        nameEn,
        active: true,
        lastMileUnitPrice: countryCode === "US" ? "6.50" : null,
      },
      create: {
        countryId,
        code,
        nameCn,
        nameEn,
        city: nameCn,
        lastMileUnitPrice: countryCode === "US" ? "6.50" : null,
      },
    });
  }
  console.log(`[seed] ports: ${PORTS.length}`);
}

async function seedWarehouses() {
  for (const [code, name, isAmazon] of WAREHOUSES) {
    await prisma.warehouse.upsert({
      where: { code },
      update: { name, active: true, isAmazon },
      create: { code, name, isAmazon },
    });
  }
  console.log(`[seed] warehouses: ${WAREHOUSES.length}`);
}

/** 迁移期占位港替换为真实港口，删除不再被引用的占位记录 */
async function migrateLegacyPorts() {
  const legacyShipments = await prisma.shipment.findMany({
    where: { port: { code: "LEGACY" } },
    select: { id: true, countryId: true },
  });

  for (const shipment of legacyShipments) {
    const port = await prisma.port.findFirst({
      where: { countryId: shipment.countryId, code: { not: "LEGACY" }, active: true },
      orderBy: { code: "asc" },
      select: { id: true },
    });
    if (!port) continue;
    await prisma.shipment.update({ where: { id: shipment.id }, data: { portId: port.id } });
  }

  await prisma.port.deleteMany({ where: { code: "LEGACY", shipments: { none: {} } } });
  if (legacyShipments.length > 0) {
    console.log(`[seed] legacy shipments re-pointed: ${legacyShipments.length}`);
  }
}

async function seedSensitiveGoods() {
  for (const [name, category, aliases] of SENSITIVE_GOODS) {
    await prisma.sensitiveGoods.upsert({
      where: { name },
      update: { category, aliases: [...aliases], active: true },
      create: { name, category, aliases: [...aliases], active: true, createdBy: "seed" },
    });
  }
  console.log(`[seed] sensitive goods: ${SENSITIVE_GOODS.length}`);
}

async function seedUsers() {
  const password = await bcrypt.hash("Passw0rd!", 10);

  const admin = await prisma.user.upsert({
    where: { email: "admin@pinyunbao.com" },
    update: { role: "ADMIN", verified: true, verifyStatus: "APPROVED", phone: "13800138000" },
    create: {
      email: "admin@pinyunbao.com",
      phone: "13800138000",
      password,
      role: "ADMIN",
      verified: true, verifyStatus: "APPROVED",
      company: "拼运宝平台运营",
    },
  });

  const cs1 = await prisma.user.upsert({
    where: { email: "cs1@pinyunbao.com" },
    update: { role: "CS", verified: true, verifyStatus: "APPROVED" },
    create: {
      email: "cs1@pinyunbao.com",
      password,
      role: "CS",
      verified: true, verifyStatus: "APPROVED",
      company: "拼运宝客服中心",
    },
  });

  const cs2 = await prisma.user.upsert({
    where: { email: "cs2@pinyunbao.com" },
    update: { role: "CS", verified: true, verifyStatus: "APPROVED" },
    create: {
      email: "cs2@pinyunbao.com",
      password,
      role: "CS",
      verified: true, verifyStatus: "APPROVED",
      company: "拼运宝客服中心",
    },
  });

  const seller1 = await prisma.user.upsert({
    where: { email: "seller1@pinyunbao.com" },
    update: { role: "SELLER", verified: true, verifyStatus: "APPROVED", phone: "13800138001" },
    create: {
      email: "seller1@pinyunbao.com",
      phone: "13800138001",
      password,
      role: "SELLER",
      verified: true, verifyStatus: "APPROVED",
      company: "深圳市启航电子有限公司",
    },
  });

  const seller2 = await prisma.user.upsert({
    where: { email: "seller2@pinyunbao.com" },
    update: { role: "SELLER", verified: true, verifyStatus: "APPROVED", phone: "13800138002" },
    create: {
      email: "seller2@pinyunbao.com",
      phone: "13800138002",
      password,
      role: "SELLER",
      verified: true, verifyStatus: "APPROVED",
      company: "义乌市优品贸易有限公司",
    },
  });

  const seller3 = await prisma.user.upsert({
    where: { email: "seller3@pinyunbao.com" },
    update: { role: "SELLER", verified: false, verifyStatus: "PENDING" },
    create: {
      email: "seller3@pinyunbao.com",
      password,
      role: "SELLER",
      verified: false, verifyStatus: "PENDING",
      company: "待认证企业",
    },
  });

  const seller4 = await prisma.user.upsert({
    where: { email: "seller4@pinyunbao.com" },
    update: { role: "SELLER", verified: true, verifyStatus: "APPROVED", disabled: false },
    create: {
      email: "seller4@pinyunbao.com",
      password,
      role: "SELLER",
      verified: true, verifyStatus: "APPROVED",
      company: "广州市云帆贸易有限公司",
    },
  });

  await prisma.csAgent.upsert({
    where: { userId: cs1.id },
    update: { status: "ONLINE", skillTags: ["GENERAL", "FEES"] },
    create: {
      userId: cs1.id,
      status: "ONLINE",
      skillTags: ["GENERAL", "FEES"],
      maxConcurrent: 8,
      maxTodayAssigned: 40,
      shiftStart: "09:00",
      shiftEnd: "21:00",
      lastServedSellerIds: [seller1.id],
    },
  });

  await prisma.csAgent.upsert({
    where: { userId: cs2.id },
    update: { status: "ONLINE", skillTags: ["LOGISTICS", "INSURANCE"] },
    create: {
      userId: cs2.id,
      status: "ONLINE",
      skillTags: ["LOGISTICS", "INSURANCE"],
      maxConcurrent: 6,
      maxTodayAssigned: 30,
      shiftStart: "00:00",
      shiftEnd: "23:59",
    },
  });

  console.log(`[seed] users: ${[admin, cs1, cs2, seller1, seller2, seller3, seller4].length}`);
  return { seller1, seller2 };
}

async function seedForwardersChannels() {
  const countries = await prisma.country.findMany();
  const countryByCode = new Map(countries.map((c) => [c.code, c]));
  const forwarders = [];

  for (const item of FORWARDERS) {
    let forwarder = await prisma.forwarder.findFirst({ where: { name: item.name } });
    if (!forwarder) {
      forwarder = await prisma.forwarder.create({
        data: {
          name: item.name,
          contact: item.contact,
          source: "PLATFORM",
          status: "APPROVED",
          remark: item.remark,
          submittedBy: "seed",
        },
      });
    }
    forwarders.push(forwarder);
  }

  const channels = [];
  for (const item of CHANNELS) {
    const forwarder = forwarders[item.forwarder];
    const country = countryByCode.get(item.country);
    if (!country) continue;
    const channel = await prisma.channel.upsert({
      where: {
        forwarderId_name_countryId: {
          forwarderId: forwarder.id,
          name: item.name,
          countryId: country.id,
        },
      },
      update: {
        divisor: item.divisor,
        transitDays: item.transit,
        active: true,
        source: "PLATFORM",
        priceTiers: priceTiersFor(item.base),
        usLocalTruck: "usLocalTruck" in item ? Boolean(item.usLocalTruck) : false,
        expressFirstMile: "expressFirstMile" in item ? Boolean(item.expressFirstMile) : false,
      },
      create: {
        forwarderId: forwarder.id,
        countryId: country.id,
        name: item.name,
        divisor: item.divisor,
        transitDays: item.transit,
        source: "PLATFORM",
        priceTiers: priceTiersFor(item.base),
        active: true,
        usLocalTruck: "usLocalTruck" in item ? Boolean(item.usLocalTruck) : false,
        expressFirstMile: "expressFirstMile" in item ? Boolean(item.expressFirstMile) : false,
      },
    });
    channels.push({ channel, transitMode: item.transitMode });
  }

  console.log(`[seed] forwarders: ${forwarders.length}, channels: ${channels.length}`);
  return { forwarders, channels };
}

async function makePriceList(channelId: string, name: string, uploaderId: string) {
  const fileHash = createHash("sha256").update(`seed-price-list:${channelId}`).digest("hex");
  const dir = path.join(process.cwd(), "public", "uploads", "pricelists");
  await mkdir(dir, { recursive: true });
  const fileName = `seed-${channelId}.csv`;
  await writeFile(
    path.join(dir, fileName),
    `渠道：${name}\n目的国：美国\n计抛：1:6000\n时效：18-22天\n有效期：2026-01-01 ~ 2026-12-31\n0-50 kg 28 元/kg\n50-200 kg 24 元/kg\n200 kg以上 20 元/kg\n`,
    "utf8",
  );

  return prisma.priceList.upsert({
    where: { fileHash },
    update: { channelId, status: "APPROVED", parseStatus: "PARSED", uploadedBy: uploaderId },
    create: {
      channelId,
      filePath: `/uploads/pricelists/${fileName}`,
      fileHash,
      source: "PLATFORM",
      parseStatus: "PARSED",
      parsedJson: { seeded: true },
      effectiveAt: new Date("2026-01-01T00:00:00.000Z"),
      status: "APPROVED",
      reviewedBy: "seed",
      uploadedBy: uploaderId,
    },
  });
}

async function createShipment(params: {
  userId: string;
  channelId: string;
  countryId: string;
  originCityId: string;
  warehouseId: string;
  portId: string;
  priceListId: string;
  productName: string;
  pieces: number;
  dims: [number, number, number];
  gross: number;
  unitPrice: number;
  declaredValue: number;
  departInDays: number;
  deadlineInDays: number;
}) {
  const divisor = 6000;
  const volumeWeight = (params.pieces * params.dims[0] * params.dims[1] * params.dims[2]) / 1_000_000 / (divisor / 1_000_000);
  const chargeable = Math.max(params.gross, Math.round(volumeWeight * 100) / 100);
  const originalFreight = Math.round(chargeable * params.unitPrice * 100) / 100;

  return prisma.shipment.create({
    data: {
      userId: params.userId,
      channelId: params.channelId,
      countryId: params.countryId,
      originCityId: params.originCityId,
      warehouseId: params.warehouseId,
      portId: params.portId,
      productName: params.productName,
      pieces: params.pieces,
      lengthCm: params.dims[0],
      widthCm: params.dims[1],
      heightCm: params.dims[2],
      grossWeightKg: params.gross,
      volumeWeightKg: volumeWeight.toFixed(2),
      chargeableKg: chargeable.toFixed(2),
      originalFreight: originalFreight.toFixed(2),
      declaredValue: params.declaredValue.toFixed(2),
      priceListId: params.priceListId,
      departDate: new Date(Date.now() + params.departInDays * 86_400_000),
      deadline: new Date(Date.now() + params.deadlineInDays * 86_400_000),
      status: "PENDING_REVIEW",
    },
  });
}

async function seedDemoBusiness(seller1Id: string, seller2Id: string, channelData: Awaited<ReturnType<typeof seedForwardersChannels>>) {
  const cityShenzhen = await prisma.originCity.findFirst({ where: { shortName: "深圳" } });
  const cityHangzhou = await prisma.originCity.findFirst({ where: { shortName: "杭州" } });
  const cityGuangzhou = await prisma.originCity.findFirst({ where: { shortName: "广州" } });
  if (!cityShenzhen || !cityHangzhou || !cityGuangzhou) throw new Error("seed cities missing");

  const usChannel = channelData.channels.find((c) => c.channel.name === "美森快船-美国");
  const truckChannel = channelData.channels.find((c) => c.channel.name === "美国同城卡派-洛杉矶");
  const gbChannel = channelData.channels.find((c) => c.channel.name === "欧洲铁路-英国");
  const deChannel = channelData.channels.find((c) => c.channel.name === "欧洲铁路-德国");
  const jpChannel = channelData.channels.find((c) => c.channel.name === "日本空运专线");
  if (!usChannel || !truckChannel || !gbChannel || !deChannel || !jpChannel) {
    throw new Error("seed channels missing");
  }

  const demoPorts = await prisma.port.findMany({
    where: {
      active: true,
      countryId: {
        in: [
          usChannel.channel.countryId,
          gbChannel.channel.countryId,
          deChannel.channel.countryId,
          jpChannel.channel.countryId,
        ],
      },
    },
    orderBy: { code: "asc" },
  });
  const portIdFor = (countryId: string) => {
    const port = demoPorts.find((item) => item.countryId === countryId);
    if (!port) throw new Error("seed ports missing");
    return port.id;
  };

  const demoWarehouses = await prisma.warehouse.findMany({ orderBy: { code: "asc" } });
  const warehouseIdFor = (code: string) => {
    const warehouse = demoWarehouses.find((item) => item.code === code);
    if (!warehouse) throw new Error("seed warehouses missing");
    return warehouse.id;
  };

  const usPriceList = await makePriceList(usChannel.channel.id, usChannel.channel.name, seller1Id);
  const gbPriceList = await makePriceList(gbChannel.channel.id, gbChannel.channel.name, seller1Id);

  // 亚马逊快拼演示货件：同渠道、同起运城市、同目的港、同亚马逊仓库（ONT8），可直接拼单
  const amazonExisting = await prisma.shipment.count({ where: { warehouse: { isAmazon: true } } });
  if (amazonExisting === 0) {
    const amazonPortId = portIdFor(usChannel.channel.countryId);
    const usPriceListSeller2 = await makePriceList(usChannel.channel.id, usChannel.channel.name, seller2Id);
    await createShipment({
      userId: seller1Id,
      channelId: usChannel.channel.id,
      countryId: usChannel.channel.countryId,
      originCityId: cityShenzhen.id,
      warehouseId: warehouseIdFor("ONT8"),
      portId: amazonPortId,
      priceListId: usPriceList.id,
      productName: "亚马逊快拼-FBA补货A",
      pieces: 2,
      dims: [100, 80, 100],
      gross: 500,
      unitPrice: 20,
      declaredValue: 60000,
      departInDays: 7,
      deadlineInDays: 9,
    });
    await createShipment({
      userId: seller2Id,
      channelId: usChannel.channel.id,
      countryId: usChannel.channel.countryId,
      originCityId: cityShenzhen.id,
      warehouseId: warehouseIdFor("ONT8"),
      portId: amazonPortId,
      priceListId: usPriceListSeller2.id,
      productName: "亚马逊快拼-FBA补货B",
      pieces: 2,
      dims: [120, 100, 100],
      gross: 100,
      unitPrice: 20,
      declaredValue: 32000,
      departInDays: 8,
      deadlineInDays: 10,
    });
  }
  const dePriceList = await makePriceList(deChannel.channel.id, deChannel.channel.name, seller2Id);
  const jpPriceList = await makePriceList(jpChannel.channel.id, jpChannel.channel.name, seller2Id);

  // 美国同城卡派演示货件：同渠道、同起运城市、同目的地城市，可直接拼单
  const truckExisting = await prisma.shipment.count({ where: { channelId: truckChannel.channel.id } });
  if (truckExisting === 0) {
    const truckPriceList = await makePriceList(truckChannel.channel.id, truckChannel.channel.name, seller1Id);
    const truckPortId = portIdFor(truckChannel.channel.countryId);
    await createShipment({
      userId: seller1Id,
      channelId: truckChannel.channel.id,
      countryId: truckChannel.channel.countryId,
      originCityId: cityShenzhen.id,
      warehouseId: warehouseIdFor("SZ-WH01"),
      portId: truckPortId,
      priceListId: truckPriceList.id,
      productName: "美国同城卡派-蓝牙音箱",
      pieces: 2,
      dims: [120, 100, 100],
      gross: 300,
      unitPrice: 12,
      declaredValue: 60000,
      departInDays: 4,
      deadlineInDays: 8,
    });
    await createShipment({
      userId: seller2Id,
      channelId: truckChannel.channel.id,
      countryId: truckChannel.channel.countryId,
      originCityId: cityShenzhen.id,
      warehouseId: warehouseIdFor("SZ-WH01"),
      portId: truckPortId,
      priceListId: truckPriceList.id,
      productName: "美国同城卡派-折叠收纳箱",
      pieces: 2,
      dims: [60, 40, 30],
      gross: 400,
      unitPrice: 12,
      declaredValue: 72000,
      departInDays: 5,
      deadlineInDays: 8,
    });
  }

  const existing = await prisma.shipment.count();
  if (existing > 0) {
    console.log("[seed] shipments already exist, skip demo business");
    return;
  }

  const s1 = await createShipment({
    userId: seller1Id,
    channelId: usChannel.channel.id,
    countryId: usChannel.channel.countryId,
    originCityId: cityShenzhen.id,
    warehouseId: warehouseIdFor("SZ-WH01"),
    portId: portIdFor(usChannel.channel.countryId),
    priceListId: usPriceList.id,
    productName: "蓝牙耳机（非带电款）",
    pieces: 1,
    dims: [300, 300, 100],
    gross: 500,
    unitPrice: 20,
    declaredValue: 120000,
    departInDays: 7,
    deadlineInDays: 10,
  });

  const s2 = await createShipment({
    userId: seller2Id,
    channelId: usChannel.channel.id,
    countryId: usChannel.channel.countryId,
    originCityId: cityShenzhen.id,
    warehouseId: warehouseIdFor("SZ-WH01"),
    portId: portIdFor(usChannel.channel.countryId),
    priceListId: usPriceList.id,
    productName: "不锈钢厨房置物架",
    pieces: 1,
    dims: [300, 100, 100],
    gross: 1500,
    unitPrice: 20,
    declaredValue: 90000,
    departInDays: 9,
    deadlineInDays: 13,
  });

  await createShipment({
    userId: seller2Id,
    channelId: gbChannel.channel.id,
    countryId: gbChannel.channel.countryId,
    originCityId: cityHangzhou.id,
    warehouseId: warehouseIdFor("HGH-WH02"),
    portId: portIdFor(gbChannel.channel.countryId),
    priceListId: gbPriceList.id,
    productName: "圣诞装饰灯串",
    pieces: 20,
    dims: [60, 40, 50],
    gross: 260,
    unitPrice: 22,
    declaredValue: 68000,
    departInDays: 12,
    deadlineInDays: 18,
  });

  await createShipment({
    userId: seller1Id,
    channelId: deChannel.channel.id,
    countryId: deChannel.channel.countryId,
    originCityId: cityGuangzhou.id,
    warehouseId: warehouseIdFor("GZ-WH03"),
    portId: portIdFor(deChannel.channel.countryId),
    priceListId: dePriceList.id,
    productName: "铝合金手机支架",
    pieces: 30,
    dims: [40, 30, 20],
    gross: 310,
    unitPrice: 21,
    declaredValue: 54000,
    departInDays: 15,
    deadlineInDays: 22,
  });

  await createShipment({
    userId: seller2Id,
    channelId: jpChannel.channel.id,
    countryId: jpChannel.channel.countryId,
    originCityId: cityHangzhou.id,
    warehouseId: warehouseIdFor("HGH-WH02"),
    portId: portIdFor(jpChannel.channel.countryId),
    priceListId: jpPriceList.id,
    productName: "棉质家居服",
    pieces: 40,
    dims: [30, 25, 15],
    gross: 180,
    unitPrice: 36,
    declaredValue: 76000,
    departInDays: 5,
    deadlineInDays: 8,
  });

  // 演示已成立拼单：双方各计费 1500kg，合并 2000kg，S=20000
  const combined = calcCombined(
    [
      { pieces: 1, lengthCm: 300, widthCm: 300, heightCm: 100, grossWeightKg: 500, divisor: 6000, originalFreight: "30000" },
      { pieces: 1, lengthCm: 300, widthCm: 100, heightCm: 100, grossWeightKg: 1500, divisor: 6000, originalFreight: "30000" },
    ],
    { divisor: 6000, unitPrice: resolveUnitPrice(usChannel.channel.priceTiers, 2000) ?? 20 },
  );

  const match = await prisma.match.create({
    data: {
      code: "PY20261124001",
      status: "CONFIRMED",
      forwarderId: usChannel.channel.forwarderId,
      channelId: usChannel.channel.id,
      countryId: usChannel.channel.countryId,
      originCityId: cityShenzhen.id,
      freightTotal: combined.freightTotal,
      unitPrice: combined.unitPrice,
      savingChargeKg: combined.savingChargeKg,
      savingTotal: combined.savingTotal,
      platformFee: combined.platformFee,
    },
  });

  const shipments = [s1, s2];
  const userIds = [seller1Id, seller2Id];
  for (let i = 0; i < 2; i += 1) {
    const pricing = combined.parties[i];
    await prisma.matchParty.create({
      data: {
        matchId: match.id,
        shipmentId: shipments[i].id,
        userId: userIds[i],
        originalFreight: pricing.originalFreight,
        netSaving: pricing.netSaving,
        payFreight: pricing.payFreight,
        payPlatform: pricing.payPlatform,
        confirmedAt: new Date(),
      },
    });
    await prisma.shipment.update({
      where: { id: shipments[i].id },
      data: { status: "MATCHED" },
    });
    await prisma.payment.createMany({
      data: [
        {
          matchId: match.id,
          userId: userIds[i],
          type: "PLATFORM_FEE",
          amount: pricing.payPlatform,
          status: "UNPAID",
        },
        {
          matchId: match.id,
          userId: userIds[i],
          type: "FREIGHT",
          amount: pricing.payFreight,
          status: "UNPAID",
        },
      ],
    });
  }

  await prisma.feeSnapshot.create({
    data: {
      matchId: match.id,
      payload: {
        parties: combined.parties.map((p) => ({
          chargeableKg: p.chargeableKg.toFixed(2),
          originalFreight: p.originalFreight.toFixed(2),
          netSaving: p.netSaving.toFixed(2),
          payFreight: p.payFreight.toFixed(2),
          payPlatform: p.payPlatform.toFixed(2),
        })),
        savingChargeKg: combined.savingChargeKg.toFixed(2),
        savingTotal: combined.savingTotal.toFixed(2),
        freightTotal: combined.freightTotal.toFixed(2),
      },
      formula: combined.formula as Prisma.InputJsonValue,
    },
  });

  const startAt = new Date();
  const endAt = new Date(Date.now() + 60 * 86_400_000);
  await prisma.insurance.create({
    data: {
      matchId: match.id,
      policyNo: `PL${match.code}`,
      amount: "210000.00",
      startAt,
      endAt,
      insurerName: "平安产险（示例渠道）",
      coverage: COVERAGE_TEXT,
      externalPolicyId: `EXT-${match.code}`,
      status: "ACTIVE",
    },
  });

  const trackingNo = "MSP20261124001";
  await prisma.matchTrackingRef.create({
    data: { matchId: match.id, forwarderId: usChannel.channel.forwarderId, trackingNo },
  });

  const nodes: { node: string; hoursAgo: number; location: string }[] = [
    { node: "PICKED", hoursAgo: 52, location: "深圳宝安仓" },
    { node: "EXPORT_CLEARED", hoursAgo: 28, location: "盐田港" },
    { node: "IN_TRANSIT", hoursAgo: 6, location: "太平洋航线" },
  ];
  for (const [index, item] of nodes.entries()) {
    await prisma.trackingEvent.create({
      data: {
        matchId: match.id,
        node: item.node,
        rawNode: item.node,
        occurredAt: new Date(Date.now() - item.hoursAgo * 3_600_000),
        location: item.location,
        source: "FORWARDER_API",
        trackingNo,
        externalEventId: `SEED-${match.id}-${index}`,
      },
    });
  }

  const csAgent = await prisma.csAgent.findFirst({ include: { user: true } });
  if (csAgent) {
    const conversation = await prisma.conversation.create({
      data: {
        userId: seller1Id,
        matchId: match.id,
        subject: "关于拼单费用与开船时间的咨询",
        status: "SERVING",
        skillTag: "FEES",
        priority: 2,
        assignedCsId: csAgent.id,
        assignedAt: new Date(Date.now() - 30 * 60_000),
        csOffline: false,
        messages: {
          create: [
            {
              senderId: seller1Id,
              senderRole: "SELLER",
              content: "你好，请问这票拼单的平台服务费什么时候扣？",
              readAt: new Date(),
            },
            {
              senderId: csAgent.userId,
              senderRole: "CS",
              content: "您好，双方确认拼单后即可在订单详情页支付平台服务费，支付成功后才会锁定舱位。",
            },
          ],
        },
      },
    });
    await prisma.csAgent.update({
      where: { id: csAgent.id },
      data: { servingCount: { increment: 1 }, todayAssigned: { increment: 1 } },
    });

    await prisma.conversation.create({
      data: {
        userId: seller2Id,
        subject: "欧洲铁路时效咨询",
        status: "OPEN",
        skillTag: "LOGISTICS",
        priority: 3,
      },
    });
    console.log(`[seed] demo conversation: ${conversation.id}`);
  }

  console.log(`[seed] demo match: ${match.code}`);
}

async function main() {
  await seedGeography();
  await seedCountries();
  await seedPorts();
  await seedWarehouses();
  await seedSensitiveGoods();
  const { seller1, seller2 } = await seedUsers();
  const channelData = await seedForwardersChannels();
  await migrateLegacyPorts();
  await seedDemoBusiness(seller1.id, seller2.id, channelData);
  console.log("[seed] done. 默认密码 Passw0rd!");
}

main()
  .catch((error) => {
    console.error(error);
    process.exit(1);
  })
  .finally(async () => {
    await prisma.$disconnect();
  });
