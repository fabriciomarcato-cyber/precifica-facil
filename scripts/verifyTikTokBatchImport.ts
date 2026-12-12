import * as XLSX from 'xlsx';
import { AppSettings, Platform } from '../types.ts';
import {
  auditMergedItem,
  generateBlingSampleWorkbook,
  generateTikTokSampleWorkbook,
  mergeMarketplaceWithBling,
  parseBlingWorkbook,
  parseTikTokShopWorkbook,
} from '../lib/mergeMarketplaceData.ts';
import {
  calculateIndividualPrices,
  calculateMaxCost,
  simulateMargin,
} from '../lib/calculator.ts';
import { auditAutoPriceItem } from '../lib/autoPriceConference.ts';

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

// 1. Test raw TikTok Shop sheet (Row 3 headers, Rows 4-5 notices, Col C/F/G, long Col H header)
const rawAoA: (string | number)[][] = [
  ['TikTok Shop Export', '', '', '', '', '', '', ''],
  ['Gerado automaticamente', '', '', '', '', '', '', ''],
  [
    'ID do produto', // A (0)
    'Categoria', // B (1)
    'Nome do produto', // C (2)
    'ID SKU', // D (3)
    'Variação', // E (4)
    'Preço de varejo (moeda local)', // F (5)
    'SKU do vendedor', // G (6)
    'Descrição detalhada das especificações técnicas e observações regulatórias de envio do produto no marketplace', // H (7) > 80 chars
  ],
  ['Não editável', 'Não editável', 'Obrigatório', 'Não editável', 'Opcional', 'Obrigatório', 'Opcional', 'Opcional'],
  [
    'ID',
    'Cat',
    'Título',
    'Variant',
    'Var',
    'Insira o preço do produto ou da variante. NÃO inclua nenhum símbolo de moeda.',
    'Insira o SKU interno.',
    '',
  ],
  ['101', '600', 'Fone Bluetooth TWS', 'v1', 'Preto', '39.95', '  fone-bt-tws  ', ''],
  ['102', '600', 'Kit Cabos USB-C', 'v2', 'Padrão', '34,9', 'KIT-CABO-USBC', ''],
  ['103', '600', '', 'v3', 'Único', '109.9', 'GARRAFA-INOX-1L', ''],
  ['104', '600', 'Produto Sem Bling', 'v4', 'Azul', 49.9, 'SEM-CADASTRO-TT', ''],
  ['105', '600', 'Linha Sem SKU', 'v5', 'Verde', '29.90', '', ''],
  ['106', '600', 'Linha Preço Inválido', 'v6', 'Rosa', 'Obrigatório', 'LUMINARIA-TOUCH', ''],
];

const rawWs = XLSX.utils.aoa_to_sheet(rawAoA);
const rawWb = XLSX.utils.book_new();
XLSX.utils.book_append_sheet(rawWb, rawWs, 'Produtos');

const parsedRaw = parseTikTokShopWorkbook(rawWb);
assert(parsedRaw.errors.length === 0, `Unexpected parser errors: ${parsedRaw.errors.join(', ')}`);
assert(parsedRaw.rows.length === 4, `Expected 4 valid rows, got ${parsedRaw.rows.length}`);

assert(parsedRaw.rows[0].skuNormalizado === 'FONE-BT-TWS', 'SKU normalized trim/uppercase');
assertClose(parsedRaw.rows[0].precoVarejo, 39.95, 0.001, 'Price 39.95');
assert(parsedRaw.rows[0].nomeProduto === 'Fone Bluetooth TWS', 'Product name Col C');

assert(parsedRaw.rows[1].skuNormalizado === 'KIT-CABO-USBC', 'SKU 2');
assertClose(parsedRaw.rows[1].precoVarejo, 34.9, 0.001, 'Comma price 34,9');

assert(parsedRaw.rows[2].skuNormalizado === 'GARRAFA-INOX-1L', 'SKU 3');
assertClose(parsedRaw.rows[2].precoVarejo, 109.9, 0.001, 'Dot price 109.9');
assert(parsedRaw.rows[2].nomeProduto === '', 'Empty Col C preserved before Bling fallback');

assert(parsedRaw.rows[3].skuNormalizado === 'SEM-CADASTRO-TT', 'SKU 4');
assertClose(parsedRaw.rows[3].precoVarejo, 49.9, 0.001, 'Numeric cell price 49.9');

// 2. Test dynamic header detection when shifted down with blank rows above
const shiftedAoA: (string | number)[][] = [
  ['', '', '', '', '', '', ''],
  ['Relatório TikTok Shop', '', '', '', '', '', ''],
  ['', '', '', '', '', '', ''],
  ['', '', '', '', '', '', ''],
  ['ID', 'Cat', 'Nome do produto', 'SKU ID', 'Var', 'Preço de varejo (moeda local)', 'SKU do vendedor'],
  ['Não editável', 'Não editável', 'Obrigatório', 'Não editável', 'Opcional', 'Obrigatório', 'Opcional'],
  ['201', '600', 'Luminária Touch', 'v1', 'Branca', '59,90', 'luminaria-touch'],
];
const shiftedWs = XLSX.utils.aoa_to_sheet(shiftedAoA);
const shiftedWb = XLSX.utils.book_new();
XLSX.utils.book_append_sheet(shiftedWb, shiftedWs, 'Sheet1');
const parsedShifted = parseTikTokShopWorkbook(shiftedWb);
assert(parsedShifted.rows.length === 1, 'Shifted header row detected dynamically');
assertClose(parsedShifted.rows[0].precoVarejo, 59.9, 0.001, 'Shifted row price 59.9');

// 2b. Test multi-sheet workbook (Sheet 1 = Instruções with header names, Sheet 2 = Template with products)
// plus misleading "Preço mínimo" in Col D and trailing "BRL" currency
const instrAoA: (string | number)[][] = [
  ['Guia de Preenchimento TikTok Shop', '', ''],
  ['Coluna C', 'Coluna F', 'Coluna G'],
  ['Nome do produto', 'Preço de varejo (moeda local)', 'SKU do vendedor'],
  ['Insira o nome', 'Insira somente números', 'Informe o SKU do Bling'],
];
const productsSheetAoA: (string | number)[][] = [
  ['TikTok Shop Export', '', '', '', '', '', ''],
  ['v2', '', '', '', '', '', ''],
  ['ID', 'Cat', 'Nome do produto', 'Preço mínimo', 'Var', 'Preço de varejo (moeda local)', 'SKU do vendedor'],
  ['Não editável', 'Não editável', 'Obrigatório', 'Opcional', 'Opcional', 'Obrigatório', 'Opcional'],
  ['', '', '', '', '', 'Insira o preço...', ''],
  ['301', '600', 'Produto Multi-Aba', '', 'Padrão', '39.95 BRL', 'FONE-BT-TWS'],
  ['302', '600', 'Produto Milhar', '', 'Padrão', '1 299,90', 'GARRAFA-INOX-1L'],
];
const multiWb = XLSX.utils.book_new();
XLSX.utils.book_append_sheet(multiWb, XLSX.utils.aoa_to_sheet(instrAoA), 'Instruções');
XLSX.utils.book_append_sheet(multiWb, XLSX.utils.aoa_to_sheet(productsSheetAoA), 'Template');
const parsedMulti = parseTikTokShopWorkbook(multiWb);
assert(parsedMulti.errors.length === 0, `Multi-sheet errors: ${parsedMulti.errors.join(', ')}`);
assert(parsedMulti.rows.length === 2, `Expected 2 rows from Sheet 2, got ${parsedMulti.rows.length}`);
assertClose(parsedMulti.rows[0].precoVarejo, 39.95, 0.001, 'Trailing BRL price 39.95');
assertClose(parsedMulti.rows[1].precoVarejo, 1299.9, 0.001, 'Space thousand price 1 299,90');

// 2c. Test truncated ws['!ref'] (stale <dimension ref="A1:G5"/> while rows 6+ exist)
const truncatedWs = XLSX.utils.aoa_to_sheet(productsSheetAoA);
truncatedWs['!ref'] = 'A1:G5';
const truncatedWb = XLSX.utils.book_new();
XLSX.utils.book_append_sheet(truncatedWb, truncatedWs, 'Template');
const parsedTruncated = parseTikTokShopWorkbook(truncatedWb);
assert(
  parsedTruncated.rows.length === 2,
  `Expected 2 rows recovered beyond truncated !ref, got ${parsedTruncated.rows.length}`
);

// 3. Test Bling merge & TikTok fee/margin audit
const blingParsed = parseBlingWorkbook(generateBlingSampleWorkbook());
const merged = mergeMarketplaceWithBling({
  channel: 'tiktok',
  blingMap: blingParsed.blingMap,
  tiktokRows: parsedRaw.rows,
  fallbackWeightKg: 0.5,
});

assert(merged.summary.totalAnuncios === 4, 'Total merged TikTok ads');
assert(merged.summary.totalSemCustoBling === 1, '1 SEM_CUSTO_BLING item');
assert(merged.summary.totalCruzadosOk === 3, '3 matched Bling items');

// Verify Bling fallback title for empty Col C
const garrafaMerged = merged.items.find((i) => i.skuNormalizado === 'GARRAFA-INOX-1L');
assert(garrafaMerged !== undefined, 'Garrafa item present');
assert(
  garrafaMerged!.titulo === 'Garrafa Térmica Inox 1 Litro Parede Dupla',
  `Expected Bling Descrição fallback, got "${garrafaMerged!.titulo}"`
);

// Audit item < R$ 50 (39.95 -> 10% + R$ 4,00) without affiliate
const foneMerged = merged.items.find((i) => i.skuNormalizado === 'FONE-BT-TWS')!;
const auditedFoneNoAff = auditMergedItem(foneMerged, defaultSettings, {
  taxPercent: 6,
  targetMarginPercent: 20,
  mlListingType: 'classico',
  mlClassicCommission: 12,
  mlPremiumCommission: 17,
  fallbackWeightKg: 0.5,
  shopeeInCampaign: false,
  tiktokAffiliateCommission: 0,
});
assertClose(auditedFoneNoAff.comissaoPercent, 10, 0.01, '<50 base commission 10%');
assertClose(auditedFoneNoAff.comissaoBasePercent ?? 0, 10, 0.01, '<50 comissaoBasePercent 10%');
assertClose(auditedFoneNoAff.comissaoAfiliadoPercent ?? 0, 0, 0.01, '<50 affiliate 0%');
assertClose(auditedFoneNoAff.freteTaxaValor, 4.0, 0.01, '<50 fixed fee R$ 4,00');
assertClose(auditedFoneNoAff.comissaoValor, 3.995, 0.02, '<50 commission value');

// Audit item < R$ 50 (39.95 -> 10% + R$ 4,00) + 6% affiliate => 16% + R$ 4,00, Simples 4%, Meta 22%
const auditedFoneWithAff6 = auditMergedItem(foneMerged, defaultSettings, {
  taxPercent: 4,
  targetMarginPercent: 22,
  mlListingType: 'classico',
  mlClassicCommission: 12,
  mlPremiumCommission: 17,
  fallbackWeightKg: 0.5,
  shopeeInCampaign: false,
  tiktokAffiliateCommission: 6,
});
assertClose(auditedFoneWithAff6.comissaoBasePercent ?? 0, 10, 0.01, '<50 base 10%');
assertClose(auditedFoneWithAff6.comissaoAfiliadoPercent ?? 0, 6, 0.01, '<50 affiliate 6%');
assertClose(auditedFoneWithAff6.comissaoPercent, 16, 0.01, '<50 total 16%');
assertClose(auditedFoneWithAff6.comissaoBaseValor ?? 0, 4.0, 0.01, '<50 base R$');
assertClose(auditedFoneWithAff6.comissaoAfiliadoValor ?? 0, 2.4, 0.01, '<50 affiliate R$');
assertClose(auditedFoneWithAff6.comissaoValor, 6.39, 0.01, '<50 total commission R$');
assertClose(auditedFoneWithAff6.freteTaxaValor, 4.0, 0.01, '<50 fixed fee R$ 4,00');
assertClose(auditedFoneWithAff6.impostoValor, 39.95 * 0.04, 0.01, '<50 Simples 4%');
assertClose(auditedFoneWithAff6.precoSugerido, (32.5 + 6.0) / (1 - 0.22 - 0.06 - 0.06 - 0.04), 0.02, 'Suggested >=50 tier');

// Audit item >= R$ 50 (109.90 -> 6% + R$ 6,00) + 5% affiliate => 11% + R$ 6,00
const auditedGarrafaWithAff = auditMergedItem(garrafaMerged!, defaultSettings, {
  taxPercent: 6,
  targetMarginPercent: 20,
  mlListingType: 'classico',
  mlClassicCommission: 12,
  mlPremiumCommission: 17,
  fallbackWeightKg: 0.5,
  shopeeInCampaign: false,
  tiktokAffiliateCommission: 5,
});
assertClose(auditedGarrafaWithAff.comissaoPercent, 11, 0.01, '>=50 commission 6% + 5% aff = 11%');
assertClose(auditedGarrafaWithAff.comissaoBasePercent ?? 0, 6, 0.01, '>=50 base 6%');
assertClose(auditedGarrafaWithAff.comissaoAfiliadoPercent ?? 0, 5, 0.01, '>=50 affiliate 5%');
assertClose(auditedGarrafaWithAff.comissaoAfiliadoValor ?? 0, 109.9 * 0.05, 0.02, '>=50 affiliate R$');
assertClose(auditedGarrafaWithAff.freteTaxaValor, 6.0, 0.01, '>=50 fixed fee R$ 6,00');
assertClose(auditedGarrafaWithAff.impostoValor, 109.9 * 0.06, 0.02, 'Simples Nacional 6%');
assert(auditedGarrafaWithAff.precoSugerido > 0, 'Suggested price calculated');

// Verify unit calculator & auto-price conference include TikTok affiliate commission
const affSettings: AppSettings = {
  ...defaultSettings,
  simplesNacional: 4,
  tiktok: { contributionMargin: 22, affiliateCommission: 6 },
};
const unitPrices = calculateIndividualPrices(32.5, 0.5, affSettings);
const ttUnit = unitPrices.find((r) => r.platform === Platform.TIKTOK_SHOP)!;
assertClose(ttUnit.commissionPercent ?? 0, 12, 0.01, 'Unit calc >=50 6% + 6% aff');
assertClose(ttUnit.sellingPrice ?? 0, 62.1, 0.02, 'Unit calc price 62.10');

const simUnit = simulateMargin(15, 39.9, 0.5, affSettings).find((r) => r.platform === Platform.TIKTOK_SHOP)!;
assertClose(simUnit.commissionPercent ?? 0, 16, 0.01, 'Unit sim <50 10% + 6% aff');
assertClose(simUnit.grossProfit, 12.92, 0.02, 'Unit sim profit 12.92');

const invUnit = calculateMaxCost(79.9, 0.5, affSettings).find((r) => r.platform === Platform.TIKTOK_SHOP)!;
assertClose(invUnit.commissionPercent ?? 0, 12, 0.01, 'Unit inverse >=50 6% + 6% aff');

const autoItem = auditAutoPriceItem(
  {
    id: 'test-tt',
    sku: 'FONE-BT-TWS',
    marketplaceId: 'TT-1',
    title: 'Fone',
    channel: 'tiktok',
    cost: 32.5,
    weightKg: 0.5,
    currentPrice: 79.9,
  },
  defaultSettings,
  5,
  { tiktok: 22 },
  6
);
assertClose(autoItem.currentCommissionPercent, 12, 0.01, 'AutoPrice TikTok 12%');
assertClose(autoItem.currentBaseCommissionPercent ?? 0, 6, 0.01, 'AutoPrice TikTok base 6%');
assertClose(autoItem.currentAffiliateCommissionPercent ?? 0, 6, 0.01, 'AutoPrice TikTok affiliate 6%');

// 4. Test sample generator round-trip
const sampleParsed = parseTikTokShopWorkbook(generateTikTokSampleWorkbook());
assert(
  sampleParsed.rows.length === 6,
  `Expected 6 valid rows in sample workbook, got ${sampleParsed.rows.length}`
);

console.log('ALL TIKTOK BATCH IMPORT & AUDIT CHECKS PASSED');
