import * as XLSX from 'xlsx';
import { AppSettings, Platform } from '../types';
import {
  calculateMercadoLivrePrice,
  calculateShopeePrice,
  calculateTikTokShopPrice,
  getTikTokShopFeeComponents,
  simulateMargin,
} from './calculator';

export type BatchChannel = 'shopee' | 'mercadolivre' | 'tiktok';
export type MLListingType = 'classico' | 'premium';
export type CruzamentoStatus = 'OK' | 'SEM_CUSTO_BLING';
export type MarginAuditStatus = 'saudavel' | 'alerta' | 'prejuizo';

export interface BlingProductRecord {
  skuNormalizado: string;
  skuOriginal: string;
  descricao: string;
  precoCusto: number;
  estoqueFisico: number;
  pesoBruto: number; // em kg
}

export interface ShopeeCommonRow {
  skuNormalizado: string;
  skuOriginal: string;
  nomeProduto: string;
  precoComum: number;
}

export interface ShopeePromoParseResult {
  promoMap: Map<string, number>;
  totalRows: number;
}

export type PriceSourceType = 'normal' | 'promocao' | 'atacado';
export type WeightSourceType = 'fisico' | 'volumetrico' | 'padrao';

export interface MercadoLivreSheetRow {
  skuNormalizado: string;
  skuOriginal: string;
  titulo: string;
  precoComum: number;
  precoPromocao: number;
  precoAtacadoMinimo?: number;
  precosAtacado?: number[];
  precoFinalPlanilha: number;
  fontePreco: PriceSourceType;
  tarifaPlanilhaPercent?: number;
  tipoAnuncio?: MLListingType;
  alturaCm?: number;
  larguraCm?: number;
  profundidadeCm?: number;
  pesoFisicoPlanilhaKg?: number;
  pesoVolumetricoKg?: number;
}

export interface TikTokShopSheetRow {
  skuNormalizado: string;
  skuOriginal: string;
  nomeProduto: string;
  precoVarejo: number;
}

export interface MergedMarketplaceItem {
  id: string;
  channel: BatchChannel;
  sku: string;
  skuNormalizado: string;
  titulo: string;
  precoComum: number;
  precoPromocao: number;
  precoAtacadoMinimo?: number;
  fontePreco?: PriceSourceType;
  precoFinalVenda: number;
  precoOriginalImportado?: number;
  precoSimulado?: boolean;
  emPromocao: boolean;
  emAtacado?: boolean;
  precoCusto: number;
  estoqueFisico: number;
  pesoBruto: number;
  pesoFisicoPlanilha?: number;
  pesoFisicoOrigem?: 'bling' | 'planilha' | 'nenhum';
  alturaCm?: number;
  larguraCm?: number;
  profundidadeCm?: number;
  pesoVolumetricoKg?: number;
  pesoCalculoUsado: number;
  criterioPesoFrete?: WeightSourceType;
  semPesoBling: boolean;
  statusCruzamento: CruzamentoStatus;
  tarifaPlanilhaPercent?: number;
  tipoAnuncioML?: MLListingType;
}

export interface AuditedBatchItem extends MergedMarketplaceItem {
  tipoAnuncioAplicado?: MLListingType;
  comissaoPercent: number;
  comissaoValor: number;
  comissaoBasePercent?: number;
  comissaoBaseValor?: number;
  comissaoAfiliadoPercent?: number;
  comissaoAfiliadoValor?: number;
  freteTaxaValor: number;
  impostoPercent: number;
  impostoValor: number;
  lucroBruto: number;
  margemRealPercent: number;
  precoSugerido: number;
  pontoEquilibrio: number;
  statusMargem: MarginAuditStatus;
}

export interface MergeSummary {
  totalAnuncios: number;
  totalEmPromocao: number;
  totalSemCustoBling: number;
  totalCruzadosOk: number;
}

export interface AuditBatchParams {
  taxPercent: number;
  targetMarginPercent: number;
  mlListingType: MLListingType;
  mlClassicCommission: number;
  mlPremiumCommission: number;
  fallbackWeightKg: number;
  shopeeInCampaign: boolean;
  tiktokAffiliateCommission?: number;
}

/**
 * Normaliza chaves de SKU removendo espaços extras e padronizando em caixa alta.
 */
export function normalizeSkuKey(sku: unknown): string {
  if (sku === null || sku === undefined) return '';
  return String(sku).trim().replace(/\s+/g, ' ').toUpperCase();
}

/**
 * Normaliza cabeçalhos de planilhas removendo BOM, quebras de linha (\r, \n),
 * múltiplos espaços, acentos/diacríticos e convertendo para minúsculas.
 */
export function normalizeHeaderText(header: unknown): string {
  if (header === null || header === undefined) return '';
  return String(header)
    .replace(/\uFEFF/g, '')
    .replace(/[\r\n]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase();
}

/**
 * Normaliza o valor da coluna "Tipo de anúncio" do Mercado Livre
 * removendo espaços extras, acentos e diferenças de caixa.
 */
export function normalizeMLListingType(rawValue: unknown): MLListingType | undefined {
  if (rawValue === null || rawValue === undefined) return undefined;
  const norm = normalizeHeaderText(rawValue);
  if (!norm) return undefined;
  if (norm.includes('premium')) return 'premium';
  if (norm.includes('classico') || norm.includes('classic')) return 'classico';
  return undefined;
}

/**
 * Converte valores monetários e numéricos em formato brasileiro
 * (ex.: "R$ 29,90", "1.250,50", vírgula decimal) ou padrão JS/Excel para number seguro.
 */
export function parseBrazilianNumber(value: unknown): number {
  if (value === null || value === undefined || value === '') return 0;
  if (typeof value === 'number') {
    return Number.isFinite(value) ? value : 0;
  }

  let str = String(value).trim();
  if (!str) return 0;

  const isNegative = str.startsWith('-') || /\-\s*R\$/.test(str);
  str = str.replace(/R\$/gi, '').replace(/[^\d.,]/g, '');
  if (!str) return 0;

  const hasComma = str.includes(',');
  const hasDot = str.includes('.');

  if (hasComma && hasDot) {
    if (str.lastIndexOf(',') > str.lastIndexOf('.')) {
      // Formato brasileiro: "1.250,50"
      str = str.replace(/\./g, '').replace(',', '.');
    } else {
      // Formato americano: "1,250.50"
      str = str.replace(/,/g, '');
    }
  } else if (hasComma) {
    // Decimal com vírgula: "29,90" ou "0,450"
    str = str.replace(',', '.');
  } else if (hasDot) {
    const dotCount = (str.match(/\./g) || []).length;
    if (dotCount > 1) {
      // Múltiplos pontos como separador de milhar: "1.250.000"
      str = str.replace(/\./g, '');
    }
  }

  const num = parseFloat(str);
  if (Number.isNaN(num) || !Number.isFinite(num)) return 0;
  return isNegative ? -num : num;
}

/**
 * Converte estritamente uma célula monetária/numérica em `number | null`.
 * Aceita ponto ou vírgula decimal, separadores de milhar, prefixo "R$"/"BRL" e espaços extras.
 * Retorna `null` para células vazias ou textos de instrução (ex.: "Insira de 1.00 a 500000.00", "Opcional").
 */
export function parseStrictPriceValue(value: unknown): number | null {
  if (value === null || value === undefined || value === '') return null;
  if (typeof value === 'number') {
    return Number.isFinite(value) ? value : null;
  }

  let str = String(value).trim();
  if (!str) return null;

  let isNegative = false;
  if (str.startsWith('-')) {
    isNegative = true;
    str = str.slice(1).trim();
  } else if (str.startsWith('+')) {
    str = str.slice(1).trim();
  }

  str = str
    .replace(/^(?:R\$|BRL)\s*/i, '')
    .replace(/\s*(?:R\$|BRL)$/i, '')
    .trim();
  if (!str) return null;

  if (str.startsWith('-')) {
    isNegative = true;
    str = str.slice(1).trim();
  }

  // Remove espaço separador de milhar (ex.: "1 299,90") somente quando formato válido
  if (/^\d{1,3}(?:\s\d{3})+(?:[.,]\d+)?$/.test(str)) {
    str = str.replace(/\s+/g, '');
  }

  if (!/^[\d.,]+$/.test(str) || !/\d/.test(str) || /^[.,]+$/.test(str)) {
    return null;
  }

  const hasComma = str.includes(',');
  const hasDot = str.includes('.');

  if (hasComma && hasDot) {
    if (str.lastIndexOf(',') > str.lastIndexOf('.')) {
      if (!/^\d{1,3}(?:\.\d{3})*,\d+$/.test(str)) return null;
      str = str.replace(/\./g, '').replace(',', '.');
    } else {
      if (!/^\d{1,3}(?:,\d{3})*\.\d+$/.test(str)) return null;
      str = str.replace(/,/g, '');
    }
  } else if (hasComma) {
    const commaCount = (str.match(/,/g) || []).length;
    if (commaCount > 1) {
      if (!/^\d{1,3}(?:,\d{3})+$/.test(str)) return null;
      str = str.replace(/,/g, '');
    } else {
      str = str.replace(',', '.');
    }
  } else if (hasDot) {
    const dotCount = (str.match(/\./g) || []).length;
    if (dotCount > 1) {
      if (!/^\d{1,3}(?:\.\d{3})+$/.test(str)) return null;
      str = str.replace(/\./g, '');
    }
  }

  const num = parseFloat(str);
  if (Number.isNaN(num) || !Number.isFinite(num)) return null;
  return isNegative ? -num : num;
}

/**
 * Converte o Peso Bruto do Bling (em kg). Aceita "0,350", "1.25", ou texto explícito com "g" (ex: "350g" -> 0.35kg).
 */
export function parseBlingWeightKg(value: unknown): number {
  if (value === null || value === undefined || value === '') return 0;
  if (typeof value === 'number') {
    return Number.isFinite(value) && value > 0 ? value : 0;
  }
  const raw = String(value).trim().toLowerCase();
  if (!raw) return 0;
  const hasExplicitGrams = /\d\s*g\b/.test(raw) && !raw.includes('kg');
  const num = parseBrazilianNumber(raw);
  if (num <= 0) return 0;
  return hasExplicitGrams ? num / 1000 : num;
}

function parsePercentCell(value: unknown): number | undefined {
  if (value === null || value === undefined || value === '') return undefined;
  if (typeof value === 'number') {
    if (!Number.isFinite(value) || value <= 0) return undefined;
    return value > 0 && value <= 1 ? Math.round(value * 10000) / 100 : value;
  }
  const rawStr = String(value).trim();
  if (!rawStr || rawStr === '-') return undefined;
  const hasPercentSign = rawStr.includes('%');
  const strictNum = parseStrictPriceValue(rawStr.replace(/%/g, '').trim());
  if (strictNum === null || strictNum <= 0) return undefined;
  if (strictNum > 0 && strictNum <= 1 && !hasPercentSign) {
    return Math.round(strictNum * 10000) / 100;
  }
  return strictNum;
}

function parsePositiveMetric(value: unknown): number {
  if (value === null || value === undefined || value === '') return 0;
  if (typeof value === 'number') {
    return Number.isFinite(value) && value > 0 ? value : 0;
  }
  const rawStr = String(value).trim();
  if (!rawStr || rawStr === '-') return 0;
  const isMm = /\d\s*mm\b/i.test(rawStr) && !/\bcm\b/i.test(rawStr);
  const cleaned = rawStr.replace(/\s*(cm|mm|kg)$/i, '').trim();
  const parsed = parseStrictPriceValue(cleaned);
  if (parsed === null || parsed <= 0) return 0;
  return isMm ? parsed / 10 : parsed;
}

function parseCombinedDimensionsCm(
  value: unknown
): { alturaCm: number; larguraCm: number; profundidadeCm: number } | null {
  if (value === null || value === undefined) return null;
  const rawStr = String(value).trim();
  if (!rawStr || rawStr === '-') return null;
  const isMm = /\bmm\b/i.test(rawStr) && !/\bcm\b/i.test(rawStr);
  const matches = rawStr.match(/\d+(?:[.,]\d+)?/g);
  if (!matches || matches.length < 3) return null;
  const dims = matches
    .slice(0, 3)
    .map((m) => parseStrictPriceValue(m))
    .filter((v): v is number => v !== null && v > 0);
  if (dims.length < 3) return null;
  const factor = isMm ? 0.1 : 1;
  return {
    alturaCm: dims[0] * factor,
    larguraCm: dims[1] * factor,
    profundidadeCm: dims[2] * factor,
  };
}

function parsePositiveWeightKg(value: unknown, defaultGrams: boolean = false): number {
  if (value === null || value === undefined || value === '') return 0;
  if (typeof value === 'number') {
    if (!Number.isFinite(value) || value <= 0) return 0;
    return defaultGrams ? value / 1000 : value;
  }
  const rawStr = String(value).trim();
  if (!rawStr || rawStr === '-') return 0;
  const hasExplicitKg = /\bkg\b/i.test(rawStr);
  const hasExplicitGrams = /\d\s*g\b/i.test(rawStr) && !hasExplicitKg;
  const cleaned = rawStr.replace(/\s*(kg|g)$/i, '').trim();
  const parsed = parseStrictPriceValue(cleaned);
  if (parsed === null || parsed <= 0) return 0;
  if (hasExplicitGrams || (!hasExplicitKg && defaultGrams)) {
    return parsed / 1000;
  }
  return parsed;
}

function extractFullSheetRows(ws: XLSX.WorkSheet | undefined): any[][] {
  if (!ws) return [];
  const currentRef = ws['!ref'];
  let maxRow = -1;
  let maxCol = -1;
  let minRow = Number.MAX_SAFE_INTEGER;
  let minCol = Number.MAX_SAFE_INTEGER;

  for (const key of Object.keys(ws)) {
    if (key.startsWith('!')) continue;
    if (!/^[A-Z]{1,3}\d+$/.test(key)) continue;
    const decoded = XLSX.utils.decode_cell(key);
    if (decoded.r < minRow) minRow = decoded.r;
    if (decoded.c < minCol) minCol = decoded.c;
    if (decoded.r > maxRow) maxRow = decoded.r;
    if (decoded.c > maxCol) maxCol = decoded.c;
  }

  if (maxRow >= 0 && maxCol >= 0) {
    const existingRange = currentRef ? XLSX.utils.decode_range(currentRef) : null;
    const startR = existingRange ? Math.min(minRow, existingRange.s.r) : minRow;
    const startC = existingRange ? Math.min(minCol, existingRange.s.c) : minCol;
    const endR = existingRange ? Math.max(maxRow, existingRange.e.r) : maxRow;
    const endC = existingRange ? Math.max(maxCol, existingRange.e.c) : maxCol;
    ws['!ref'] = XLSX.utils.encode_range({
      s: { r: Math.max(0, startR), c: Math.max(0, startC) },
      e: { r: endR, c: endC },
    });
  }

  const rows: any[][] = XLSX.utils.sheet_to_json(ws, { header: 1, defval: '' });
  return Array.isArray(rows) ? rows : [];
}

function extractSheetRows(workbook: XLSX.WorkBook): any[][] {
  const firstSheetName = workbook.SheetNames[0];
  if (!firstSheetName) return [];
  return extractFullSheetRows(workbook.Sheets[firstSheetName]);
}

/**
 * Lê a Planilha Base do Bling utilizando as colunas:
 * - Código (SKU)
 * - Descrição
 * - Preço de custo
 * - Estoque físico
 * - Peso bruto (em kg)
 */
export function parseBlingWorkbook(workbook: XLSX.WorkBook): {
  blingMap: Map<string, BlingProductRecord>;
  totalRows: number;
  errors: string[];
} {
  const blingMap = new Map<string, BlingProductRecord>();
  const errors: string[] = [];
  const rows = extractSheetRows(workbook);

  if (rows.length === 0) {
    return { blingMap, totalRows: 0, errors: ['A planilha base do Bling está vazia.'] };
  }

  let headerRowIndex = -1;
  let bestScore = 0;
  let cols = {
    sku: -1,
    descricao: -1,
    custo: -1,
    estoque: -1,
    peso: -1,
  };

  for (let r = 0; r < Math.min(15, rows.length); r++) {
    const row = rows[r];
    if (!Array.isArray(row)) continue;

    let skuIdx = -1;
    let descIdx = -1;
    let custoIdx = -1;
    let estoqueIdx = -1;
    let pesoIdx = -1;
    let score = 0;

    for (let c = 0; c < row.length; c++) {
      const cell = normalizeHeaderText(row[c]);
      if (!cell) continue;

      if (
        skuIdx === -1 &&
        (cell === 'codigo (sku)' ||
          cell === 'codigo(sku)' ||
          cell === 'codigo sku' ||
          cell === 'sku' ||
          cell === 'codigo')
      ) {
        skuIdx = c;
        score += cell.includes('codigo') && cell.includes('sku') ? 5 : 3;
      } else if (
        descIdx === -1 &&
        (cell === 'descricao' ||
          cell.includes('descricao') ||
          cell === 'nome' ||
          cell === 'produto')
      ) {
        descIdx = c;
        score += cell === 'descricao' ? 4 : 2;
      } else if (
        custoIdx === -1 &&
        (cell === 'preco de custo' ||
          cell.includes('preco de custo') ||
          cell === 'custo' ||
          cell.includes('custo'))
      ) {
        custoIdx = c;
        score += cell === 'preco de custo' ? 5 : 3;
      } else if (
        estoqueIdx === -1 &&
        (cell === 'estoque fisico' ||
          cell.includes('estoque fisico') ||
          cell === 'estoque' ||
          cell.includes('estoque'))
      ) {
        estoqueIdx = c;
        score += cell === 'estoque fisico' ? 4 : 2;
      } else if (
        pesoIdx === -1 &&
        (cell === 'peso bruto' ||
          cell.includes('peso bruto') ||
          cell === 'peso (kg)' ||
          cell === 'peso')
      ) {
        pesoIdx = c;
        score += cell === 'peso bruto' ? 4 : 2;
      }
    }

    if (score > bestScore) {
      bestScore = score;
      headerRowIndex = r;
      cols = {
        sku: skuIdx,
        descricao: descIdx,
        custo: custoIdx,
        estoque: estoqueIdx,
        peso: pesoIdx,
      };
    }
  }

  if (headerRowIndex === -1 || cols.sku === -1) {
    return {
      blingMap,
      totalRows: 0,
      errors: [
        'Cabeçalho do Bling não reconhecido. Verifique se a planilha contém as colunas "Código (SKU)", "Descrição", "Preço de custo", "Estoque físico" e "Peso bruto".',
      ],
    };
  }

  for (let r = headerRowIndex + 1; r < rows.length; r++) {
    const row = rows[r];
    if (!Array.isArray(row) || row.length === 0) continue;

    const skuOriginal = String(row[cols.sku] ?? '').trim();
    const skuNormalizado = normalizeSkuKey(skuOriginal);
    if (!skuNormalizado) continue;

    const descricao = cols.descricao !== -1 ? String(row[cols.descricao] ?? '').trim() : '';
    const precoCusto = cols.custo !== -1 ? Math.max(0, parseBrazilianNumber(row[cols.custo])) : 0;
    const estoqueFisico =
      cols.estoque !== -1 ? Math.max(0, Math.round(parseBrazilianNumber(row[cols.estoque]))) : 0;
    const pesoBruto = cols.peso !== -1 ? Math.max(0, parseBlingWeightKg(row[cols.peso])) : 0;

    blingMap.set(skuNormalizado, {
      skuNormalizado,
      skuOriginal,
      descricao,
      precoCusto,
      estoqueFisico,
      pesoBruto,
    });
  }

  if (blingMap.size === 0) {
    errors.push('Nenhum produto com "Código (SKU)" válido foi encontrado na planilha do Bling.');
  }

  return { blingMap, totalRows: blingMap.size, errors };
}

function isShopeeInstructionOrMetaRow(row: any[]): boolean {
  const nonEmpty = row.map((c) => normalizeHeaderText(c)).filter(Boolean);
  if (nonEmpty.length === 0) return true;
  const metaKeys = nonEmpty.filter((c) => c.startsWith('et_title_') || c.startsWith('ps_'));
  if (metaKeys.length >= 2) return true;
  if (nonEmpty.some((c) => c.startsWith('insira ') || c.length > 80)) return true;
  return false;
}

function isShopeeSkuHeader(cell: string): boolean {
  return (
    cell === 'sku de referencia' ||
    cell.includes('sku de referencia') ||
    cell === 'nº de ref. sku' ||
    cell === 'no de ref. sku' ||
    cell === 'ref. sku' ||
    cell === 'sku'
  );
}

function isShopeePriceHeader(cell: string): boolean {
  return (
    cell === 'preco' ||
    cell === 'preco (r$)' ||
    cell === 'preco atual' ||
    cell === 'preco de venda' ||
    cell === 'price' ||
    (cell.includes('preco') && !cell.includes('desconto') && !cell.includes('custo') && cell.length <= 35)
  );
}

/**
 * Lê o Arquivo de Preço Normal / Preço Comum da Shopee (incluindo exportação bruta da plataforma):
 * - Cabeçalho na linha 3 (ou detectado dinamicamente quando houver linhas introdutórias/vazias acima)
 * - Ignora linhas em branco e linhas de instrução/aviso (ex.: linha 6 "Insira de 1.00 a...")
 * - Prioriza Coluna E (índice 4: SKU de referência) e Coluna G (índice 6: Preço)
 */
export function parseShopeeCommonWorkbook(workbook: XLSX.WorkBook): {
  rows: ShopeeCommonRow[];
  errors: string[];
} {
  const parsed: ShopeeCommonRow[] = [];
  const errors: string[] = [];

  if (!workbook.SheetNames || workbook.SheetNames.length === 0) {
    return { rows: parsed, errors: ['A planilha de Preço Comum da Shopee está vazia.'] };
  }

  let bestSheetRows: any[][] = [];
  let headerRowIndex = -1;
  let bestScore = 0;
  let cols = { sku: -1, nome: -1, preco: -1 };
  let hasAnyRow = false;

  for (const sheetName of workbook.SheetNames) {
    const ws = workbook.Sheets[sheetName];
    if (!ws) continue;
    const rawRows: any[][] = XLSX.utils.sheet_to_json(ws, { header: 1, defval: '' });
    if (!Array.isArray(rawRows) || rawRows.length === 0) continue;
    hasAnyRow = true;

    for (let r = 0; r < Math.min(20, rawRows.length); r++) {
      const row = rawRows[r];
      if (!Array.isArray(row) || isShopeeInstructionOrMetaRow(row)) continue;

      let skuIdx = -1;
      let nomeIdx = -1;
      let precoIdx = -1;
      let score = 0;

      // Prioriza o layout bruto da Shopee: Coluna E (4) = SKU de referência, Coluna G (6) = Preço
      if (row.length >= 7) {
        const colECell = normalizeHeaderText(row[4]);
        const colGCell = normalizeHeaderText(row[6]);

        if (colECell && (isShopeeSkuHeader(colECell) || colECell.includes('referencia'))) {
          skuIdx = 4;
          score += colECell === 'sku de referencia' ? 8 : 6;
        }
        if (colGCell && isShopeePriceHeader(colGCell)) {
          precoIdx = 6;
          score += colGCell === 'preco' ? 8 : 6;
        }
      }

      for (let c = 0; c < row.length; c++) {
        const cell = normalizeHeaderText(row[c]);
        if (!cell) continue;

        if (skuIdx === -1 && isShopeeSkuHeader(cell)) {
          skuIdx = c;
          score += cell.includes('sku de referencia') ? 5 : 3;
        } else if (
          nomeIdx === -1 &&
          (cell === 'nome do produto' ||
            cell.includes('nome do produto') ||
            cell === 'titulo' ||
            cell === 'descricao')
        ) {
          nomeIdx = c;
          score += cell === 'nome do produto' ? 4 : 2;
        } else if (precoIdx === -1 && isShopeePriceHeader(cell)) {
          precoIdx = c;
          score += cell === 'preco' ? 5 : 3;
        }
      }

      // Bônus para o cabeçalho oficial da Shopee na linha 3 (índice 2)
      if (r === 2 && skuIdx === 4 && precoIdx === 6) {
        score += 5;
      }

      if (skuIdx !== -1 && precoIdx !== -1 && score > bestScore) {
        bestScore = score;
        bestSheetRows = rawRows;
        headerRowIndex = r;
        cols = { sku: skuIdx, nome: nomeIdx, preco: precoIdx };
      }
    }

    if (headerRowIndex !== -1) break;
  }

  if (!hasAnyRow) {
    return { rows: parsed, errors: ['A planilha de Preço Comum da Shopee está vazia.'] };
  }

  if (headerRowIndex === -1 || cols.sku === -1 || cols.preco === -1) {
    return {
      rows: parsed,
      errors: [
        'Cabeçalho da Shopee (Preço Comum) não reconhecido. Esperado: "SKU de referência" (Coluna E) e "Preço" (Coluna G) na linha 3 ou cabeçalho compatível.',
      ],
    };
  }

  for (let r = headerRowIndex + 1; r < bestSheetRows.length; r++) {
    const row = bestSheetRows[r];
    if (!Array.isArray(row) || row.length === 0) continue;

    // Ignora linhas em branco ou de instrução onde o preço não é um número válido (ex.: "Insira de 1.00 a...")
    const precoComum = parseStrictPriceValue(row[cols.preco]);
    if (precoComum === null || precoComum <= 0) continue;

    const skuOriginal = String(row[cols.sku] ?? '').trim();
    const skuHeaderLike = normalizeHeaderText(skuOriginal);
    if (
      skuHeaderLike === 'opcional' ||
      skuHeaderLike === 'obrigatorio' ||
      skuHeaderLike.startsWith('et_title_') ||
      skuHeaderLike.startsWith('ps_') ||
      skuHeaderLike.startsWith('insira ')
    ) {
      continue;
    }

    const skuNormalizado = normalizeSkuKey(skuOriginal);
    const nomeProduto = cols.nome !== -1 ? String(row[cols.nome] ?? '').trim() : '';

    if (!skuNormalizado && !nomeProduto) continue;

    parsed.push({
      skuNormalizado,
      skuOriginal: skuOriginal || `SHOPEE-LINHA-${r + 1}`,
      nomeProduto,
      precoComum,
    });
  }

  if (parsed.length === 0) {
    errors.push('Nenhum anúncio válido foi encontrado na planilha de Preço Comum da Shopee.');
  }

  return { rows: parsed, errors };
}

/**
 * Lê o Arquivo de Promoção da Shopee (opcional, incluindo exportação bruta):
 * - Cabeçalho na linha 1 e dados a partir da linha 2
 * - Lê a referência do SKU da Coluna C (Nº de Ref. Parent SKU. (Opcional)),
 *   com fallback para Nº de Ref. SKU. (Opcional) caso a Coluna C esteja vazia na linha
 * - Lê o preço promocional da Coluna H (Preço de desconto)
 * - Considera promoção ativa apenas quando Preço de desconto > 0
 */
export function parseShopeePromoWorkbook(workbook: XLSX.WorkBook): {
  result: ShopeePromoParseResult;
  errors: string[];
} {
  const promoMap = new Map<string, number>();
  const errors: string[] = [];
  const rawRows = extractSheetRows(workbook);

  if (rawRows.length === 0) {
    return {
      result: { promoMap, totalRows: 0 },
      errors: ['A planilha de Promoção da Shopee está vazia.'],
    };
  }

  let headerRowIndex = -1;
  let bestScore = 0;
  let cols = { parentSku: -1, refSku: -1, discountPrice: -1 };

  for (let r = 0; r < Math.min(15, rawRows.length); r++) {
    const row = rawRows[r];
    if (!Array.isArray(row) || isShopeeInstructionOrMetaRow(row)) continue;

    let parentSkuIdx = -1;
    let refSkuIdx = -1;
    let discountIdx = -1;
    let score = 0;

    // Prioriza o layout bruto da Shopee Promoção: Coluna C (2) = Parent SKU, Coluna H (7) = Preço de desconto
    if (row.length >= 8) {
      const colCCell = normalizeHeaderText(row[2]);
      const colHCell = normalizeHeaderText(row[7]);

      if (
        colCCell &&
        (colCCell.includes('parent sku') ||
          colCCell.includes('ref. parent') ||
          colCCell.includes('sku parent'))
      ) {
        parentSkuIdx = 2;
        score += 8;
      }
      if (
        colHCell &&
        (colHCell === 'preco de desconto' ||
          colHCell.includes('preco de desconto') ||
          colHCell.includes('preco com desconto') ||
          colHCell.includes('preco promocional') ||
          colHCell.includes('desconto') ||
          colHCell.includes('discount'))
      ) {
        discountIdx = 7;
        score += 8;
      }
    }

    for (let c = 0; c < row.length; c++) {
      const cell = normalizeHeaderText(row[c]);
      if (!cell) continue;

      if (
        parentSkuIdx === -1 &&
        (cell.includes('parent sku') ||
          cell.includes('ref. parent sku') ||
          cell.includes('sku parent'))
      ) {
        parentSkuIdx = c;
        score += 5;
      } else if (
        refSkuIdx === -1 &&
        !cell.includes('parent') &&
        (cell === 'nº de ref. sku' ||
          cell === 'no de ref. sku' ||
          cell.includes('de ref. sku') ||
          cell.includes('de ref sku') ||
          cell.includes('ref. sku') ||
          cell === 'sku de referencia' ||
          cell === 'sku')
      ) {
        refSkuIdx = c;
        score += 4;
      } else if (
        discountIdx === -1 &&
        (cell === 'preco de desconto' ||
          cell.includes('preco de desconto') ||
          cell.includes('preco com desconto') ||
          cell.includes('preco promocional') ||
          cell === 'desconto' ||
          cell === 'discount price')
      ) {
        discountIdx = c;
        score += 5;
      }
    }

    if (r === 0) score += 3;

    if ((parentSkuIdx !== -1 || refSkuIdx !== -1) && discountIdx !== -1 && score > bestScore) {
      bestScore = score;
      headerRowIndex = r;
      cols = { parentSku: parentSkuIdx, refSku: refSkuIdx, discountPrice: discountIdx };
    }
  }

  if (
    headerRowIndex === -1 ||
    (cols.parentSku === -1 && cols.refSku === -1) ||
    cols.discountPrice === -1
  ) {
    return {
      result: { promoMap, totalRows: 0 },
      errors: [
        'Cabeçalho da Promoção Shopee não reconhecido. Esperado: "Nº de Ref. Parent SKU. (Opcional)" (Coluna C) ou "Nº de Ref. SKU. (Opcional)" e "Preço de desconto" (Coluna H).',
      ],
    };
  }

  let totalRows = 0;
  for (let r = headerRowIndex + 1; r < rawRows.length; r++) {
    const row = rawRows[r];
    if (!Array.isArray(row) || row.length === 0) continue;

    const parentSku = cols.parentSku !== -1 ? normalizeSkuKey(row[cols.parentSku]) : '';
    const refSku = cols.refSku !== -1 ? normalizeSkuKey(row[cols.refSku]) : '';

    // Coluna C (Parent SKU) tem prioridade; faz fallback para SKU de variação se Coluna C estiver vazia
    const key = parentSku || refSku;
    if (
      !key ||
      key === 'OPCIONAL' ||
      key === 'OBRIGATORIO' ||
      key.startsWith('ET_TITLE_') ||
      key.startsWith('PS_') ||
      key.startsWith('INSIRA ')
    ) {
      continue;
    }

    const discountPrice = parseStrictPriceValue(row[cols.discountPrice]);
    if (discountPrice === null || discountPrice <= 0) continue;

    promoMap.set(key, discountPrice);
    totalRows++;
  }

  if (totalRows === 0) {
    errors.push('Nenhum SKU com "Preço de desconto" maior que zero foi encontrado na planilha de promoção.');
  }

  return { result: { promoMap, totalRows }, errors };
}

interface MLColumnMap {
  sku: number;
  titulo: number;
  preco: number;
  promo: number;
  tieredPrices: number[];
  tarifa: number;
  tipo: number;
  altura: number;
  largura: number;
  profundidade: number;
  dimensoes: number;
  pesoFisico: number;
  pesoIsGrams: boolean;
}

interface MLHeaderCandidate {
  sheetName: string;
  rawRows: any[][];
  headerRowIndex: number;
  dataStartRowIndex: number;
  cols: MLColumnMap;
  normalizedHeaders: string[];
  score: number;
  requiredCount: number;
}

function isGramsWeightHeader(cell: string): boolean {
  return (/\(g\)/.test(cell) || /\bgramas?\b/.test(cell)) && !/kg|quilo/.test(cell);
}

function matchMLHeaderRow(
  row: any[]
): Omit<MLHeaderCandidate, 'sheetName' | 'rawRows' | 'headerRowIndex' | 'dataStartRowIndex'> {
  const normalizedCells = row.map((cell) => normalizeHeaderText(cell));
  const normalizedHeaders = normalizedCells.filter(Boolean);

  let skuIdx = -1;
  let tituloIdx = -1;
  let precoIdx = -1;
  let promoIdx = -1;
  const tieredSet = new Set<number>();
  let tarifaIdx = -1;
  let tipoIdx = -1;
  let alturaIdx = -1;
  let larguraIdx = -1;
  let profundidadeIdx = -1;
  let dimensoesIdx = -1;
  let pesoFisicoIdx = -1;
  let pesoIsGrams = false;

  // Passo 1: correspondências exatas (identificadores internos da linha 1 e nomes PT da linha 4)
  for (let c = 0; c < normalizedCells.length; c++) {
    const cell = normalizedCells[c];
    if (!cell) continue;

    if (
      skuIdx === -1 &&
      (cell === 'sku' ||
        cell === 'seller_sku' ||
        cell === 'seller sku' ||
        cell === 'codigo_sku' ||
        cell === 'codigo sku' ||
        cell === 'codigo (sku)' ||
        cell === 'codigo(sku)')
    ) {
      skuIdx = c;
    } else if (
      tituloIdx === -1 &&
      (cell === 'title' || cell === 'item_title' || cell === 'titulo' || cell === 'titulo do anuncio')
    ) {
      tituloIdx = c;
    } else if (
      promoIdx === -1 &&
      (cell === 'sale_price' ||
        cell === 'promo_price' ||
        cell === 'preco em promocao' ||
        cell === 'preco promocional' ||
        cell === 'preco de promocao')
    ) {
      promoIdx = c;
    } else if (
      /^tiered_pricing_price_\d+$/.test(cell) ||
      cell === 'preco de cada unidade' ||
      cell === 'preco unitario atacado'
    ) {
      tieredSet.add(c);
    } else if (
      precoIdx === -1 &&
      (cell === 'price' ||
        cell === 'regular_price' ||
        cell === 'preco' ||
        cell === 'preco (r$)' ||
        cell === 'preco atual' ||
        cell === 'preco de venda' ||
        cell === 'valor')
    ) {
      precoIdx = c;
    } else if (
      tipoIdx === -1 &&
      (cell === 'listing_type' ||
        cell === 'listing_type_id' ||
        cell === 'tipo de anuncio' ||
        cell === 'tipo anuncio' ||
        cell === 'exposicao' ||
        cell === 'tipo')
    ) {
      tipoIdx = c;
    } else if (
      tarifaIdx === -1 &&
      (cell === 'fee_per_sale' ||
        cell === 'sale_fee' ||
        cell === 'tarifa de venda' ||
        cell === 'tarifa' ||
        cell === 'comissao')
    ) {
      tarifaIdx = c;
    } else if (
      dimensoesIdx === -1 &&
      (cell === 'package_dimensions' ||
        cell === 'shipping_dimensions' ||
        cell === 'dimensions' ||
        cell === 'dimensoes do pacote' ||
        cell === 'dimensoes do pacote (cm)' ||
        cell === 'dimensoes da embalagem' ||
        cell === 'dimensoes (cm)' ||
        cell === 'dimensoes' ||
        cell === 'medidas do pacote' ||
        cell === 'medidas (cm)')
    ) {
      dimensoesIdx = c;
    } else if (
      alturaIdx === -1 &&
      (cell === 'shipping_height' ||
        cell === 'package_height' ||
        cell === 'height' ||
        cell === 'altura (cm)' ||
        cell === 'altura do pacote (cm)' ||
        cell === 'altura do pacote' ||
        cell === 'altura da embalagem (cm)' ||
        cell === 'altura')
    ) {
      alturaIdx = c;
    } else if (
      larguraIdx === -1 &&
      (cell === 'shipping_width' ||
        cell === 'package_width' ||
        cell === 'width' ||
        cell === 'largura (cm)' ||
        cell === 'largura do pacote (cm)' ||
        cell === 'largura do pacote' ||
        cell === 'largura da embalagem (cm)' ||
        cell === 'largura')
    ) {
      larguraIdx = c;
    } else if (
      profundidadeIdx === -1 &&
      (cell === 'shipping_depth' ||
        cell === 'package_depth' ||
        cell === 'depth' ||
        cell === 'shipping_length' ||
        cell === 'package_length' ||
        cell === 'length' ||
        cell === 'profundidade (cm)' ||
        cell === 'profundidade do pacote (cm)' ||
        cell === 'profundidade do pacote' ||
        cell === 'profundidade da embalagem (cm)' ||
        cell === 'profundidade' ||
        cell === 'comprimento (cm)' ||
        cell === 'comprimento do pacote (cm)' ||
        cell === 'comprimento do pacote' ||
        cell === 'comprimento')
    ) {
      profundidadeIdx = c;
    } else if (
      pesoFisicoIdx === -1 &&
      (cell === 'shipping_weight' ||
        cell === 'package_weight' ||
        cell === 'weight' ||
        cell === 'peso fisico (kg)' ||
        cell === 'peso fisico (g)' ||
        cell === 'peso fisico' ||
        cell === 'peso do pacote (kg)' ||
        cell === 'peso do pacote (g)' ||
        cell === 'peso do pacote' ||
        cell === 'peso da embalagem (kg)' ||
        cell === 'peso da embalagem' ||
        cell === 'peso (kg)' ||
        cell === 'peso (g)' ||
        cell === 'peso')
    ) {
      pesoFisicoIdx = c;
      pesoIsGrams = isGramsWeightHeader(cell);
    }
  }

  // Passo 2: variações parciais / flexíveis para colunas ainda não mapeadas
  for (let c = 0; c < normalizedCells.length; c++) {
    const cell = normalizedCells[c];
    if (!cell || tieredSet.has(c)) continue;

    if (
      skuIdx === -1 &&
      c !== tituloIdx &&
      c !== precoIdx &&
      c !== promoIdx &&
      c !== tipoIdx &&
      (cell.includes('sku') || cell === 'codigo' || cell === 'cod' || cell === 'referencia')
    ) {
      skuIdx = c;
    } else if (
      tituloIdx === -1 &&
      c !== skuIdx &&
      c !== precoIdx &&
      c !== promoIdx &&
      c !== tipoIdx &&
      (cell.includes('titulo') ||
        cell === 'nome' ||
        cell === 'nome do produto' ||
        cell === 'produto' ||
        (cell.includes('anuncio') && !cell.includes('tipo')))
    ) {
      tituloIdx = c;
    } else if (
      promoIdx === -1 &&
      c !== skuIdx &&
      c !== tituloIdx &&
      c !== precoIdx &&
      c !== tipoIdx &&
      (cell.includes('em promocao') ||
        cell.includes('preco promoc') ||
        cell.includes('promocao') ||
        cell.includes('desconto'))
    ) {
      promoIdx = c;
    } else if (
      cell.includes('preco de cada unidade') ||
      (cell.includes('atacado') && cell.includes('preco'))
    ) {
      tieredSet.add(c);
    } else if (
      precoIdx === -1 &&
      c !== skuIdx &&
      c !== tituloIdx &&
      c !== promoIdx &&
      c !== tipoIdx &&
      ((cell.includes('preco') &&
        !cell.includes('promoc') &&
        !cell.includes('custo') &&
        !cell.includes('cada unidade')) ||
        (cell.includes('valor') && !cell.includes('custo') && !cell.includes('frete')))
    ) {
      precoIdx = c;
    } else if (
      tipoIdx === -1 &&
      c !== skuIdx &&
      c !== tituloIdx &&
      c !== precoIdx &&
      c !== promoIdx &&
      (cell.includes('tipo de anuncio') ||
        cell.includes('tipo anuncio') ||
        cell.includes('exposicao') ||
        cell.includes('modalidade'))
    ) {
      tipoIdx = c;
    } else if (
      tarifaIdx === -1 &&
      c !== skuIdx &&
      c !== tituloIdx &&
      c !== precoIdx &&
      c !== promoIdx &&
      c !== tipoIdx &&
      (cell.includes('tarifa') || cell.includes('comissao'))
    ) {
      tarifaIdx = c;
    } else if (
      dimensoesIdx === -1 &&
      c !== alturaIdx &&
      c !== larguraIdx &&
      c !== profundidadeIdx &&
      (cell.includes('dimensoes') || cell.includes('medidas do pacote')) &&
      !cell.includes('peso')
    ) {
      dimensoesIdx = c;
    } else if (alturaIdx === -1 && c !== dimensoesIdx && cell.includes('altura')) {
      alturaIdx = c;
    } else if (larguraIdx === -1 && c !== dimensoesIdx && cell.includes('largura')) {
      larguraIdx = c;
    } else if (
      profundidadeIdx === -1 &&
      c !== dimensoesIdx &&
      (cell.includes('profundidade') || cell.includes('comprimento'))
    ) {
      profundidadeIdx = c;
    } else if (
      pesoFisicoIdx === -1 &&
      c !== dimensoesIdx &&
      cell.includes('peso') &&
      !cell.includes('volum') &&
      !cell.includes('cubad') &&
      !cell.includes('unidade') &&
      !cell.includes('faixa') &&
      !cell.includes('tipo')
    ) {
      pesoFisicoIdx = c;
      pesoIsGrams = isGramsWeightHeader(cell);
    }
  }

  const tieredPrices = Array.from(tieredSet).sort((a, b) => a - b);

  let score = 0;
  if (skuIdx !== -1) score += 5;
  if (precoIdx !== -1) score += 5;
  if (tituloIdx !== -1) score += 3;
  if (promoIdx !== -1) score += 3;
  if (tieredPrices.length > 0) score += 3;
  if (tipoIdx !== -1) score += 3;
  if (tarifaIdx !== -1) score += 2;
  if (alturaIdx !== -1) score += 1;
  if (larguraIdx !== -1) score += 1;
  if (profundidadeIdx !== -1) score += 1;
  if (dimensoesIdx !== -1) score += 1;
  if (pesoFisicoIdx !== -1) score += 1;

  const requiredCount =
    (skuIdx !== -1 ? 1 : 0) +
    (precoIdx !== -1 || promoIdx !== -1 || tieredPrices.length > 0 ? 1 : 0);

  return {
    cols: {
      sku: skuIdx,
      titulo: tituloIdx,
      preco: precoIdx,
      promo: promoIdx,
      tieredPrices,
      tarifa: tarifaIdx,
      tipo: tipoIdx,
      altura: alturaIdx,
      largura: larguraIdx,
      profundidade: profundidadeIdx,
      dimensoes: dimensoesIdx,
      pesoFisico: pesoFisicoIdx,
      pesoIsGrams,
    },
    normalizedHeaders,
    score,
    requiredCount,
  };
}

function mergeMLColumnMaps(primary: MLColumnMap, secondary: MLColumnMap): MLColumnMap {
  const pick = (a: number, b: number) => (a !== -1 ? a : b);
  const tieredSet = new Set<number>([...primary.tieredPrices, ...secondary.tieredPrices]);
  const primaryHasWeight = primary.pesoFisico !== -1;
  return {
    sku: pick(primary.sku, secondary.sku),
    titulo: pick(primary.titulo, secondary.titulo),
    preco: pick(primary.preco, secondary.preco),
    promo: pick(primary.promo, secondary.promo),
    tieredPrices: Array.from(tieredSet).sort((a, b) => a - b),
    tarifa: pick(primary.tarifa, secondary.tarifa),
    tipo: pick(primary.tipo, secondary.tipo),
    altura: pick(primary.altura, secondary.altura),
    largura: pick(primary.largura, secondary.largura),
    profundidade: pick(primary.profundidade, secondary.profundidade),
    dimensoes: pick(primary.dimensoes, secondary.dimensoes),
    pesoFisico: pick(primary.pesoFisico, secondary.pesoFisico),
    pesoIsGrams: primaryHasWeight ? primary.pesoIsGrams : secondary.pesoIsGrams,
  };
}

function isMLWorkbookSheetVisible(workbook: XLSX.WorkBook, sheetName: string): boolean {
  const sheetMeta = workbook.Workbook?.Sheets;
  if (!Array.isArray(sheetMeta)) return true;
  const idx = workbook.SheetNames.indexOf(sheetName);
  if (idx === -1) return false;
  const hiddenState = sheetMeta[idx]?.Hidden;
  return hiddenState === undefined || hiddenState === 0;
}

function isMLIgnoredSheetName(sheetName: string): boolean {
  const norm = normalizeHeaderText(sheetName);
  return norm === 'ajuda' || norm === 'help' || norm === 'instrucoes' || norm.startsWith('ajuda ');
}

function isMLInternalIdentifierRow(row: any[]): boolean {
  if (!Array.isArray(row)) return false;
  const cells = row.map((c) => normalizeHeaderText(c)).filter(Boolean);
  const internalMatches = cells.filter(
    (c) =>
      c === 'price' ||
      c === 'sale_price' ||
      c === 'listing_type' ||
      c === 'fee_per_sale' ||
      c === 'shipping_height' ||
      c === 'shipping_width' ||
      c === 'shipping_depth' ||
      c === 'shipping_length' ||
      c === 'shipping_weight' ||
      c === 'shipping_dimensions' ||
      c === 'package_height' ||
      c === 'package_width' ||
      c === 'package_depth' ||
      c === 'package_length' ||
      c === 'package_weight' ||
      c === 'package_dimensions' ||
      /^tiered_pricing_price_\d+$/.test(c)
  );
  return internalMatches.length >= 2;
}

/**
 * Lê o Arquivo Real do Mercado Livre:
 * - Prioriza especificamente a aba "Anúncios" (ignorando "Ajuda" e abas ocultas)
 * - Suporta identificadores internos (Linha 1) e cabeçalhos em português (Linha 4),
 *   iniciando a leitura de dados a partir da Linha 7 no template oficial (ou após o cabeçalho)
 * - Calcula o menor preço válido entre Preço, Promoção e Atacado (5 faixas)
 * - Extrai Altura, Largura, Profundidade e Peso físico (kg) para cálculo de peso volumétrico
 * - Extrai Tipo de anúncio e Tarifa de venda (com fallback se 0, "-" ou vazio)
 */
export function parseMercadoLivreSheetWorkbook(workbook: XLSX.WorkBook): {
  rows: MercadoLivreSheetRow[];
  errors: string[];
} {
  const parsed: MercadoLivreSheetRow[] = [];
  const errors: string[] = [];

  if (!workbook.SheetNames || workbook.SheetNames.length === 0) {
    return { rows: parsed, errors: ['A planilha do Mercado Livre está vazia.'] };
  }

  // 1. Seleção de aba: prioriza especificamente "Anúncios", ignorando "Ajuda" e abas ocultas
  const exactAnunciosSheets = workbook.SheetNames.filter(
    (name) => normalizeHeaderText(name) === 'anuncios' && isMLWorkbookSheetVisible(workbook, name)
  );
  const sheetsToScan =
    exactAnunciosSheets.length > 0
      ? exactAnunciosSheets
      : workbook.SheetNames.filter(
          (name) => isMLWorkbookSheetVisible(workbook, name) && !isMLIgnoredSheetName(name)
        );

  const effectiveSheets =
    sheetsToScan.length > 0
      ? sheetsToScan
      : workbook.SheetNames.filter((name) => !isMLIgnoredSheetName(name));

  let bestCandidate: MLHeaderCandidate | null = null;
  let firstNonEmptyRowHeaders: string[] = [];
  let hasAnyRow = false;

  for (const sheetName of effectiveSheets) {
    const ws = workbook.Sheets[sheetName];
    if (!ws) continue;
    const rawRows = extractFullSheetRows(ws);
    if (!Array.isArray(rawRows) || rawRows.length === 0) continue;

    const row1Match = rawRows[0] ? matchMLHeaderRow(rawRows[0]) : null;
    const hasRow1InternalIds = rawRows[0] ? isMLInternalIdentifierRow(rawRows[0]) : false;
    const row4Match =
      hasRow1InternalIds && rawRows[3] && Array.isArray(rawRows[3])
        ? matchMLHeaderRow(rawRows[3])
        : null;

    let nonEmptyRowsScanned = 0;
    for (let r = 0; r < rawRows.length && nonEmptyRowsScanned < 40; r++) {
      const row = rawRows[r];
      if (!Array.isArray(row)) continue;

      const hasContent = row.some((cell) => normalizeHeaderText(cell) !== '');
      if (!hasContent) continue;

      nonEmptyRowsScanned++;
      hasAnyRow = true;

      const match = matchMLHeaderRow(row);
      if (firstNonEmptyRowHeaders.length === 0 && match.normalizedHeaders.length > 0) {
        firstNonEmptyRowHeaders = match.normalizedHeaders;
      }

      // No template real do ML, Linha 1 tem os IDs internos (PRICE, TIERED_PRICING_PRICE_1..5, SHIPPING_*)
      // e Linha 4 tem os nomes em português; os dados reais começam na Linha 7 (índice 6).
      const isOfficialTemplatePtRow =
        hasRow1InternalIds && r >= 1 && r <= 5 && match.requiredCount >= 2;
      const isOfficialTemplateRow1 =
        hasRow1InternalIds && r === 0 && !!row4Match && row4Match.score >= 5;
      const effectiveCols =
        isOfficialTemplatePtRow && row1Match
          ? mergeMLColumnMaps(match.cols, row1Match.cols)
          : isOfficialTemplateRow1 && row4Match
          ? mergeMLColumnMaps(match.cols, row4Match.cols)
          : match.cols;
      const effectiveRequired =
        (effectiveCols.sku !== -1 ? 1 : 0) +
        (effectiveCols.preco !== -1 ||
        effectiveCols.promo !== -1 ||
        effectiveCols.tieredPrices.length > 0
          ? 1
          : 0);
      const effectiveScore =
        match.score +
        (isOfficialTemplatePtRow ? 10 : 0) +
        (normalizeHeaderText(sheetName) === 'anuncios' ? 6 : 0);

      const dataStartRowIndex =
        isOfficialTemplatePtRow ||
        isOfficialTemplateRow1 ||
        (normalizeHeaderText(sheetName) === 'anuncios' && r === 3 && rawRows.length > 6)
          ? Math.max(r + 1, 6)
          : r + 1;

      if (
        !bestCandidate ||
        effectiveRequired > bestCandidate.requiredCount ||
        (effectiveRequired === bestCandidate.requiredCount && effectiveScore > bestCandidate.score)
      ) {
        bestCandidate = {
          sheetName,
          rawRows,
          headerRowIndex: r,
          dataStartRowIndex,
          cols: effectiveCols,
          normalizedHeaders: match.normalizedHeaders,
          score: effectiveScore,
          requiredCount: effectiveRequired,
        };
      }
    }
  }

  if (!hasAnyRow || !bestCandidate) {
    return { rows: parsed, errors: ['A planilha do Mercado Livre está vazia.'] };
  }

  const { cols, rawRows, dataStartRowIndex, normalizedHeaders } = bestCandidate;
  const missingRequired: string[] = [];
  if (cols.sku === -1) missingRequired.push('SKU');
  if (cols.preco === -1 && cols.promo === -1 && cols.tieredPrices.length === 0) {
    missingRequired.push('Preço');
  }

  if (missingRequired.length > 0) {
    const foundCols =
      normalizedHeaders.length > 0 ? normalizedHeaders : firstNonEmptyRowHeaders;
    const foundLabel =
      foundCols.length > 0
        ? `Colunas normalizadas encontradas: [${foundCols.map((c) => `"${c}"`).join(', ')}].`
        : 'Nenhuma coluna com texto válido foi identificada na planilha.';

    return {
      rows: parsed,
      errors: [
        `Cabeçalho do Mercado Livre incompleto (faltando: ${missingRequired.join(', ')}). ${foundLabel}`,
      ],
    };
  }

  for (let r = dataStartRowIndex; r < rawRows.length; r++) {
    const row = rawRows[r];
    if (!Array.isArray(row) || row.length === 0) continue;

    const skuOriginal = String(row[cols.sku] ?? '').trim();
    const skuNormalizado = normalizeSkuKey(skuOriginal);
    if (
      !skuNormalizado ||
      skuNormalizado === '-' ||
      skuNormalizado === 'SKU' ||
      skuNormalizado === 'SELLER_SKU' ||
      skuNormalizado === 'CODIGO (SKU)' ||
      skuNormalizado === 'OBRIGATORIO' ||
      skuNormalizado === 'OPCIONAL' ||
      skuNormalizado === 'NAO EDITAVEL'
    ) {
      continue;
    }

    const rawPrecoComum = cols.preco !== -1 ? parseStrictPriceValue(row[cols.preco]) : null;
    const precoComum = rawPrecoComum !== null && rawPrecoComum > 0 ? rawPrecoComum : 0;

    const rawPrecoPromo = cols.promo !== -1 ? parseStrictPriceValue(row[cols.promo]) : null;
    const precoPromocao = rawPrecoPromo !== null && rawPrecoPromo > 0 ? rawPrecoPromo : 0;

    const precosAtacado = cols.tieredPrices
      .map((colIdx) => parseStrictPriceValue(row[colIdx]))
      .filter((val): val is number => val !== null && val > 0);

    const validPrices = [precoComum, precoPromocao, ...precosAtacado].filter((v) => v > 0);
    if (validPrices.length === 0) {
      continue; // Ignora linhas sem nenhum preço numérico válido > 0
    }

    const precoFinalPlanilha = Math.min(...validPrices);
    const precoAtacadoMinimo = precosAtacado.length > 0 ? Math.min(...precosAtacado) : 0;

    let fontePreco: PriceSourceType = 'normal';
    if (
      precoAtacadoMinimo > 0 &&
      precoAtacadoMinimo === precoFinalPlanilha &&
      (precoComum <= 0 || precoAtacadoMinimo < precoComum) &&
      (precoPromocao <= 0 || precoAtacadoMinimo <= precoPromocao)
    ) {
      fontePreco = 'atacado';
    } else if (
      precoPromocao > 0 &&
      precoPromocao === precoFinalPlanilha &&
      (precoComum <= 0 || precoPromocao < precoComum)
    ) {
      fontePreco = 'promocao';
    } else if (precoComum <= 0 && precoAtacadoMinimo > 0 && precoAtacadoMinimo === precoFinalPlanilha) {
      fontePreco = 'atacado';
    } else if (precoComum <= 0 && precoPromocao > 0 && precoPromocao === precoFinalPlanilha) {
      fontePreco = 'promocao';
    }

    const titulo = cols.titulo !== -1 ? String(row[cols.titulo] ?? '').trim() : '';
    const tarifaPlanilhaPercent =
      cols.tarifa !== -1 ? parsePercentCell(row[cols.tarifa]) : undefined;
    const tipoAnuncio =
      cols.tipo !== -1 ? normalizeMLListingType(row[cols.tipo]) : undefined;

    let alturaCm = cols.altura !== -1 ? parsePositiveMetric(row[cols.altura]) : 0;
    let larguraCm = cols.largura !== -1 ? parsePositiveMetric(row[cols.largura]) : 0;
    let profundidadeCm =
      cols.profundidade !== -1 ? parsePositiveMetric(row[cols.profundidade]) : 0;

    if ((alturaCm <= 0 || larguraCm <= 0 || profundidadeCm <= 0) && cols.dimensoes !== -1) {
      const combined = parseCombinedDimensionsCm(row[cols.dimensoes]);
      if (combined) {
        if (alturaCm <= 0) alturaCm = combined.alturaCm;
        if (larguraCm <= 0) larguraCm = combined.larguraCm;
        if (profundidadeCm <= 0) profundidadeCm = combined.profundidadeCm;
      }
    }

    const pesoFisicoPlanilhaKg =
      cols.pesoFisico !== -1 ? parsePositiveWeightKg(row[cols.pesoFisico], cols.pesoIsGrams) : 0;

    const pesoVolumetricoKg =
      alturaCm > 0 && larguraCm > 0 && profundidadeCm > 0
        ? (alturaCm * larguraCm * profundidadeCm) / 6000
        : 0;

    parsed.push({
      skuNormalizado,
      skuOriginal,
      titulo,
      precoComum: precoComum > 0 ? precoComum : precoFinalPlanilha,
      precoPromocao,
      precoAtacadoMinimo: precoAtacadoMinimo > 0 ? precoAtacadoMinimo : undefined,
      precosAtacado: precosAtacado.length > 0 ? precosAtacado : undefined,
      precoFinalPlanilha,
      fontePreco,
      tarifaPlanilhaPercent,
      tipoAnuncio,
      alturaCm: alturaCm > 0 ? alturaCm : undefined,
      larguraCm: larguraCm > 0 ? larguraCm : undefined,
      profundidadeCm: profundidadeCm > 0 ? profundidadeCm : undefined,
      pesoFisicoPlanilhaKg: pesoFisicoPlanilhaKg > 0 ? pesoFisicoPlanilhaKg : undefined,
      pesoVolumetricoKg: pesoVolumetricoKg > 0 ? pesoVolumetricoKg : undefined,
    });
  }

  if (parsed.length === 0) {
    errors.push(
      'Nenhum anúncio válido com SKU e Preço numérico foi encontrado na aba "Anúncios" do Mercado Livre.'
    );
  }

  return { rows: parsed, errors };
}

/**
 * Lê o Arquivo Bruto exportado do TikTok Shop:
 * - Cabeçalho na linha 3 (ou detectado dinamicamente quando houver linhas introdutórias/vazias acima)
 * - Ignora linhas de instrução/aviso (ex.: linhas 4 e 5 com "Obrigatório", "Não editável", "Insira o preço...")
 *   e linhas com SKU vazio
 * - Mapeamento prioritário:
 *   - Coluna C (índice 2): Nome do produto
 *   - Coluna F (índice 5): Preço de varejo (moeda local)
 *   - Coluna G (índice 6): SKU do vendedor
 */
export function parseTikTokShopWorkbook(workbook: XLSX.WorkBook): {
  rows: TikTokShopSheetRow[];
  errors: string[];
} {
  const errors: string[] = [];

  if (!workbook.SheetNames || workbook.SheetNames.length === 0) {
    return { rows: [], errors: ['A planilha do TikTok Shop está vazia.'] };
  }

  const getSkuHeaderScore = (cell: string): number => {
    if (!cell) return 0;
    if (cell === 'sku do vendedor' || cell === 'seller sku') return 12;
    if (cell.includes('sku do vendedor') || cell.includes('seller sku')) return 10;
    if (cell === 'sku') return 5;
    return 0;
  };

  const getPriceHeaderScore = (cell: string): number => {
    if (!cell) return 0;
    if (cell === 'preco de varejo (moeda local)' || cell === 'retail price (local currency)') {
      return 12;
    }
    if (cell.includes('preco de varejo') || cell.includes('retail price')) return 10;
    if (cell === 'preco' || cell === 'price') return 6;
    if (
      cell.includes('preco') &&
      !cell.includes('custo') &&
      !cell.includes('promoc') &&
      !cell.includes('minimo') &&
      !cell.includes('maximo') &&
      cell.length <= 45
    ) {
      return 4;
    }
    return 0;
  };

  const getNameHeaderScore = (cell: string): number => {
    if (!cell) return 0;
    if (cell === 'nome do produto' || cell === 'product name') return 8;
    if (cell.includes('nome do produto') || cell.includes('product name')) return 6;
    if (cell === 'titulo' || cell === 'title') return 3;
    return 0;
  };

  const extractRowsFromCandidate = (
    rawRows: any[][],
    headerRowIndex: number,
    cols: { sku: number; nome: number; preco: number }
  ): TikTokShopSheetRow[] => {
    const rows: TikTokShopSheetRow[] = [];

    for (let r = headerRowIndex + 1; r < rawRows.length; r++) {
      const row = rawRows[r];
      if (!Array.isArray(row) || row.length === 0) continue;

      // Ignora linhas de instrução/aviso (ex.: linhas 4 e 5) onde o preço não seja número válido
      const precoVarejo = parseStrictPriceValue(row[cols.preco]);
      if (precoVarejo === null || precoVarejo <= 0) continue;

      // Ignora linhas onde o SKU esteja vazio ou contenha texto de instrução
      const skuOriginal = String(row[cols.sku] ?? '').trim();
      const skuHeaderLike = normalizeHeaderText(skuOriginal);
      if (
        !skuOriginal ||
        skuHeaderLike === 'opcional' ||
        skuHeaderLike === 'obrigatorio' ||
        skuHeaderLike === 'nao editavel' ||
        skuHeaderLike.startsWith('et_title_') ||
        skuHeaderLike.startsWith('ps_') ||
        skuHeaderLike.startsWith('insira ')
      ) {
        continue;
      }

      const skuNormalizado = normalizeSkuKey(skuOriginal);
      if (!skuNormalizado) continue;

      const rawNome = cols.nome !== -1 ? String(row[cols.nome] ?? '').trim() : '';
      const nomeNorm = normalizeHeaderText(rawNome);
      const nomeProduto =
        nomeNorm === 'obrigatorio' || nomeNorm === 'opcional' || nomeNorm === 'nao editavel'
          ? ''
          : rawNome;

      rows.push({
        skuNormalizado,
        skuOriginal,
        nomeProduto,
        precoVarejo,
      });
    }

    return rows;
  };

  interface TikTokCandidate {
    sheetName: string;
    headerRowIndex: number;
    cols: { sku: number; nome: number; preco: number };
    headerScore: number;
    rows: TikTokShopSheetRow[];
    totalSheetRows: number;
    skuHeaderLabel: string;
    priceHeaderLabel: string;
    sampleRejectedCell?: string;
  }

  let hasAnyRow = false;
  const candidates: TikTokCandidate[] = [];

  for (const sheetName of workbook.SheetNames) {
    const ws = workbook.Sheets[sheetName];
    if (!ws) continue;
    const rawRows = extractFullSheetRows(ws);
    if (!Array.isArray(rawRows) || rawRows.length === 0) continue;
    hasAnyRow = true;

    for (let r = 0; r < Math.min(40, rawRows.length); r++) {
      const row = rawRows[r];
      if (!Array.isArray(row) || row.every((c) => !normalizeHeaderText(c))) continue;

      const nonEmptyCells = row.map((c) => normalizeHeaderText(c)).filter(Boolean);
      const hasExplicitTikTokHeader = nonEmptyCells.some(
        (c) =>
          c.includes('sku do vendedor') ||
          c.includes('seller sku') ||
          c.includes('preco de varejo') ||
          c.includes('retail price')
      );

      // Ignora linhas puramente de metadados técnicos ou instruções (exceto se contiver cabeçalho explícito)
      const isInstructionRow =
        !hasExplicitTikTokHeader &&
        (nonEmptyCells.some(
          (c) => c.startsWith('insira ') || c === 'obrigatorio' || c === 'nao editavel'
        ) ||
          nonEmptyCells.filter((c) => c.startsWith('et_title_') || c.startsWith('ps_')).length >= 2);
      if (isInstructionRow) continue;

      let bestSku = { idx: -1, score: 0, label: '' };
      let bestPrice = { idx: -1, score: 0, label: '' };
      let bestName = { idx: -1, score: 0 };

      for (let c = 0; c < row.length; c++) {
        const cell = normalizeHeaderText(row[c]);
        if (!cell) continue;

        const skuScore = getSkuHeaderScore(cell) + (c === 6 ? 2 : 0);
        if (getSkuHeaderScore(cell) > 0 && skuScore > bestSku.score) {
          bestSku = { idx: c, score: skuScore, label: String(row[c] ?? '').trim() };
        }

        const priceScore = getPriceHeaderScore(cell) + (c === 5 ? 2 : 0);
        if (getPriceHeaderScore(cell) > 0 && priceScore > bestPrice.score) {
          bestPrice = { idx: c, score: priceScore, label: String(row[c] ?? '').trim() };
        }

        const nameScore = getNameHeaderScore(cell) + (c === 2 ? 2 : 0);
        if (getNameHeaderScore(cell) > 0 && nameScore > bestName.score) {
          bestName = { idx: c, score: nameScore };
        }
      }

      if (bestSku.idx !== -1 && bestPrice.idx !== -1 && bestSku.idx !== bestPrice.idx) {
        let headerScore = bestSku.score + bestPrice.score + bestName.score;
        if (r === 2 && bestSku.idx === 6 && bestPrice.idx === 5) {
          headerScore += 6;
        }
        const cols = { sku: bestSku.idx, nome: bestName.idx, preco: bestPrice.idx };
        const extracted = extractRowsFromCandidate(rawRows, r, cols);

        let sampleRejectedCell: string | undefined;
        if (extracted.length === 0) {
          for (let sr = r + 1; sr < Math.min(rawRows.length, r + 15); sr++) {
            const sampleRow = rawRows[sr];
            if (!Array.isArray(sampleRow)) continue;
            const pVal = String(sampleRow[cols.preco] ?? '').trim();
            const sVal = String(sampleRow[cols.sku] ?? '').trim();
            const pNorm = normalizeHeaderText(pVal);
            if (
              (pVal || sVal) &&
              pNorm !== 'obrigatorio' &&
              pNorm !== 'nao editavel' &&
              pNorm !== 'opcional' &&
              !pNorm.startsWith('insira ')
            ) {
              sampleRejectedCell = `linha ${sr + 1}: Preço="${pVal || '(vazio)'}", SKU="${
                sVal || '(vazio)'
              }"`;
              break;
            }
          }
        }

        candidates.push({
          sheetName,
          headerRowIndex: r,
          cols,
          headerScore,
          rows: extracted,
          totalSheetRows: rawRows.length,
          skuHeaderLabel: bestSku.label,
          priceHeaderLabel: bestPrice.label,
          sampleRejectedCell,
        });
      }
    }
  }

  if (!hasAnyRow) {
    return { rows: [], errors: ['A planilha do TikTok Shop está vazia.'] };
  }

  if (candidates.length === 0) {
    return {
      rows: [],
      errors: [
        'Cabeçalho do TikTok Shop não reconhecido. Esperado na linha 3: "Nome do produto" (Coluna C), "Preço de varejo (moeda local)" (Coluna F) e "SKU do vendedor" (Coluna G).',
      ],
    };
  }

  // Prioriza o candidato que realmente possui anúncios válidos (evitando abas de Instruções/Guia)
  candidates.sort((a, b) => {
    const aHasRows = a.rows.length > 0 ? 1 : 0;
    const bHasRows = b.rows.length > 0 ? 1 : 0;
    if (aHasRows !== bHasRows) return bHasRows - aHasRows;
    if (a.rows.length !== b.rows.length) return b.rows.length - a.rows.length;
    return b.headerScore - a.headerScore;
  });

  const best = candidates[0];
  if (best.rows.length === 0) {
    const sampleHint = best.sampleRejectedCell ? ` | Exemplo lido (${best.sampleRejectedCell})` : '';
    errors.push(
      `Nenhum anúncio válido foi encontrado na planilha do TikTok Shop (aba "${best.sheetName}", ${best.totalSheetRows} linhas lidas, cabeçalho linha ${
        best.headerRowIndex + 1
      }, colunas "${best.priceHeaderLabel}" e "${best.skuHeaderLabel}"${sampleHint}).`
    );
  }

  return { rows: best.rows, errors };
}

/**
 * Executa o cruzamento (merge) entre a Planilha Base do Bling e os arquivos do marketplace selecionado.
 */
export function mergeMarketplaceWithBling(params: {
  channel: BatchChannel;
  blingMap: Map<string, BlingProductRecord> | null;
  shopeeCommonRows?: ShopeeCommonRow[];
  shopeePromoMap?: Map<string, number> | null;
  mlRows?: MercadoLivreSheetRow[];
  tiktokRows?: TikTokShopSheetRow[];
  fallbackWeightKg: number;
}): { items: MergedMarketplaceItem[]; summary: MergeSummary } {
  const {
    channel,
    blingMap,
    shopeeCommonRows = [],
    shopeePromoMap = null,
    mlRows = [],
    tiktokRows = [],
    fallbackWeightKg,
  } = params;

  const items: MergedMarketplaceItem[] = [];

  if (channel === 'shopee') {
    shopeeCommonRows.forEach((row, index) => {
      const bling = row.skuNormalizado && blingMap ? blingMap.get(row.skuNormalizado) : undefined;
      const statusCruzamento: CruzamentoStatus = bling ? 'OK' : 'SEM_CUSTO_BLING';

      const promoPrice =
        row.skuNormalizado && shopeePromoMap ? shopeePromoMap.get(row.skuNormalizado) ?? 0 : 0;
      const emPromocao = promoPrice > 0;
      const precoFinalVenda = emPromocao ? promoPrice : row.precoComum;

      const pesoBruto = bling ? bling.pesoBruto : 0;
      const semPesoBling = pesoBruto < 0.001;
      const pesoCalculoUsado = semPesoBling ? fallbackWeightKg : pesoBruto;

      items.push({
        id: `shopee-${index}-${row.skuNormalizado || 'SEM-SKU'}`,
        channel: 'shopee',
        sku: row.skuOriginal,
        skuNormalizado: row.skuNormalizado,
        titulo: row.nomeProduto || bling?.descricao || `Produto ${row.skuOriginal}`,
        precoComum: row.precoComum,
        precoPromocao: promoPrice,
        precoFinalVenda,
        precoOriginalImportado: precoFinalVenda,
        precoSimulado: false,
        emPromocao,
        precoCusto: bling ? bling.precoCusto : 0,
        estoqueFisico: bling ? bling.estoqueFisico : 0,
        pesoBruto,
        pesoFisicoOrigem: semPesoBling ? 'nenhum' : 'bling',
        pesoCalculoUsado,
        criterioPesoFrete: semPesoBling ? 'padrao' : 'fisico',
        semPesoBling,
        statusCruzamento,
      });
    });
  } else if (channel === 'tiktok') {
    tiktokRows.forEach((row, index) => {
      const bling = row.skuNormalizado && blingMap ? blingMap.get(row.skuNormalizado) : undefined;
      const statusCruzamento: CruzamentoStatus = bling ? 'OK' : 'SEM_CUSTO_BLING';

      const pesoBruto = bling ? bling.pesoBruto : 0;
      const semPesoBling = pesoBruto < 0.001;
      const pesoCalculoUsado = semPesoBling ? fallbackWeightKg : pesoBruto;

      items.push({
        id: `tiktok-${index}-${row.skuNormalizado || 'SEM-SKU'}`,
        channel: 'tiktok',
        sku: row.skuOriginal,
        skuNormalizado: row.skuNormalizado,
        titulo: row.nomeProduto || bling?.descricao || `Produto ${row.skuOriginal}`,
        precoComum: row.precoVarejo,
        precoPromocao: 0,
        precoFinalVenda: row.precoVarejo,
        precoOriginalImportado: row.precoVarejo,
        precoSimulado: false,
        emPromocao: false,
        precoCusto: bling ? bling.precoCusto : 0,
        estoqueFisico: bling ? bling.estoqueFisico : 0,
        pesoBruto,
        pesoFisicoOrigem: semPesoBling ? 'nenhum' : 'bling',
        pesoCalculoUsado,
        criterioPesoFrete: semPesoBling ? 'padrao' : 'fisico',
        semPesoBling,
        statusCruzamento,
      });
    });
  } else {
    mlRows.forEach((row, index) => {
      const bling = row.skuNormalizado && blingMap ? blingMap.get(row.skuNormalizado) : undefined;
      const statusCruzamento: CruzamentoStatus = bling ? 'OK' : 'SEM_CUSTO_BLING';

      const emPromocao = row.fontePreco === 'promocao';
      const emAtacado = row.fontePreco === 'atacado';
      const precoFinalVenda = row.precoFinalPlanilha;

      const pesoBrutoBling = bling ? bling.pesoBruto : 0;
      const pesoFisicoPlanilha = row.pesoFisicoPlanilhaKg ?? 0;
      const pesoFisicoOrigem: 'bling' | 'planilha' | 'nenhum' =
        pesoFisicoPlanilha >= 0.001 ? 'planilha' : pesoBrutoBling >= 0.001 ? 'bling' : 'nenhum';
      const pesoFisicoBase =
        pesoFisicoPlanilha >= 0.001 ? pesoFisicoPlanilha : pesoBrutoBling >= 0.001 ? pesoBrutoBling : 0;
      const pesoVolumetricoKg = row.pesoVolumetricoKg ?? 0;

      // Peso considerado para frete do Mercado Livre: maior valor entre o peso físico (planilha ML -> fallback Bling)
      // e o peso volumétrico ((A × L × P) / 6000).
      const pesoConsiderado = Math.max(pesoFisicoBase, pesoVolumetricoKg);
      const semPesoBling = pesoConsiderado < 0.001;
      const pesoCalculoUsado = semPesoBling ? fallbackWeightKg : pesoConsiderado;
      const criterioPesoFrete: WeightSourceType = semPesoBling
        ? 'padrao'
        : pesoVolumetricoKg > pesoFisicoBase
        ? 'volumetrico'
        : 'fisico';

      items.push({
        id: `ml-${index}-${row.skuNormalizado || 'SEM-SKU'}`,
        channel: 'mercadolivre',
        sku: row.skuOriginal,
        skuNormalizado: row.skuNormalizado,
        titulo: row.titulo || bling?.descricao || `Anúncio ${row.skuOriginal}`,
        precoComum: row.precoComum,
        precoPromocao: row.precoPromocao,
        precoAtacadoMinimo: row.precoAtacadoMinimo,
        fontePreco: row.fontePreco,
        precoFinalVenda,
        precoOriginalImportado: precoFinalVenda,
        precoSimulado: false,
        emPromocao,
        emAtacado,
        precoCusto: bling ? bling.precoCusto : 0,
        estoqueFisico: bling ? bling.estoqueFisico : 0,
        pesoBruto: pesoFisicoBase,
        pesoFisicoPlanilha: pesoFisicoPlanilha > 0 ? pesoFisicoPlanilha : undefined,
        pesoFisicoOrigem,
        alturaCm: row.alturaCm,
        larguraCm: row.larguraCm,
        profundidadeCm: row.profundidadeCm,
        pesoVolumetricoKg: pesoVolumetricoKg > 0 ? pesoVolumetricoKg : undefined,
        pesoCalculoUsado,
        criterioPesoFrete,
        semPesoBling,
        statusCruzamento,
        tarifaPlanilhaPercent: row.tarifaPlanilhaPercent,
        tipoAnuncioML: row.tipoAnuncio,
      });
    });
  }

  const totalEmPromocao = items.filter((i) => i.emPromocao).length;
  const totalSemCustoBling = items.filter((i) => i.statusCruzamento === 'SEM_CUSTO_BLING').length;
  const totalCruzadosOk = items.length - totalSemCustoBling;

  return {
    items,
    summary: {
      totalAnuncios: items.length,
      totalEmPromocao,
      totalSemCustoBling,
      totalCruzadosOk,
    },
  };
}

function round2(val: number): number {
  if (!Number.isFinite(val)) return 0;
  return Math.round(val * 100) / 100;
}

/**
 * Conecta os dados consolidados (precoFinalVenda, Preço de custo e Peso bruto)
 * ao motor oficial de cálculo de comissões, impostos, frete e margens do Precifica Fácil.
 */
export function auditMergedItem(
  item: MergedMarketplaceItem,
  baseSettings: AppSettings,
  params: AuditBatchParams
): AuditedBatchItem {
  const rawAffiliateCommission =
    params.tiktokAffiliateCommission !== undefined
      ? params.tiktokAffiliateCommission
      : (baseSettings.tiktok.affiliateCommission || 0);
  const affiliateCommission = Math.max(
    0,
    Number.isFinite(rawAffiliateCommission) ? rawAffiliateCommission : 0
  );

  const effectiveSettings: AppSettings = {
    ...baseSettings,
    simplesNacional: params.taxPercent,
    mercadoLivre: {
      ...baseSettings.mercadoLivre,
      contributionMargin: params.targetMarginPercent,
      classicCommission: params.mlClassicCommission,
      premiumCommission: params.mlPremiumCommission,
    },
    shopee: {
      ...baseSettings.shopee,
      contributionMargin: params.targetMarginPercent,
      inCampaign: params.shopeeInCampaign,
    },
    tiktok: {
      ...baseSettings.tiktok,
      contributionMargin: params.targetMarginPercent,
      affiliateCommission,
    },
  };

  const zeroMarginSettings: AppSettings = {
    ...effectiveSettings,
    mercadoLivre: { ...effectiveSettings.mercadoLivre, contributionMargin: 0 },
    shopee: { ...effectiveSettings.shopee, contributionMargin: 0 },
    tiktok: { ...effectiveSettings.tiktok, contributionMargin: 0 },
  };

  const cost = Math.max(0, item.precoCusto);
  const price = Math.max(0, item.precoFinalVenda);
  const weightForCalc =
    item.pesoCalculoUsado >= 0.001
      ? item.pesoCalculoUsado
      : params.fallbackWeightKg >= 0.001
      ? params.fallbackWeightKg
      : 0.5;

  if (item.channel === 'shopee') {
    const sim = simulateMargin(cost, price, weightForCalc, effectiveSettings).find(
      (r) => r.platform === Platform.SHOPEE
    );

    const idealResult = cost > 0 ? calculateShopeePrice(cost, effectiveSettings) : null;
    const floorResult = cost > 0 ? calculateShopeePrice(cost, zeroMarginSettings) : null;

    const comissaoPercent = sim?.commissionPercent ?? 0;
    const comissaoValor = sim?.commission ?? 0;
    const freteTaxaValor = sim?.fixedFee ?? 0;
    const impostoValor = sim?.tax ?? 0;
    const lucroBruto = sim?.grossProfit ?? 0;
    const margemRealPercent = sim?.calculatedMargin ?? 0;

    const precoSugerido =
      idealResult && Number.isFinite(idealResult.finalPrice) ? round2(idealResult.finalPrice) : 0;
    const pontoEquilibrio =
      floorResult && Number.isFinite(floorResult.finalPrice) ? round2(floorResult.finalPrice) : 0;

    let statusMargem: MarginAuditStatus = 'saudavel';
    if (price <= 0 || lucroBruto <= 0 || margemRealPercent <= 0) {
      statusMargem = 'prejuizo';
    } else if (margemRealPercent < params.targetMarginPercent - 0.05) {
      statusMargem = 'alerta';
    }

    return {
      ...item,
      comissaoPercent: round2(comissaoPercent),
      comissaoValor: round2(comissaoValor),
      freteTaxaValor: round2(freteTaxaValor),
      impostoPercent: round2(params.taxPercent),
      impostoValor: round2(impostoValor),
      lucroBruto: round2(lucroBruto),
      margemRealPercent: round2(margemRealPercent),
      precoSugerido,
      pontoEquilibrio,
      statusMargem,
    };
  }

  if (item.channel === 'tiktok') {
    const tiktokFees = getTikTokShopFeeComponents(price, affiliateCommission);
    const sim = simulateMargin(cost, price, weightForCalc, effectiveSettings).find(
      (r) => r.platform === Platform.TIKTOK_SHOP
    );

    const idealResult =
      cost > 0 ? calculateTikTokShopPrice(cost, effectiveSettings, affiliateCommission) : null;
    const floorResult =
      cost > 0 ? calculateTikTokShopPrice(cost, zeroMarginSettings, affiliateCommission) : null;

    const comissaoBasePercent = tiktokFees.baseCommissionPercent * 100;
    const comissaoAfiliadoPercent = affiliateCommission;
    const comissaoBaseValor = price * tiktokFees.baseCommissionPercent;
    const comissaoAfiliadoValor = price * tiktokFees.affiliateCommissionPercentDecimal;

    const comissaoPercent = sim?.commissionPercent ?? tiktokFees.totalCommissionPercent * 100;
    const comissaoValor = sim?.commission ?? price * tiktokFees.totalCommissionPercent;
    const freteTaxaValor = sim?.fixedFee ?? tiktokFees.fixedFee;
    const impostoValor = sim?.tax ?? 0;
    const lucroBruto = sim?.grossProfit ?? 0;
    const margemRealPercent = sim?.calculatedMargin ?? 0;

    const precoSugerido =
      idealResult && Number.isFinite(idealResult.finalPrice) ? round2(idealResult.finalPrice) : 0;
    const pontoEquilibrio =
      floorResult && Number.isFinite(floorResult.finalPrice) ? round2(floorResult.finalPrice) : 0;

    let statusMargem: MarginAuditStatus = 'saudavel';
    if (price <= 0 || lucroBruto <= 0 || margemRealPercent <= 0) {
      statusMargem = 'prejuizo';
    } else if (margemRealPercent < params.targetMarginPercent - 0.05) {
      statusMargem = 'alerta';
    }

    return {
      ...item,
      comissaoPercent: round2(comissaoPercent),
      comissaoValor: round2(comissaoValor),
      comissaoBasePercent: round2(comissaoBasePercent),
      comissaoBaseValor: round2(comissaoBaseValor),
      comissaoAfiliadoPercent: round2(comissaoAfiliadoPercent),
      comissaoAfiliadoValor: round2(comissaoAfiliadoValor),
      freteTaxaValor: round2(freteTaxaValor),
      impostoPercent: round2(params.taxPercent),
      impostoValor: round2(impostoValor),
      lucroBruto: round2(lucroBruto),
      margemRealPercent: round2(margemRealPercent),
      precoSugerido,
      pontoEquilibrio,
      statusMargem,
    };
  }

  // Mercado Livre: determina comissão (tarifa da planilha se presente, senão Clássico ou Premium)
  const activeType = item.tipoAnuncioML ?? params.mlListingType;
  const chosenCommission =
    item.tarifaPlanilhaPercent && item.tarifaPlanilhaPercent > 0
      ? item.tarifaPlanilhaPercent
      : activeType === 'premium'
      ? params.mlPremiumCommission
      : params.mlClassicCommission;

  const mlSettings: AppSettings = {
    ...effectiveSettings,
    mercadoLivre: {
      ...effectiveSettings.mercadoLivre,
      classicCommission: chosenCommission,
      premiumCommission: chosenCommission,
    },
  };
  const mlZeroSettings: AppSettings = {
    ...mlSettings,
    mercadoLivre: { ...mlSettings.mercadoLivre, contributionMargin: 0 },
  };

  const sim = simulateMargin(cost, price, weightForCalc, mlSettings).find(
    (r) => r.platform === Platform.ML_CLASSICO
  );

  const commDecimal = chosenCommission / 100;
  const idealResult =
    cost > 0 ? calculateMercadoLivrePrice(cost, commDecimal, weightForCalc, mlSettings) : null;
  const floorResult =
    cost > 0 ? calculateMercadoLivrePrice(cost, commDecimal, weightForCalc, mlZeroSettings) : null;

  const comissaoValor = sim?.commission ?? 0;
  const freteTaxaValor = sim?.fixedFee ?? 0;
  const impostoValor = sim?.tax ?? 0;
  const lucroBruto = sim?.grossProfit ?? 0;
  const margemRealPercent = sim?.calculatedMargin ?? 0;

  const precoSugerido =
    idealResult && Number.isFinite(idealResult.finalPrice) ? round2(idealResult.finalPrice) : 0;
  const pontoEquilibrio =
    floorResult && Number.isFinite(floorResult.finalPrice) ? round2(floorResult.finalPrice) : 0;

  let statusMargem: MarginAuditStatus = 'saudavel';
  if (price <= 0 || lucroBruto <= 0 || margemRealPercent <= 0) {
    statusMargem = 'prejuizo';
  } else if (margemRealPercent < params.targetMarginPercent - 0.05) {
    statusMargem = 'alerta';
  }

  return {
    ...item,
    tipoAnuncioAplicado: activeType,
    comissaoPercent: round2(chosenCommission),
    comissaoValor: round2(comissaoValor),
    freteTaxaValor: round2(freteTaxaValor),
    impostoPercent: round2(params.taxPercent),
    impostoValor: round2(impostoValor),
    lucroBruto: round2(lucroBruto),
    margemRealPercent: round2(margemRealPercent),
    precoSugerido,
    pontoEquilibrio,
    statusMargem,
  };
}

/**
 * Gera planilhas XLSX modelo oficiais para Bling, Shopee (Comum + Promoção) e Mercado Livre
 * para testes imediatos do cruzamento sem PROCV.
 */
export function generateBlingSampleWorkbook(): XLSX.WorkBook {
  const data = [
    {
      'Código (SKU)': 'FONE-BT-TWS',
      'Descrição': 'Fone Bluetooth Sem Fio TWS Cancelamento de Ruído',
      'Preço de custo': 'R$ 32,50',
      'Estoque físico': 42,
      'Peso bruto': '0,250',
    },
    {
      'Código (SKU)': 'GARRAFA-INOX-1L',
      'Descrição': 'Garrafa Térmica Inox 1 Litro Parede Dupla',
      'Preço de custo': 'R$ 39,90',
      'Estoque físico': 18,
      'Peso bruto': '0,650',
    },
    {
      'Código (SKU)': 'MOCHILA-EXEC-01',
      'Descrição': 'Mochila Executiva Impermeável Notebook 15.6',
      'Preço de custo': 'R$ 68,00',
      'Estoque físico': 15,
      'Peso bruto': '1,250',
    },
    {
      'Código (SKU)': 'KIT-CABO-USBC',
      'Descrição': 'Kit 3 Cabos USB-C Turbo Reforçado 1.5m',
      'Preço de custo': 'R$ 11,20',
      'Estoque físico': 120,
      'Peso bruto': '0,180',
    },
    {
      'Código (SKU)': 'LUMINARIA-TOUCH',
      'Descrição': 'Luminária LED Touch Recarregável para Mesa',
      'Preço de custo': 'R$ 24,00',
      'Estoque físico': 30,
      'Peso bruto': '0,420',
    },
  ];
  const ws = XLSX.utils.json_to_sheet(data);
  const wb = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(wb, ws, 'Base Bling');
  return wb;
}

export function generateShopeeCommonSampleWorkbook(): XLSX.WorkBook {
  const data = [
    {
      'SKU de referência': 'fone-bt-tws ',
      'Nome do Produto': 'Fone de Ouvido Bluetooth TWS Pro Bateria Longa',
      'Preço': 'R$ 89,90',
    },
    {
      'SKU de referência': 'GARRAFA-INOX-1L',
      'Nome do Produto': 'Garrafa Térmica Inox 1L Mantém Gelado 24h',
      'Preço': 'R$ 99,90',
    },
    {
      'SKU de referência': 'KIT-CABO-USBC',
      'Nome do Produto': 'Kit 3 Cabos Carregador Tipo C Turbo',
      'Preço': 'R$ 29,90',
    },
    {
      'SKU de referência': 'LUMINARIA-TOUCH',
      'Nome do Produto': 'Luminária de Mesa LED Sem Fio Touch',
      'Preço': 'R$ 54,90',
    },
    {
      'SKU de referência': 'SKU-NAO-CADASTRADO',
      'Nome do Produto': 'Suporte Veicular Magnético Universal',
      'Preço': 'R$ 34,90',
    },
  ];
  const ws = XLSX.utils.json_to_sheet(data);
  const wb = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(wb, ws, 'Shopee Preço Comum');
  return wb;
}

export function generateShopeePromoSampleWorkbook(): XLSX.WorkBook {
  const data = [
    {
      'Nº de Ref. Parent SKU. (Opcional)': 'FONE-BT-TWS',
      'Nº de Ref. SKU': 'FONE-BT-TWS',
      'Preço de desconto': 'R$ 69,90',
    },
    {
      'Nº de Ref. Parent SKU. (Opcional)': 'KIT-CABO-USBC',
      'Nº de Ref. SKU': '',
      'Preço de desconto': 'R$ 22,50',
    },
  ];
  const ws = XLSX.utils.json_to_sheet(data);
  const wb = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(wb, ws, 'Shopee Promoção');
  return wb;
}

export function generateMLSampleWorkbook(): XLSX.WorkBook {
  // Simula a estrutura real exportada pelo Mercado Livre (abas "Ajuda" + "Anúncios",
  // linha 1 com IDs internos, linha 4 com nomes em português, linhas 1-6 de cabeçalho/instrução e dados a partir da linha 7)
  const helpSheet = XLSX.utils.aoa_to_sheet([
    ['Ajuda - Edição massiva de anúncios Mercado Livre'],
    ['Esta aba contém apenas instruções de preenchimento e deve ser ignorada na importação.'],
    ['SKU', 'Preço', 'Preço em promoção'],
    ['EXEMPLO-AJUDA', 999.99, 888.88],
  ]);

  // Colunas A..AF (32 colunas) alinhadas com o template real:
  // A(0)=ITEM_ID, D(3)=TITLE, J(9)=PRICE, K(10)=SALE_PRICE,
  // N(13)=TIERED_PRICING_PRICE_1, P(15)=TIERED_PRICING_PRICE_2, R(17)=TIERED_PRICING_PRICE_3,
  // T(19)=TIERED_PRICING_PRICE_4, V(21)=TIERED_PRICING_PRICE_5, X(23)=SKU,
  // Z(25)=LISTING_TYPE, AA(26)=FEE_PER_SALE, AC(28)=SHIPPING_HEIGHT, AD(29)=SHIPPING_WIDTH,
  // AE(30)=SHIPPING_DEPTH, AF(31)=SHIPPING_WEIGHT
  const row1InternalIds = [
    'ITEM_ID', 'VARIATION_ID', 'STATUS', 'TITLE', 'DESCRIPTION', 'CATEGORY', 'CURRENCY', 'QUANTITY', 'CONDITION',
    'PRICE', 'SALE_PRICE', 'TIERED_PRICING_MIN_QTY_1', 'TIERED_PRICING_MAX_QTY_1', 'TIERED_PRICING_PRICE_1',
    'TIERED_PRICING_MIN_QTY_2', 'TIERED_PRICING_PRICE_2', 'TIERED_PRICING_MIN_QTY_3', 'TIERED_PRICING_PRICE_3',
    'TIERED_PRICING_MIN_QTY_4', 'TIERED_PRICING_PRICE_4', 'TIERED_PRICING_MIN_QTY_5', 'TIERED_PRICING_PRICE_5',
    'GTIN', 'SKU', 'CHANNEL', 'LISTING_TYPE', 'FEE_PER_SALE', 'SHIPPING_MODE',
    'SHIPPING_HEIGHT', 'SHIPPING_WIDTH', 'SHIPPING_DEPTH', 'SHIPPING_WEIGHT',
  ];

  const row2Meta = new Array(32).fill('');
  row2Meta[0] = 'Metadados da exportação Mercado Livre';

  const row3Section = new Array(32).fill('');
  row3Section[9] = 'Preços e Atacado';
  row3Section[25] = 'Exposição e Tarifas';
  row3Section[28] = 'Dimensões e Peso do Envio';

  const row4PtHeaders = [
    'Código do anúncio', 'Código da variação', 'Status', 'Título', 'Descrição', 'Categoria', 'Moeda', 'Estoque', 'Condição',
    'Preço', 'Preço em promoção', 'Qtd mín. atacado 1', 'Qtd máx. atacado 1', 'Preço de cada unidade',
    'Qtd mín. atacado 2', 'Preço de cada unidade', 'Qtd mín. atacado 3', 'Preço de cada unidade',
    'Qtd mín. atacado 4', 'Preço de cada unidade', 'Qtd mín. atacado 5', 'Preço de cada unidade',
    'Código universal', 'SKU', 'Canal', 'Tipo de anúncio', 'Tarifa de venda', 'Modo de envio',
    'Altura (cm)', 'Largura (cm)', 'Profundidade (cm)', 'Peso físico (kg)',
  ];

  const row5Instructions = new Array(32).fill('Opcional');
  row5Instructions[3] = 'Obrigatório';
  row5Instructions[9] = 'Obrigatório';
  row5Instructions[23] = 'Código interno (SKU)';
  row5Instructions[26] = 'Percentual ou "-" para padrão';

  const row6HelpHint = new Array(32).fill('');
  row6HelpHint[9] = 'Não inclua símbolos de moeda';
  row6HelpHint[28] = 'Medidas em cm para cálculo de peso volumétrico';

  const makeMLRow = (cfg: {
    itemId: string;
    titulo: string;
    preco: number | string;
    promo?: number | string;
    atacado?: (number | string)[];
    sku: string;
    tipo?: string;
    tarifa?: number | string;
    altura?: number | string;
    largura?: number | string;
    profundidade?: number | string;
    pesoFisico?: number | string;
  }) => {
    const r: (string | number)[] = new Array(32).fill('-');
    r[0] = cfg.itemId;
    r[2] = 'Ativo';
    r[3] = cfg.titulo;
    r[9] = cfg.preco;
    r[10] = cfg.promo ?? '-';
    const tierCols = [13, 15, 17, 19, 21];
    (cfg.atacado ?? []).forEach((val, idx) => {
      if (tierCols[idx] !== undefined) r[tierCols[idx]] = val;
    });
    r[23] = cfg.sku;
    r[25] = cfg.tipo ?? '-';
    r[26] = cfg.tarifa ?? '-';
    r[28] = cfg.altura ?? '-';
    r[29] = cfg.largura ?? '-';
    r[30] = cfg.profundidade ?? '-';
    r[31] = cfg.pesoFisico ?? '-';
    return r;
  };

  const dataRows = [
    makeMLRow({
      itemId: 'MLB4001001',
      titulo: 'Fone Bluetooth Sem Fio TWS Alta Definição',
      preco: 99.9,
      promo: 84.9,
      sku: 'FONE-BT-TWS',
      tipo: 'Clássico',
      tarifa: '-', // fallback para Clássico configurado
      altura: 18,
      largura: 12,
      profundidade: 6, // vol = 0.216 kg < 0.250 kg físico Bling -> usa físico (0.250 kg)
      pesoFisico: 0.25,
    }),
    makeMLRow({
      itemId: 'MLB4001002',
      titulo: 'Garrafa Térmica Inox 1 Litro Academia',
      preco: 109.9,
      promo: 99.9,
      atacado: [89.9, 79.9], // menor preço = 79.90 (atacado)
      sku: 'GARRAFA-INOX-1L',
      tipo: 'Premium',
      tarifa: '14%', // tarifa explícita da planilha
      altura: 26,
      largura: 10,
      profundidade: 10, // vol = 0.433 kg < 0.650 kg físico Bling -> usa físico (0.650 kg)
      pesoFisico: 0.65,
    }),
    makeMLRow({
      itemId: 'MLB4001003',
      titulo: 'Mochila Executiva Impermeável Para Notebook',
      preco: 139.9,
      promo: 112.0,
      sku: 'MOCHILA-EXEC-01',
      tipo: 'Premium',
      tarifa: 0, // zerado -> fallback para Premium configurado
      altura: 45,
      largura: 35,
      profundidade: 20, // vol = 31500 / 6000 = 5.250 kg > 1.250 kg físico -> aplica volumétrico (5.250 kg)
      pesoFisico: 1.25,
    }),
    makeMLRow({
      itemId: 'MLB4001004',
      titulo: 'Luminária LED Touch Mesa Escritório',
      preco: 49.9,
      sku: 'LUMINARIA-TOUCH',
      tipo: 'Clássico',
      tarifa: '-',
      altura: 20,
      largura: 15,
      profundidade: 10, // vol = 0.500 kg > 0.420 kg físico -> aplica volumétrico (0.500 kg, faixa 0,5 a 1 kg)
      pesoFisico: 0.42,
    }),
    makeMLRow({
      itemId: 'MLB4001005',
      titulo: 'Adaptador HDMI 4K USB-C Hub',
      preco: 59.9,
      sku: 'ML-SEM-BLING-99',
      tipo: 'Clássico',
      tarifa: 0.12, // decimal 0.12 -> 12%
      altura: 15,
      largura: 15,
      profundidade: 10, // vol = 0.375 kg > 0.350 kg físico -> aplica volumétrico (0.375 kg)
      pesoFisico: 0.35, // fallback físico pois Bling não possui este SKU
    }),
  ];

  const anunciosSheet = XLSX.utils.aoa_to_sheet([
    row1InternalIds,
    row2Meta,
    row3Section,
    row4PtHeaders,
    row5Instructions,
    row6HelpHint,
    ...dataRows,
  ]);

  const wb = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(wb, helpSheet, 'Ajuda');
  XLSX.utils.book_append_sheet(wb, anunciosSheet, 'Anúncios');
  return wb;
}

export function generateTikTokSampleWorkbook(): XLSX.WorkBook {
  // Simula exatamente a estrutura bruta exportada do TikTok Shop:
  // Linha 1-2: Metadados/título do template
  // Linha 3: Cabeçalho (Col C = Nome do produto, Col F = Preço de varejo (moeda local), Col G = SKU do vendedor)
  // Linhas 4-5: Avisos/instruções ("Obrigatório", "Não editável", "Insira o preço...")
  // Linha 6+: Produtos reais (aceita ponto ou vírgula decimal)
  const aoa: (string | number)[][] = [
    ['TikTok Shop - Atualização em Massa de Preço e Estoque', '', '', '', '', '', ''],
    ['Versão do modelo: v2', '', '', '', '', '', ''],
    [
      'ID do produto',
      'ID da categoria',
      'Nome do produto',
      'ID do SKU',
      'Propriedade de variação',
      'Preço de varejo (moeda local)',
      'SKU do vendedor',
    ],
    [
      'Não editável',
      'Não editável',
      'Obrigatório',
      'Não editável',
      'Opcional',
      'Obrigatório',
      'Opcional',
    ],
    [
      'Identificador interno do produto.',
      'Categoria no TikTok Shop.',
      'Título exibido no anúncio.',
      'Identificador da variante.',
      'Cor ou tamanho.',
      'Insira o preço do produto ou da variante. NÃO inclua nenhum símbolo de moeda.',
      'Insira o código SKU interno da loja.',
    ],
    ['172940001', '601226', 'Fone Bluetooth TWS Cancelamento de Ruído', '9001', 'Preto', 79.9, 'FONE-BT-TWS'],
    ['172940002', '601226', 'Garrafa Térmica Inox 1 Litro', '9002', 'Prata', '89.90', 'garrafa-inox-1l '],
    ['172940003', '601226', 'Kit 3 Cabos USB-C Turbo 1.5m', '9003', 'Padrão', '24.95', 'KIT-CABO-USBC'],
    ['172940004', '601226', 'Luminária LED Touch Recarregável', '9004', 'Branca', '49,90', 'LUMINARIA-TOUCH'],
    ['172940005', '601226', '', '9005', 'Único', 109.9, 'MOCHILA-EXEC-01'],
    ['172940006', '601226', 'Suporte Articulado Celular Mesa', '9006', 'Preto', 39.95, 'TIKTOK-SEM-BLING'],
    ['172940007', '601226', 'Linha Sem SKU Ignorada', '9007', 'Azul', 34.9, ''],
  ];

  const ws = XLSX.utils.aoa_to_sheet(aoa);
  const wb = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(wb, ws, 'Template');
  return wb;
}

export type BatchSortField = 'none' | 'sku' | 'titulo' | 'preco' | 'custo' | 'lucro' | 'margem';
export type BatchSortDirection = 'asc' | 'desc';

export function compareAuditedBatchItems(
  a: AuditedBatchItem,
  b: AuditedBatchItem,
  field: Exclude<BatchSortField, 'none'>,
  direction: BatchSortDirection
): number {
  let diff = 0;
  if (field === 'sku') diff = a.sku.localeCompare(b.sku);
  else if (field === 'titulo') diff = a.titulo.localeCompare(b.titulo);
  else if (field === 'preco') diff = a.precoFinalVenda - b.precoFinalVenda;
  else if (field === 'custo') diff = a.precoCusto - b.precoCusto;
  else if (field === 'lucro') diff = a.lucroBruto - b.lucroBruto;
  else if (field === 'margem') diff = a.margemRealPercent - b.margemRealPercent;
  return direction === 'asc' ? diff : -diff;
}

export function computeSortedBatchIds(
  items: AuditedBatchItem[],
  field: BatchSortField,
  direction: BatchSortDirection
): string[] | null {
  if (field === 'none') return null;
  return [...items]
    .sort((a, b) => compareAuditedBatchItems(a, b, field, direction))
    .map((it) => it.id);
}

export function applyFrozenBatchOrder(
  items: AuditedBatchItem[],
  orderedIds: string[] | null
): AuditedBatchItem[] {
  if (!orderedIds || orderedIds.length === 0) return items;
  const rankMap = new Map<string, number>();
  orderedIds.forEach((id, index) => rankMap.set(id, index));
  return [...items].sort((a, b) => {
    const rankA = rankMap.get(a.id) ?? Number.MAX_SAFE_INTEGER;
    const rankB = rankMap.get(b.id) ?? Number.MAX_SAFE_INTEGER;
    return rankA - rankB;
  });
}

export function isBatchSortPendingUpdate(
  displayedItems: AuditedBatchItem[],
  field: BatchSortField,
  direction: BatchSortDirection
): boolean {
  if (field === 'none' || displayedItems.length < 2) return false;
  for (let i = 0; i < displayedItems.length - 1; i++) {
    if (compareAuditedBatchItems(displayedItems[i], displayedItems[i + 1], field, direction) > 0) {
      return true;
    }
  }
  return false;
}

