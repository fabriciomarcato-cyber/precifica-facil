import * as XLSX from 'xlsx';
import { AppSettings } from '../types.ts';
import {
  auditMergedItem,
  generateBlingSampleWorkbook,
  generateMLSampleWorkbook,
  mergeMarketplaceWithBling,
  parseBlingWorkbook,
  parseMercadoLivreSheetWorkbook,
} from '../lib/mergeMarketplaceData.ts';
import { getMercadoLivreShippingFee } from '../lib/calculator.ts';

function assert(condition: unknown, message: string): void {
  if (!condition) {
    throw new Error(`Assertion failed: ${message}`);
  }
}

function assertClose(actual: number, expected: number, tolerance: number, message: string): void {
  if (Math.abs(actual - expected) > tolerance) {
    throw new Error(
      `Assertion failed (${message}): expected ~${expected}, got ${actual}`
    );
  }
}

const defaultSettings: AppSettings = {
  simplesNacional: 6,
  mercadoLivre: {
    classicCommission: 12,
    premiumCommission: 17,
    contributionMargin: 20,
    productWeight: 0.5,
  },
  shopee: {
    sellerType: 'cnpj',
    highVolumeCPF: false,
    inCampaign: false,
    contributionMargin: 20,
  },
  tiktok: {
    affiliateCommission: 0,
    contributionMargin: 20,
  },
  shein: {
    contributionMargin: 20,
    commission: 18,
  },
  instagram: {
    contributionMargin: 25,
    machineFeePercent: 4.99,
    machineFeeFixed: 0,
    pixFeePercent: 0,
    pixFeeFixed: 0,
  },
};

// Monta planilha realista igual a Anuncios-YYYY_MM_DD-HH_mm.xlsx:
// - Aba 1: "Ajuda" (deve ser ignorada)
// - Aba 2: "Oculta" com Hidden=1 (deve ser ignorada)
// - Aba 3: "Anúncios" com IDs internos na linha 1, nomes PT na linha 4, instruções linhas 2/3/5/6, dados linha 7+
const helpSheet = XLSX.utils.aoa_to_sheet([
  ['Ajuda Mercado Livre'],
  ['SKU', 'Preço', 'Preço em promoção'],
  ['NAO-LER-AJUDA', 10, 5],
]);

const hiddenSheet = XLSX.utils.aoa_to_sheet([
  ['SKU', 'PRICE'],
  ['NAO-LER-OCULTA', 20],
]);

// Colunas A..AF (0..31)
const row1Ids = [
  'ITEM_ID', 'VARIATION_ID', 'STATUS', 'TITLE', 'DESCRIPTION', 'CATEGORY', 'CURRENCY', 'QUANTITY', 'CONDITION',
  'PRICE', 'SALE_PRICE', 'TIERED_PRICING_MIN_QTY_1', 'TIERED_PRICING_MAX_QTY_1', 'TIERED_PRICING_PRICE_1',
  'TIERED_PRICING_MIN_QTY_2', 'TIERED_PRICING_PRICE_2', 'TIERED_PRICING_MIN_QTY_3', 'TIERED_PRICING_PRICE_3',
  'TIERED_PRICING_MIN_QTY_4', 'TIERED_PRICING_PRICE_4', 'TIERED_PRICING_MIN_QTY_5', 'TIERED_PRICING_PRICE_5',
  'GTIN', 'SKU', 'CHANNEL', 'LISTING_TYPE', 'FEE_PER_SALE', 'SHIPPING_MODE',
  'SHIPPING_HEIGHT', 'SHIPPING_WIDTH', 'SHIPPING_DEPTH', 'SHIPPING_WEIGHT',
];
const row2Meta = new Array(32).fill('');
row2Meta[0] = 'Exportação oficial Mercado Livre';
const row3Meta = new Array(32).fill('');
const row4Pt = [
  'Código do anúncio', 'Código da variação', 'Status', 'Título', 'Descrição', 'Categoria', 'Moeda', 'Estoque', 'Condição',
  'Preço', 'Preço em promoção', 'Qtd mín. 1', 'Qtd máx. 1', 'Preço de cada unidade',
  'Qtd mín. 2', 'Preço de cada unidade', 'Qtd mín. 3', 'Preço de cada unidade',
  'Qtd mín. 4', 'Preço de cada unidade', 'Qtd mín. 5', 'Preço de cada unidade',
  'EAN', 'SKU', 'Canal', 'Tipo de anúncio', 'Tarifa de venda', 'Modo de envio',
  'Altura (cm)', 'Largura (cm)', 'Profundidade (cm)', 'Peso físico (kg)',
];
// Linha 5-6 de instruções com dados simulando texto que NÃO devem ser lidos como anúncios
const row5Instr = new Array(32).fill('Opcional');
row5Instr[9] = 'Insira um valor numérico';
row5Instr[23] = 'SKU'; // cabeçalho repetido / instrução na linha 5
const row6Instr = new Array(32).fill('-');
row6Instr[23] = 'EXEMPLO-LINHA-6-IGNORADA';
row6Instr[9] = 99.9; // mesmo com número na linha 6, leitura oficial começa na linha 7!

const mkRow = (cfg: {
  titulo: string;
  preco: number | string;
  promo?: number | string;
  t1?: number | string;
  t2?: number | string;
  t3?: number | string;
  t4?: number | string;
  t5?: number | string;
  sku: string;
  tipo?: string;
  tarifa?: number | string;
  altura?: number | string;
  largura?: number | string;
  profundidade?: number | string;
  pesoFisico?: number | string;
}) => {
  const r: (string | number)[] = new Array(32).fill('-');
  r[0] = 'MLB123';
  r[3] = cfg.titulo;
  r[9] = cfg.preco;
  r[10] = cfg.promo ?? '-';
  r[13] = cfg.t1 ?? '-';
  r[15] = cfg.t2 ?? '-';
  r[17] = cfg.t3 ?? '-';
  r[19] = cfg.t4 ?? '-';
  r[21] = cfg.t5 ?? '-';
  r[23] = cfg.sku;
  r[25] = cfg.tipo ?? '-';
  r[26] = cfg.tarifa ?? '-';
  r[28] = cfg.altura ?? '-';
  r[29] = cfg.largura ?? '-';
  r[30] = cfg.profundidade ?? '-';
  r[31] = cfg.pesoFisico ?? '-';
  return r;
};

const anunciosSheet = XLSX.utils.aoa_to_sheet([
  row1Ids,
  row2Meta,
  row3Meta,
  row4Pt,
  row5Instr,
  row6Instr,
  // Linha 7: Atacado menor que Promoção e Normal; Tarifa explícita "14%" -> 14%
  mkRow({
    titulo: 'Garrafa Atacado Menor Preço',
    preco: '109,90',
    promo: 99.9,
    t1: 89.9,
    t2: '-',
    t3: 75.5,
    t4: 82.0,
    t5: '-',
    sku: '  garrafa-inox-1l ',
    tipo: 'Premium',
    tarifa: '14%',
    altura: 20,
    largura: 15,
    profundidade: 10, // vol = 0.500 kg <= 2 -> usa peso físico Bling (0.650 kg)
    pesoFisico: 0.7,
  }),
  // Linha 8: Promoção menor que Normal; Volumétrico > 2kg (40*30*20/6000 = 4.000 kg) vence Físico Bling (1.250 kg); Tarifa 0 -> fallback Premium (17%)
  mkRow({
    titulo: 'Mochila Volumétrica',
    preco: 139.9,
    promo: 112.0,
    sku: 'MOCHILA-EXEC-01',
    tipo: 'Premium',
    tarifa: 0,
    altura: 40,
    largura: 30,
    profundidade: 20,
    pesoFisico: 1.25,
  }),
  // Linha 9: Preço Normal com "-" nas demais; Tarifa decimal 0.135 -> 13.5%; Volumétrico exatamente na fronteira 5.000 kg (30*20*50/6000)
  mkRow({
    titulo: 'Luminária Fronteira Volumétrica 5kg',
    preco: 49.9,
    sku: 'LUMINARIA-TOUCH',
    tipo: 'Clássico',
    tarifa: 0.135,
    altura: 30,
    largura: 20,
    profundidade: 50,
    pesoFisico: 0.42,
  }),
  // Linha 10: SKU ausente no Bling -> usa Peso físico da planilha (0.850 kg), Tarifa "-" -> fallback Clássico (12%)
  mkRow({
    titulo: 'Produto Sem Bling Peso Planilha',
    preco: 89.9,
    sku: 'ML-NOVO-SEM-BLING',
    tipo: 'Clássico',
    tarifa: '-',
    altura: 10,
    largura: 10,
    profundidade: 10, // vol = 0.167 kg <= 2 -> usa peso físico da planilha (0.850 kg)
    pesoFisico: '0,850',
  }),
  // Linha 11: Ignorar linha sem SKU
  mkRow({
    titulo: 'Sem SKU',
    preco: 50,
    sku: '',
  }),
  // Linha 12: Ignorar linha sem preço válido
  mkRow({
    titulo: 'Sem Preço Válido',
    preco: '-',
    promo: '-',
    sku: 'FONE-BT-TWS',
  }),
]);

// Simula !ref truncado para garantir que extractFullSheetRows recupere todas as colunas/linhas
anunciosSheet['!ref'] = 'A1:Z6';

const wb = XLSX.utils.book_new();
XLSX.utils.book_append_sheet(wb, helpSheet, 'Ajuda');
XLSX.utils.book_append_sheet(wb, hiddenSheet, 'Oculta');
XLSX.utils.book_append_sheet(wb, anunciosSheet, 'Anúncios');
wb.Workbook = {
  Sheets: [
    { name: 'Ajuda', Hidden: 0 },
    { name: 'Oculta', Hidden: 1 },
    { name: 'Anúncios', Hidden: 0 },
  ],
};

const parsedML = parseMercadoLivreSheetWorkbook(wb);
assert(parsedML.errors.length === 0, `Unexpected ML parse errors: ${parsedML.errors.join('; ')}`);
assert(parsedML.rows.length === 4, `Expected 4 valid rows from Anúncios row 7+, got ${parsedML.rows.length}`);
assert(
  !parsedML.rows.some((r) => r.skuOriginal.includes('AJUDA') || r.skuOriginal.includes('OCULTA') || r.skuOriginal.includes('LINHA-6')),
  'Should ignore Ajuda, hidden sheets, and row 6 instructions'
);

const blingParsed = parseBlingWorkbook(generateBlingSampleWorkbook());
const mergedML = mergeMarketplaceWithBling({
  channel: 'mercadolivre',
  blingMap: blingParsed.blingMap,
  mlRows: parsedML.rows,
  fallbackWeightKg: 0.5,
});

assert(mergedML.summary.totalAnuncios === 4, 'Total 4 ML ads merged');
assert(mergedML.summary.totalSemCustoBling === 1, '1 SEM_CUSTO_BLING item');

// Valida Linha 7: Atacado 75.50 venceu 99.90 e 109.90, Bling physical 0.650 kg venceu volumetric 0.500 kg (<= 2 kg), tarifa 14%
const garrafa = mergedML.items.find((i) => i.skuNormalizado === 'GARRAFA-INOX-1L')!;
assertClose(garrafa.precoFinalVenda, 75.5, 0.001, 'Wholesale minimum price 75.50');
assert(garrafa.fontePreco === 'atacado' && garrafa.emAtacado === true, 'Fonte atacado signaled');
assertClose(garrafa.pesoVolumetricoKg ?? 0, 0.5, 0.001, 'Volumetric weight 0.500 kg');
assertClose(garrafa.pesoCalculoUsado, 0.65, 0.001, '<=2kg volumetric keeps Bling physical 0.650 kg');
const auditedGarrafa = auditMergedItem(garrafa, defaultSettings, {
  taxPercent: 6,
  targetMarginPercent: 20,
  mlListingType: 'classico',
  mlClassicCommission: 12,
  mlPremiumCommission: 17,
  fallbackWeightKg: 0.5,
  shopeeInCampaign: false,
});
assertClose(auditedGarrafa.comissaoPercent, 14, 0.01, 'Sheet FEE_PER_SALE 14% applied');

// Valida Linha 8: Promo 112.00, Volumétrico 4.000 kg (> 2 kg e > 1.250 kg) aplicado no frete, Tarifa 0 -> fallback Premium 17%
const mochila = mergedML.items.find((i) => i.skuNormalizado === 'MOCHILA-EXEC-01')!;
assertClose(mochila.precoFinalVenda, 112.0, 0.001, 'Promo price 112.00');
assert(mochila.fontePreco === 'promocao' && mochila.emPromocao === true, 'Fonte promocao signaled');
assertClose(mochila.pesoVolumetricoKg ?? 0, 4.0, 0.001, 'Volumetric 4.000 kg');
assertClose(mochila.pesoCalculoUsado, 4.0, 0.001, '>2kg volumetric overrides physical 1.250 kg');
const auditedMochila = auditMergedItem(mochila, defaultSettings, {
  taxPercent: 6,
  targetMarginPercent: 20,
  mlListingType: 'classico',
  mlClassicCommission: 12,
  mlPremiumCommission: 17,
  fallbackWeightKg: 0.5,
  shopeeInCampaign: false,
});
assertClose(auditedMochila.comissaoPercent, 17, 0.01, 'Tarifa 0 falls back to Premium 17%');
assertClose(
  auditedMochila.freteTaxaValor,
  getMercadoLivreShippingFee(112.0, 4.0),
  0.01,
  'ML shipping uses 4.000 kg volumetric boundary tier'
);

// Valida Linha 9: Volumétrico 5.000 kg entra na faixa seguinte (5-6 kg = R$ 10,35 a R$ 49,90), Tarifa 0.135 -> 13.5%
const luminaria = mergedML.items.find((i) => i.skuNormalizado === 'LUMINARIA-TOUCH')!;
assertClose(luminaria.pesoVolumetricoKg ?? 0, 5.0, 0.001, 'Volumetric 5.000 kg');
assertClose(luminaria.pesoCalculoUsado, 5.0, 0.001, 'Considered weight 5.000 kg');
const auditedLuminaria = auditMergedItem(luminaria, defaultSettings, {
  taxPercent: 6,
  targetMarginPercent: 20,
  mlListingType: 'premium',
  mlClassicCommission: 12,
  mlPremiumCommission: 17,
  fallbackWeightKg: 0.5,
  shopeeInCampaign: false,
});
assertClose(auditedLuminaria.comissaoPercent, 13.5, 0.01, 'Decimal FEE_PER_SALE 0.135 -> 13.5%');
assertClose(auditedLuminaria.freteTaxaValor, 10.35, 0.01, '5.000 kg enters 5-6 kg tier (R$ 10,35)');

// Valida Linha 10: Sem Bling -> usa Peso físico da planilha (0.850 kg) e fallback Clássico (12%)
const semBling = mergedML.items.find((i) => i.skuNormalizado === 'ML-NOVO-SEM-BLING')!;
assert(semBling.statusCruzamento === 'SEM_CUSTO_BLING', 'Missing Bling flagged');
assertClose(semBling.pesoCalculoUsado, 0.85, 0.001, 'Sheet SHIPPING_WEIGHT 0.850 kg used when Bling missing');
const auditedSemBling = auditMergedItem(semBling, defaultSettings, {
  taxPercent: 6,
  targetMarginPercent: 20,
  mlListingType: 'premium',
  mlClassicCommission: 12,
  mlPremiumCommission: 17,
  fallbackWeightKg: 0.5,
  shopeeInCampaign: false,
});
assertClose(auditedSemBling.comissaoPercent, 12, 0.01, 'Tarifa "-" falls back to Clássico 12%');

// Valida gerador de modelo ML
const sampleML = parseMercadoLivreSheetWorkbook(generateMLSampleWorkbook());
assert(sampleML.errors.length === 0, `Sample ML errors: ${sampleML.errors.join('; ')}`);
assert(sampleML.rows.length === 5, `Expected 5 sample ML rows, got ${sampleML.rows.length}`);

console.log('ALL MERCADO LIVRE BATCH IMPORT & VOLUMETRIC AUDIT CHECKS PASSED');
