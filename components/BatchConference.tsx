import React, { useState, useMemo, useRef, useEffect } from 'react';
import * as XLSX from 'xlsx';
import jsPDF from 'jspdf';
import autoTable from 'jspdf-autotable';
import { AppSettings } from '../types';
import { copyTextToClipboard, formatCurrency, normalizeSearchText } from '../lib/calculator';
import {
  AuditedBatchItem,
  AuditBatchParams,
  BatchChannel,
  BatchSortDirection,
  BatchSortField,
  BlingProductRecord,
  MLListingType,
  MercadoLivreSheetRow,
  ShopeeCommonRow,
  TikTokShopSheetRow,
  applyFrozenBatchOrder,
  auditMergedItem,
  computeSortedBatchIds,
  generateBlingSampleWorkbook,
  generateMLSampleWorkbook,
  generateShopeeCommonSampleWorkbook,
  generateShopeePromoSampleWorkbook,
  generateTikTokSampleWorkbook,
  isBatchSortPendingUpdate,
  mergeMarketplaceWithBling,
  parseBlingWorkbook,
  parseBrazilianNumber,
  parseMercadoLivreSheetWorkbook,
  parseShopeeCommonWorkbook,
  parseShopeePromoWorkbook,
  parseStrictPriceValue,
  parseTikTokShopWorkbook,
} from '../lib/mergeMarketplaceData';
import {
  AlertCircle,
  AlertTriangle,
  ArrowDown,
  ArrowUp,
  ArrowUpDown,
  Check,
  CheckCircle2,
  ChevronDown,
  Copy,
  Download,
  FileSpreadsheet,
  FileText,
  FileUp,
  PackageCheck,
  PackageX,
  RotateCcw,
  Search,
  Sliders,
  Tag,
  Trash2,
  X,
} from 'lucide-react';

interface BatchConferenceProps {
  settings: AppSettings;
  onTikTokAffiliateChange?: (value: number) => void;
}

type AuditFilter =
  | 'all'
  | 'sem_custo'
  | 'promocao'
  | 'prejuizo'
  | 'alerta'
  | 'saudavel';

export default function BatchConference({
  settings,
  onTikTokAffiliateChange,
}: BatchConferenceProps) {
  // Canal selecionado
  const [selectedChannel, setSelectedChannel] = useState<BatchChannel>('shopee');

  // Dados brutos carregados por planilha (mantidos independentes para re-cruzamento automático)
  const [blingData, setBlingData] = useState<{
    fileName: string;
    map: Map<string, BlingProductRecord>;
    totalRows: number;
  } | null>(null);

  const [shopeeCommonData, setShopeeCommonData] = useState<{
    fileName: string;
    rows: ShopeeCommonRow[];
  } | null>(null);

  const [shopeePromoData, setShopeePromoData] = useState<{
    fileName: string;
    promoMap: Map<string, number>;
    totalRows: number;
  } | null>(null);

  const [mlSheetData, setMlSheetData] = useState<{
    fileName: string;
    rows: MercadoLivreSheetRow[];
  } | null>(null);

  const [tiktokSheetData, setTiktokSheetData] = useState<{
    fileName: string;
    rows: TikTokShopSheetRow[];
  } | null>(null);

  // Ajustes manuais pontuais de custo por linha (chave = skuNormalizado ou item.id)
  const [manualCostOverrides, setManualCostOverrides] = useState<Record<string, number>>({});
  const [costBuffers, setCostBuffers] = useState<Record<string, string>>({});

  // Simulação inline de Preço Final por linha (chave = item.id)
  const [simulatedPriceOverrides, setSimulatedPriceOverrides] = useState<Record<string, number>>({});
  const [priceBuffers, setPriceBuffers] = useState<Record<string, string>>({});

  // Parâmetros de cálculo editáveis (sincronizados com as configurações globais)
  const [taxPercent, setTaxPercent] = useState<number>(settings.simplesNacional);
  const [targetMarginPercent, setTargetMarginPercent] = useState<number>(
    settings.shopee.contributionMargin
  );
  const [mlListingType, setMlListingType] = useState<MLListingType>('classico');
  const [shopeeInCampaign, setShopeeInCampaign] = useState<boolean>(settings.shopee.inCampaign);
  const [tiktokAffiliateCommission, setTiktokAffiliateCommission] = useState<number>(
    settings.tiktok.affiliateCommission || 0
  );
  const [taxInput, setTaxInput] = useState<string>(() =>
    String(settings.simplesNacional).replace('.', ',')
  );
  const [marginInput, setMarginInput] = useState<string>(() =>
    String(settings.shopee.contributionMargin).replace('.', ',')
  );
  const [affiliateInput, setAffiliateInput] = useState<string>(() =>
    String(settings.tiktok.affiliateCommission || 0).replace('.', ',')
  );

  useEffect(() => {
    setTaxPercent(settings.simplesNacional);
    setTaxInput(String(settings.simplesNacional).replace('.', ','));
  }, [settings.simplesNacional]);

  useEffect(() => {
    setShopeeInCampaign(settings.shopee.inCampaign);
  }, [settings.shopee.inCampaign]);

  useEffect(() => {
    const val = settings.tiktok.affiliateCommission || 0;
    setTiktokAffiliateCommission(val);
    setAffiliateInput(String(val).replace('.', ','));
  }, [settings.tiktok.affiliateCommission]);

  useEffect(() => {
    const nextMargin =
      selectedChannel === 'shopee'
        ? settings.shopee.contributionMargin
        : selectedChannel === 'tiktok'
        ? settings.tiktok.contributionMargin
        : settings.mercadoLivre.contributionMargin;
    setTargetMarginPercent(nextMargin);
    setMarginInput(String(nextMargin).replace('.', ','));
  }, [
    selectedChannel,
    settings.shopee.contributionMargin,
    settings.tiktok.contributionMargin,
    settings.mercadoLivre.contributionMargin,
  ]);

  // Filtros, ordenação e paginação
  const [auditFilter, setAuditFilter] = useState<AuditFilter>('all');
  const [onlyInStock, setOnlyInStock] = useState<boolean>(false);
  const [onlySimulated, setOnlySimulated] = useState<boolean>(false);
  const [searchTerm, setSearchTerm] = useState<string>('');
  const [sortConfig, setSortConfig] = useState<{
    field: BatchSortField;
    direction: BatchSortDirection;
    trigger: number;
  }>({ field: 'none', direction: 'asc', trigger: 0 });
  const [orderedIds, setOrderedIds] = useState<string[] | null>(null);
  const [expandedRows, setExpandedRows] = useState<Record<string, boolean>>({});
  const [currentPage, setCurrentPage] = useState<number>(1);
  const [pageSize, setPageSize] = useState<number>(25);

  // Feedback
  const [errorMsg, setErrorMsg] = useState<string>('');
  const [successMsg, setSuccessMsg] = useState<string>('');
  const [copiedKey, setCopiedKey] = useState<string | null>(null);

  // Refs de arquivos
  const blingInputRef = useRef<HTMLInputElement>(null);
  const shopeeCommonInputRef = useRef<HTMLInputElement>(null);
  const shopeePromoInputRef = useRef<HTMLInputElement>(null);
  const mlInputRef = useRef<HTMLInputElement>(null);
  const tiktokInputRef = useRef<HTMLInputElement>(null);
  const skipBlurCommitRef = useRef<Record<string, boolean>>({});
  const copyTimerRef = useRef<number | null>(null);

  useEffect(() => {
    return () => {
      if (copyTimerRef.current !== null) {
        window.clearTimeout(copyTimerRef.current);
      }
    };
  }, []);

  const handleCopyField = async (key: string, text: string) => {
    const ok = await copyTextToClipboard(text);
    if (!ok) return;
    setCopiedKey(key);
    if (copyTimerRef.current !== null) {
      window.clearTimeout(copyTimerRef.current);
    }
    copyTimerRef.current = window.setTimeout(() => {
      setCopiedKey((prev) => (prev === key ? null : prev));
    }, 1500);
  };

  const showFeedbackSuccess = (msg: string) => {
    setErrorMsg('');
    setSuccessMsg(msg);
    setTimeout(() => setSuccessMsg(''), 5000);
  };

  const showFeedbackError = (msg: string) => {
    setSuccessMsg('');
    setErrorMsg(msg);
  };

  const readWorkbookFile = (file: File, onLoaded: (wb: XLSX.WorkBook) => void) => {
    const reader = new FileReader();
    reader.onload = (event) => {
      try {
        const buffer = event.target?.result as ArrayBuffer;
        const lowerName = file.name.toLowerCase();

        if (lowerName.endsWith('.csv') || lowerName.endsWith('.txt')) {
          const bytes = new Uint8Array(buffer);
          let text = '';
          try {
            text = new TextDecoder('utf-8', { fatal: true }).decode(bytes);
          } catch {
            text = new TextDecoder('windows-1252').decode(bytes);
          }
          text = text.replace(/^\uFEFF/, '');

          // Detecta delimitador comum em CSVs brasileiros (';' ou '\t' ou ',')
          const sampleLine =
            text
              .split(/\r?\n/)
              .find((l) => l.trim().length > 0) || '';
          const semicolonCount = (sampleLine.match(/;/g) || []).length;
          const commaCount = (sampleLine.match(/,/g) || []).length;
          const tabCount = (sampleLine.match(/\t/g) || []).length;

          const fsOption =
            tabCount > semicolonCount && tabCount > commaCount
              ? '\t'
              : semicolonCount > commaCount
              ? ';'
              : undefined;

          const workbook = XLSX.read(text, {
            type: 'string',
            ...(fsOption ? { FS: fsOption } : {}),
          });
          onLoaded(workbook);
          return;
        }

        const workbook = XLSX.read(new Uint8Array(buffer), { type: 'array' });
        onLoaded(workbook);
      } catch (err) {
        console.error('Erro ao ler planilha:', err);
        showFeedbackError(
          `Não foi possível ler o arquivo "${file.name}". Verifique se é um .xlsx, .xls ou .csv válido.`
        );
      }
    };
    reader.onerror = () => {
      showFeedbackError(`Falha ao abrir o arquivo "${file.name}".`);
    };
    reader.readAsArrayBuffer(file);
  };

  // Upload 1: Planilha Base Bling
  const handleBlingUpload = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    readWorkbookFile(file, (wb) => {
      const { blingMap, totalRows, errors } = parseBlingWorkbook(wb);
      if (totalRows === 0) {
        showFeedbackError(errors.join(' '));
      } else {
        setBlingData({ fileName: file.name, map: blingMap, totalRows });
        setCurrentPage(1);
        showFeedbackSuccess(
          `Base Bling "${file.name}" carregada com ${totalRows} SKUs (custo, estoque e peso bruto).`
        );
      }
      if (blingInputRef.current) blingInputRef.current.value = '';
    });
  };

  const clearChannelPriceSimulations = (channel: BatchChannel) => {
    const prefix = `${channel === 'mercadolivre' ? 'ml' : channel}-`;
    setSimulatedPriceOverrides((prev) => {
      const next: Record<string, number> = {};
      for (const [k, v] of Object.entries(prev)) {
        if (!k.startsWith(prefix)) next[k] = v;
      }
      return next;
    });
    setPriceBuffers((prev) => {
      const next: Record<string, string> = {};
      for (const [k, v] of Object.entries(prev)) {
        if (!k.startsWith(prefix)) next[k] = v;
      }
      return next;
    });
  };

  // Upload 2A: Preço Comum Shopee
  const handleShopeeCommonUpload = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    readWorkbookFile(file, (wb) => {
      const { rows, errors } = parseShopeeCommonWorkbook(wb);
      if (rows.length === 0) {
        showFeedbackError(errors.join(' '));
      } else {
        setShopeeCommonData({ fileName: file.name, rows });
        clearChannelPriceSimulations('shopee');
        setCurrentPage(1);
        showFeedbackSuccess(
          `Planilha de Preço Comum Shopee "${file.name}" carregada (${rows.length} anúncios).`
        );
      }
      if (shopeeCommonInputRef.current) shopeeCommonInputRef.current.value = '';
    });
  };

  // Upload 2B: Promoção Shopee (Opcional)
  const handleShopeePromoUpload = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    readWorkbookFile(file, (wb) => {
      const { result, errors } = parseShopeePromoWorkbook(wb);
      if (result.totalRows === 0) {
        showFeedbackError(errors.join(' '));
      } else {
        setShopeePromoData({
          fileName: file.name,
          promoMap: result.promoMap,
          totalRows: result.totalRows,
        });
        clearChannelPriceSimulations('shopee');
        setCurrentPage(1);
        showFeedbackSuccess(
          `Promoção Shopee "${file.name}" aplicada (${result.promoMap.size} SKUs com preço promocional).`
        );
      }
      if (shopeePromoInputRef.current) shopeePromoInputRef.current.value = '';
    });
  };

  // Upload 3: Planilha Única Mercado Livre
  const handleMLUpload = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    readWorkbookFile(file, (wb) => {
      const { rows, errors } = parseMercadoLivreSheetWorkbook(wb);
      if (rows.length === 0) {
        showFeedbackError(errors.join(' '));
      } else {
        setMlSheetData({ fileName: file.name, rows });
        clearChannelPriceSimulations('mercadolivre');
        setCurrentPage(1);
        showFeedbackSuccess(
          `Planilha Mercado Livre "${file.name}" carregada (${rows.length} anúncios).`
        );
      }
      if (mlInputRef.current) mlInputRef.current.value = '';
    });
  };

  // Upload 4: Arquivo Bruto TikTok Shop
  const handleTikTokUpload = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    readWorkbookFile(file, (wb) => {
      const { rows, errors } = parseTikTokShopWorkbook(wb);
      if (rows.length === 0) {
        showFeedbackError(errors.join(' '));
      } else {
        setTiktokSheetData({ fileName: file.name, rows });
        clearChannelPriceSimulations('tiktok');
        setCurrentPage(1);
        showFeedbackSuccess(
          `Planilha TikTok Shop "${file.name}" carregada (${rows.length} anúncios válidos).`
        );
      }
      if (tiktokInputRef.current) tiktokInputRef.current.value = '';
    });
  };

  // Carregar exemplo completo de acordo com o canal selecionado
  const handleLoadSample = () => {
    const blingWb = generateBlingSampleWorkbook();
    const { blingMap, totalRows } = parseBlingWorkbook(blingWb);
    setBlingData({ fileName: 'Exemplo_Base_Bling.xlsx', map: blingMap, totalRows });

    if (selectedChannel === 'shopee') {
      const commonWb = generateShopeeCommonSampleWorkbook();
      const promoWb = generateShopeePromoSampleWorkbook();
      const { rows } = parseShopeeCommonWorkbook(commonWb);
      const { result } = parseShopeePromoWorkbook(promoWb);
      setShopeeCommonData({ fileName: 'Exemplo_Shopee_Preco_Comum.xlsx', rows });
      setShopeePromoData({
        fileName: 'Exemplo_Shopee_Promocao.xlsx',
        promoMap: result.promoMap,
        totalRows: result.totalRows,
      });
      showFeedbackSuccess(
        'Exemplo Shopee + Bling carregado: 5 anúncios (2 em promoção e 1 alerta SEM_CUSTO_BLING).'
      );
    } else if (selectedChannel === 'tiktok') {
      const tiktokWb = generateTikTokSampleWorkbook();
      const { rows } = parseTikTokShopWorkbook(tiktokWb);
      setTiktokSheetData({ fileName: 'Exemplo_TikTok_Shop_Bruto.xlsx', rows });
      showFeedbackSuccess(
        'Exemplo TikTok Shop + Bling carregado: 6 anúncios válidos (linhas de instrução ignoradas e 1 alerta SEM_CUSTO_BLING).'
      );
    } else {
      const mlWb = generateMLSampleWorkbook();
      const { rows } = parseMercadoLivreSheetWorkbook(mlWb);
      setMlSheetData({ fileName: 'Exemplo_Mercado_Livre.xlsx', rows });
      showFeedbackSuccess(
        'Exemplo Mercado Livre + Bling carregado: aba "Anúncios" a partir da linha 7 (promoção, atacado, peso volumétrico e tarifa de venda).'
      );
    }
    setManualCostOverrides({});
    setCostBuffers({});
    clearChannelPriceSimulations(selectedChannel);
    setAuditFilter('all');
    setOnlyInStock(false);
    setOnlySimulated(false);
    setCurrentPage(1);
  };

  const fallbackWeightKg =
    settings.mercadoLivre.productWeight >= 0.001 ? settings.mercadoLivre.productWeight : 0.5;

  // Motor de Merge (Bling + Canal)
  const { mergedItems, mergeSummary } = useMemo(() => {
    const res = mergeMarketplaceWithBling({
      channel: selectedChannel,
      blingMap: blingData?.map ?? null,
      shopeeCommonRows: shopeeCommonData?.rows ?? [],
      shopeePromoMap: shopeePromoData?.promoMap ?? null,
      mlRows: mlSheetData?.rows ?? [],
      tiktokRows: tiktokSheetData?.rows ?? [],
      fallbackWeightKg,
    });
    return { mergedItems: res.items, mergeSummary: res.summary };
  }, [
    selectedChannel,
    blingData,
    shopeeCommonData,
    shopeePromoData,
    mlSheetData,
    tiktokSheetData,
    fallbackWeightKg,
  ]);

  const auditParams: AuditBatchParams = useMemo(
    () => ({
      taxPercent,
      targetMarginPercent,
      mlListingType,
      mlClassicCommission: settings.mercadoLivre.classicCommission,
      mlPremiumCommission: settings.mercadoLivre.premiumCommission,
      fallbackWeightKg,
      shopeeInCampaign,
      tiktokAffiliateCommission,
    }),
    [
      taxPercent,
      targetMarginPercent,
      mlListingType,
      settings.mercadoLivre.classicCommission,
      settings.mercadoLivre.premiumCommission,
      fallbackWeightKg,
      shopeeInCampaign,
      tiktokAffiliateCommission,
    ]
  );

  // Conecta os itens cruzados ao motor de cálculo oficial do Precifica Fácil
  const auditedItems: AuditedBatchItem[] = useMemo(() => {
    return mergedItems.map((item) => {
      const overrideKey = item.skuNormalizado || item.id;
      const customCost = manualCostOverrides[overrideKey];
      const originalPrice = item.precoOriginalImportado ?? item.precoFinalVenda;
      const simulatedPrice = simulatedPriceOverrides[item.id];
      const isSimulated =
        simulatedPrice !== undefined &&
        simulatedPrice > 0 &&
        Math.abs(simulatedPrice - originalPrice) >= 0.005;

      const itemWithOverrides = {
        ...item,
        ...(customCost !== undefined ? { precoCusto: customCost } : {}),
        precoOriginalImportado: originalPrice,
        precoSimulado: isSimulated,
        ...(isSimulated ? { precoFinalVenda: simulatedPrice } : {}),
      };
      return auditMergedItem(itemWithOverrides, settings, auditParams);
    });
  }, [mergedItems, manualCostOverrides, simulatedPriceOverrides, settings, auditParams]);

  const auditedItemsRef = useRef<AuditedBatchItem[]>(auditedItems);
  auditedItemsRef.current = auditedItems;

  // Atualiza o snapshot de ordenação apenas quando novos dados/planilhas são carregados,
  // ao trocar de canal, ou quando o usuário clica no cabeçalho / botão Reordenar.
  useEffect(() => {
    setOrderedIds(
      computeSortedBatchIds(auditedItemsRef.current, sortConfig.field, sortConfig.direction)
    );
  }, [mergedItems, sortConfig]);

  // KPIs de auditoria (considera filtro de estoque quando ativo)
  const kpiStats = useMemo(() => {
    const emEstoque = auditedItems.filter((i) => i.estoqueFisico > 0).length;
    const totalSimulados = auditedItems.filter((i) => i.precoSimulado).length;
    const scoped = onlyInStock
      ? auditedItems.filter((i) => i.estoqueFisico > 0)
      : auditedItems;
    const total = scoped.length;
    const emPromocao = scoped.filter((i) => i.emPromocao || i.emAtacado).length;
    const semCustoBling = scoped.filter((i) => i.statusCruzamento === 'SEM_CUSTO_BLING').length;
    const prejuizo = scoped.filter((i) => i.statusMargem === 'prejuizo').length;
    const alerta = scoped.filter((i) => i.statusMargem === 'alerta').length;
    const saudavel = scoped.filter((i) => i.statusMargem === 'saudavel').length;
    const margemMedia =
      total > 0 ? scoped.reduce((acc, it) => acc + it.margemRealPercent, 0) / total : 0;

    return {
      total,
      emEstoque,
      totalSimulados,
      emPromocao,
      semCustoBling,
      prejuizo,
      alerta,
      saudavel,
      margemMedia,
    };
  }, [auditedItems, onlyInStock]);

  useEffect(() => {
    if (onlySimulated && kpiStats.totalSimulados === 0) {
      setOnlySimulated(false);
    }
  }, [onlySimulated, kpiStats.totalSimulados]);

  // Filtragem e aplicação da ordenação congelada (não reordena sozinho ao editar preço/custo)
  const filteredAndSortedItems = useMemo(() => {
    let list = [...auditedItems];

    if (onlyInStock) {
      list = list.filter((i) => i.estoqueFisico > 0);
    }

    if (onlySimulated) {
      list = list.filter((i) => i.precoSimulado);
    }

    if (auditFilter === 'sem_custo') {
      list = list.filter((i) => i.statusCruzamento === 'SEM_CUSTO_BLING');
    } else if (auditFilter === 'promocao') {
      list = list.filter((i) => i.emPromocao || i.emAtacado);
    } else if (auditFilter === 'prejuizo') {
      list = list.filter((i) => i.statusMargem === 'prejuizo');
    } else if (auditFilter === 'alerta') {
      list = list.filter((i) => i.statusMargem === 'alerta');
    } else if (auditFilter === 'saudavel') {
      list = list.filter((i) => i.statusMargem === 'saudavel');
    }

    if (searchTerm.trim()) {
      const q = normalizeSearchText(searchTerm);
      list = list.filter(
        (i) =>
          normalizeSearchText(i.sku).includes(q) ||
          normalizeSearchText(i.titulo).includes(q)
      );
    }

    return sortConfig.field !== 'none' ? applyFrozenBatchOrder(list, orderedIds) : list;
  }, [
    auditedItems,
    onlyInStock,
    onlySimulated,
    auditFilter,
    searchTerm,
    sortConfig.field,
    orderedIds,
  ]);

  const isOrderPendingUpdate = useMemo(
    () =>
      isBatchSortPendingUpdate(filteredAndSortedItems, sortConfig.field, sortConfig.direction),
    [filteredAndSortedItems, sortConfig.field, sortConfig.direction]
  );

  const totalPages = Math.max(1, Math.ceil(filteredAndSortedItems.length / pageSize));
  const paginatedItems = useMemo(() => {
    const start = (currentPage - 1) * pageSize;
    return filteredAndSortedItems.slice(start, start + pageSize);
  }, [filteredAndSortedItems, currentPage, pageSize]);

  const toggleSort = (field: Exclude<BatchSortField, 'none'>) => {
    setSortConfig((prev) => {
      if (prev.field === field) {
        if (prev.direction === 'asc') {
          return { field, direction: 'desc', trigger: prev.trigger + 1 };
        }
        return { field: 'none', direction: 'asc', trigger: prev.trigger + 1 };
      }
      return { field, direction: 'asc', trigger: prev.trigger + 1 };
    });
  };

  const handleReapplySort = () => {
    if (sortConfig.field === 'none') return;
    setSortConfig((prev) => ({ ...prev, trigger: prev.trigger + 1 }));
  };

  const renderSortIcon = (field: Exclude<BatchSortField, 'none'>) => {
    if (sortConfig.field !== field) {
      return <ArrowUpDown className="w-3 h-3 opacity-60 shrink-0" />;
    }
    const ArrowIcon = sortConfig.direction === 'asc' ? ArrowUp : ArrowDown;
    return (
      <span className="inline-flex items-center gap-1 shrink-0">
        <ArrowIcon className="w-3 h-3" />
        {isOrderPendingUpdate && (
          <span
            className="w-1.5 h-1.5 rounded-full bg-amber-500"
            title="Ordem pendente de atualização após edição — clique no cabeçalho ou em Reordenar"
          />
        )}
      </span>
    );
  };

  // Edição pontual de custo na tabela (útil para corrigir SKU SEM_CUSTO_BLING)
  const getCostInputValue = (item: AuditedBatchItem): string => {
    const key = item.skuNormalizado || item.id;
    if (costBuffers[key] !== undefined) return costBuffers[key];
    return item.precoCusto > 0 ? item.precoCusto.toFixed(2).replace('.', ',') : '';
  };

  const handleCostChange = (item: AuditedBatchItem, val: string) => {
    const key = item.skuNormalizado || item.id;
    setCostBuffers((prev) => ({ ...prev, [key]: val }));
    const parsed = Math.max(0, parseBrazilianNumber(val));
    setManualCostOverrides((prev) => ({ ...prev, [key]: parsed }));
  };

  // Simulação pontual de Preço Final na tabela (confirma com Enter ou onBlur)
  const getPriceInputValue = (item: AuditedBatchItem): string => {
    if (priceBuffers[item.id] !== undefined) return priceBuffers[item.id];
    return item.precoFinalVenda > 0 ? item.precoFinalVenda.toFixed(2).replace('.', ',') : '';
  };

  const handlePriceInputChange = (item: AuditedBatchItem, val: string) => {
    setPriceBuffers((prev) => ({ ...prev, [item.id]: val }));
  };

  const clearPriceBuffer = (itemId: string) => {
    setPriceBuffers((prev) => {
      if (prev[itemId] === undefined) return prev;
      const next = { ...prev };
      delete next[itemId];
      return next;
    });
  };

  const commitSimulatedPrice = (item: AuditedBatchItem, rawValue?: string) => {
    const raw = rawValue !== undefined ? rawValue : priceBuffers[item.id];
    if (raw === undefined) return;

    const trimmed = raw.trim();
    const originalPrice = item.precoOriginalImportado ?? item.precoFinalVenda;
    clearPriceBuffer(item.id);

    if (!trimmed) {
      return;
    }

    const parsedStrict = parseStrictPriceValue(trimmed);
    const parsed = parsedStrict !== null ? parsedStrict : parseBrazilianNumber(trimmed);
    if (!Number.isFinite(parsed) || parsed <= 0) {
      return;
    }

    const rounded = Math.round(parsed * 100) / 100;
    if (Math.abs(rounded - originalPrice) < 0.005) {
      setSimulatedPriceOverrides((prev) => {
        if (prev[item.id] === undefined) return prev;
        const next = { ...prev };
        delete next[item.id];
        return next;
      });
    } else {
      setSimulatedPriceOverrides((prev) => ({ ...prev, [item.id]: rounded }));
    }
  };

  const handleRestoreSimulatedPrice = (item: AuditedBatchItem) => {
    clearPriceBuffer(item.id);
    setSimulatedPriceOverrides((prev) => {
      if (prev[item.id] === undefined) return prev;
      const next = { ...prev };
      delete next[item.id];
      return next;
    });
  };

  const handleRestoreAllSimulatedPrices = () => {
    clearChannelPriceSimulations(selectedChannel);
    setOnlySimulated(false);
    setCurrentPage(1);
  };

  const getChannelDisplayLabel = (channel: BatchChannel): string => {
    if (channel === 'shopee') return 'Shopee';
    if (channel === 'tiktok') return 'TikTok Shop';
    return 'Mercado Livre';
  };

  const getChannelFileSlug = (channel: BatchChannel): string => {
    if (channel === 'shopee') return 'Shopee';
    if (channel === 'tiktok') return 'TikTok_Shop';
    return 'Mercado_Livre';
  };

  // Exportações (XLSX, CSV e PDF)
  const handleExportExcel = () => {
    if (filteredAndSortedItems.length === 0) return;
    const rows = filteredAndSortedItems.map((it) => ({
      SKU: it.sku,
      'Produto / Anúncio': it.titulo,
      Canal: getChannelDisplayLabel(it.channel),
      'Tipo de Anúncio':
        it.channel === 'mercadolivre'
          ? it.tipoAnuncioAplicado === 'premium'
            ? 'Premium'
            : 'Clássico'
          : '-',
      'Status Cruzamento': it.statusCruzamento,
      'Fonte Preço': it.precoSimulado
        ? 'Simulado'
        : it.fontePreco === 'atacado'
        ? 'Atacado'
        : it.fontePreco === 'promocao' || it.emPromocao
        ? 'Promoção'
        : 'Normal',
      'Preço Simulado': it.precoSimulado ? 'Sim' : 'Não',
      'Preço Original Importado (R$)': it.precoOriginalImportado ?? it.precoFinalVenda,
      'Em Promoção': it.emPromocao ? 'Sim' : 'Não',
      'Preço Comum (R$)': it.precoComum,
      'Preço Promoção (R$)': it.precoPromocao > 0 ? it.precoPromocao : '',
      'Menor Preço Atacado (R$)':
        it.precoAtacadoMinimo && it.precoAtacadoMinimo > 0 ? it.precoAtacadoMinimo : '',
      'Preço Final Venda (R$)': it.precoFinalVenda,
      'Custo Bling (R$)': it.precoCusto,
      'Estoque Físico': it.estoqueFisico,
      'Peso Bruto (kg)': it.pesoBruto,
      'Origem Peso Físico':
        it.pesoFisicoOrigem === 'planilha'
          ? 'Planilha ML'
          : it.pesoFisicoOrigem === 'bling'
          ? 'Bling'
          : '-',
      'Dimensões ML (A×L×P cm)':
        it.alturaCm && it.larguraCm && it.profundidadeCm
          ? `${it.alturaCm}×${it.larguraCm}×${it.profundidadeCm}`
          : '',
      'Peso Volumétrico (kg)':
        it.pesoVolumetricoKg && it.pesoVolumetricoKg > 0
          ? Number(it.pesoVolumetricoKg.toFixed(3))
          : '',
      'Peso Considerado Frete (kg)': Number(it.pesoCalculoUsado.toFixed(3)),
      'Critério Peso Frete':
        it.criterioPesoFrete === 'volumetrico'
          ? 'Volumétrico'
          : it.criterioPesoFrete === 'padrao'
          ? 'Padrão'
          : 'Físico',
      'Comissão (%)': it.comissaoPercent,
      'Comissão Base (%)': it.comissaoBasePercent ?? it.comissaoPercent,
      'Comissão Afiliado (%)': it.comissaoAfiliadoPercent ?? 0,
      'Comissão Afiliado (R$)': it.comissaoAfiliadoValor ?? 0,
      'Comissão (R$)': it.comissaoValor,
      'Taxa Fixa / Frete (R$)': it.freteTaxaValor,
      'Simples Nacional (R$)': it.impostoValor,
      'Lucro Bruto (R$)': it.lucroBruto,
      'Margem Real (%)': it.margemRealPercent,
      'Preço Sugerido Meta (R$)': it.precoSugerido,
      'Status Margem':
        it.statusMargem === 'saudavel'
          ? 'Saudável'
          : it.statusMargem === 'alerta'
          ? 'Abaixo da Meta'
          : 'Prejuízo',
    }));

    const ws = XLSX.utils.json_to_sheet(rows);
    const wb = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(wb, ws, 'Auditoria Lote');
    const channelSlug = getChannelFileSlug(selectedChannel);
    XLSX.writeFile(
      wb,
      `Auditoria_Lote_${channelSlug}_${new Date().toISOString().split('T')[0]}.xlsx`
    );
  };

  const handleExportCSV = () => {
    if (filteredAndSortedItems.length === 0) return;
    const rows = filteredAndSortedItems.map((it) => ({
      SKU: it.sku,
      Titulo: it.titulo,
      Canal: getChannelDisplayLabel(it.channel),
      Tipo_Anuncio:
        it.channel === 'mercadolivre'
          ? it.tipoAnuncioAplicado === 'premium'
            ? 'Premium'
            : 'Classico'
          : '-',
      Status_Cruzamento: it.statusCruzamento,
      Fonte_Preco: it.precoSimulado
        ? 'Simulado'
        : it.fontePreco === 'atacado'
        ? 'Atacado'
        : it.fontePreco === 'promocao' || it.emPromocao
        ? 'Promocao'
        : 'Normal',
      Preco_Simulado: it.precoSimulado ? 'Sim' : 'Nao',
      Preco_Original_Importado: it.precoOriginalImportado ?? it.precoFinalVenda,
      Em_Promocao: it.emPromocao ? 'Sim' : 'Nao',
      Preco_Comum: it.precoComum,
      Preco_Atacado_Minimo:
        it.precoAtacadoMinimo && it.precoAtacadoMinimo > 0 ? it.precoAtacadoMinimo : '',
      Preco_Final_Venda: it.precoFinalVenda,
      Custo_Bling: it.precoCusto,
      Estoque_Fisico: it.estoqueFisico,
      Peso_Bruto_kg: it.pesoBruto,
      Origem_Peso_Fisico:
        it.pesoFisicoOrigem === 'planilha'
          ? 'Planilha_ML'
          : it.pesoFisicoOrigem === 'bling'
          ? 'Bling'
          : '-',
      Dimensoes_ML_cm:
        it.alturaCm && it.larguraCm && it.profundidadeCm
          ? `${it.alturaCm}x${it.larguraCm}x${it.profundidadeCm}`
          : '',
      Peso_Volumetrico_kg:
        it.pesoVolumetricoKg && it.pesoVolumetricoKg > 0
          ? Number(it.pesoVolumetricoKg.toFixed(3))
          : '',
      Peso_Considerado_Frete_kg: Number(it.pesoCalculoUsado.toFixed(3)),
      Criterio_Peso_Frete:
        it.criterioPesoFrete === 'volumetrico'
          ? 'Volumetrico'
          : it.criterioPesoFrete === 'padrao'
          ? 'Padrao'
          : 'Fisico',
      Comissao_Total_Pct: it.comissaoPercent,
      Comissao_Base_Pct: it.comissaoBasePercent ?? it.comissaoPercent,
      Comissao_Afiliado_Pct: it.comissaoAfiliadoPercent ?? 0,
      Comissao_Afiliado_Valor: it.comissaoAfiliadoValor ?? 0,
      Comissao_Valor: it.comissaoValor,
      Frete_Taxa: it.freteTaxaValor,
      Imposto: it.impostoValor,
      Lucro_Bruto: it.lucroBruto,
      Margem_Real_Pct: it.margemRealPercent,
      Preco_Sugerido: it.precoSugerido,
      Status_Margem: it.statusMargem,
    }));
    const ws = XLSX.utils.json_to_sheet(rows);
    const csv = XLSX.utils.sheet_to_csv(ws);
    const blob = new Blob(['\uFEFF' + csv], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = `Auditoria_Lote_${getChannelFileSlug(selectedChannel)}_${
      new Date().toISOString().split('T')[0]
    }.csv`;
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
  };

  const handleExportPDF = () => {
    if (filteredAndSortedItems.length === 0) return;
    const doc = new jsPDF({ orientation: 'landscape' });
    const now = new Date();
    const channelLabel = getChannelDisplayLabel(selectedChannel);
    const simulatedInExport = filteredAndSortedItems.filter((it) => it.precoSimulado).length;

    doc.setFontSize(15);
    doc.setTextColor(15, 23, 42);
    doc.text(`Conferência em Lote (${channelLabel}) - Precifica Fácil`, 14, 18);

    doc.setFontSize(9);
    doc.setTextColor(100);
    const extraInfo = [
      selectedChannel === 'tiktok' ? `Afiliado TikTok: ${tiktokAffiliateCommission}%` : '',
      simulatedInExport > 0 ? `Preços Simulados: ${simulatedInExport}` : '',
    ]
      .filter(Boolean)
      .join(' | ');
    doc.text(
      `Gerado em ${now.toLocaleDateString('pt-BR')} às ${now.toLocaleTimeString('pt-BR', {
        hour: '2-digit',
        minute: '2-digit',
      })} | Simples: ${taxPercent}% | Margem Meta: ${targetMarginPercent}%${
        extraInfo ? ` | ${extraInfo}` : ''
      } | Itens: ${filteredAndSortedItems.length}`,
      14,
      25
    );

    const head = [
      [
        'SKU',
        'Produto',
        'Cruzamento',
        'Preço Final',
        'Origem',
        'Custo Bling',
        'Peso / Vol.',
        'Comissão',
        'Frete/Taxa',
        'Lucro',
        'Margem %',
        'Sugerido',
        'Status',
      ],
    ];
    const body = filteredAndSortedItems.map((it) => [
      it.sku,
      it.titulo.length > 26 ? `${it.titulo.slice(0, 26)}...` : it.titulo,
      it.statusCruzamento,
      it.precoSimulado
        ? `${formatCurrency(it.precoFinalVenda)} *`
        : formatCurrency(it.precoFinalVenda),
      it.precoSimulado
        ? 'Simulado'
        : it.fontePreco === 'atacado'
        ? 'Atacado'
        : it.emPromocao
        ? 'Promo'
        : 'Normal',
      formatCurrency(it.precoCusto),
      it.channel === 'mercadolivre'
        ? `${it.pesoCalculoUsado.toFixed(3)} (${
            it.criterioPesoFrete === 'volumetrico'
              ? 'Vol.'
              : it.criterioPesoFrete === 'padrao'
              ? 'Pad.'
              : 'Fís.'
          }${
            it.pesoVolumetricoKg && it.pesoVolumetricoKg > 0
              ? ` | V:${it.pesoVolumetricoKg.toFixed(3)}`
              : ''
          })`
        : `${it.pesoCalculoUsado.toFixed(3)}`,
      formatCurrency(it.comissaoValor),
      formatCurrency(it.freteTaxaValor),
      formatCurrency(it.lucroBruto),
      `${it.margemRealPercent.toFixed(1)}%`,
      formatCurrency(it.precoSugerido),
      it.statusMargem === 'saudavel'
        ? 'Saudável'
        : it.statusMargem === 'alerta'
        ? 'Alerta'
        : 'Prejuízo',
    ]);

    autoTable(doc, {
      head,
      body,
      startY: 30,
      theme: 'grid',
      styles: { fontSize: 7, cellPadding: 2 },
      headStyles: { fillColor: [15, 23, 42], textColor: [255, 255, 255] },
    });

    doc.save(
      `Auditoria_Lote_${getChannelFileSlug(selectedChannel)}_${now.toISOString().split('T')[0]}.pdf`
    );
  };

  const handleDownloadTemplates = () => {
    XLSX.writeFile(generateBlingSampleWorkbook(), 'Modelo_Base_Bling.xlsx');
    if (selectedChannel === 'shopee') {
      XLSX.writeFile(generateShopeeCommonSampleWorkbook(), 'Modelo_Shopee_Preco_Comum.xlsx');
      XLSX.writeFile(generateShopeePromoSampleWorkbook(), 'Modelo_Shopee_Promocao.xlsx');
    } else if (selectedChannel === 'tiktok') {
      XLSX.writeFile(generateTikTokSampleWorkbook(), 'Modelo_TikTok_Shop.xlsx');
    } else {
      XLSX.writeFile(generateMLSampleWorkbook(), 'Modelo_Mercado_Livre.xlsx');
    }
  };

  const handleClearChannelFiles = () => {
    if (selectedChannel === 'shopee') {
      setShopeeCommonData(null);
      setShopeePromoData(null);
    } else if (selectedChannel === 'tiktok') {
      setTiktokSheetData(null);
    } else {
      setMlSheetData(null);
    }
    setManualCostOverrides({});
    setCostBuffers({});
    clearChannelPriceSimulations(selectedChannel);
    setAuditFilter('all');
    setOnlyInStock(false);
    setOnlySimulated(false);
    setCurrentPage(1);
  };

  const isShopee = selectedChannel === 'shopee';
  const isTikTok = selectedChannel === 'tiktok';
  const isML = selectedChannel === 'mercadolivre';

  return (
    <section
      id="conferencia-em-lote"
      className="bg-white rounded-xl border border-slate-200 shadow-sm mb-8 overflow-hidden"
    >
      {/* Cabeçalho e Seletor de Canal */}
      <div className="p-6 border-b border-slate-200 flex flex-col lg:flex-row lg:items-center justify-between gap-4">
        <div>
          <h2 className="text-2xl font-bold text-slate-900 tracking-tight">
            Conferência em Lote — Auditoria de Preços e Margens
          </h2>
          <p className="text-sm text-slate-500 mt-1">
            Cruzamento automático por SKU entre a base do Bling e suas planilhas da Shopee,
            Mercado Livre ou TikTok Shop, sem PROCV manual.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2 shrink-0">
          {/* Seletor entre Shopee, Mercado Livre e TikTok Shop */}
          <div
            role="tablist"
            aria-label="Selecionar canal para conferência em lote"
            className="inline-flex items-center p-1 bg-slate-100 rounded-lg border border-slate-200"
          >
            <button
              type="button"
              role="tab"
              aria-selected={isShopee}
              onClick={() => {
                setSelectedChannel('shopee');
                setAuditFilter('all');
                setOnlySimulated(false);
                setCurrentPage(1);
              }}
              className={`inline-flex items-center gap-2 px-3.5 py-2 rounded-md text-xs font-semibold transition-colors whitespace-nowrap shrink-0 ${
                isShopee
                  ? 'bg-white text-slate-900 shadow-sm'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              <span className="w-2.5 h-2.5 rounded-full bg-[#EE4D2D] shrink-0" />
              <span>Shopee</span>
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={isML}
              onClick={() => {
                setSelectedChannel('mercadolivre');
                setAuditFilter('all');
                setOnlySimulated(false);
                setCurrentPage(1);
              }}
              className={`inline-flex items-center gap-2 px-3.5 py-2 rounded-md text-xs font-semibold transition-colors whitespace-nowrap shrink-0 ${
                isML
                  ? 'bg-white text-slate-900 shadow-sm'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              <span className="w-2.5 h-2.5 rounded-full bg-yellow-400 ring-1 ring-yellow-500/40 shrink-0" />
              <span>Mercado Livre</span>
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={isTikTok}
              onClick={() => {
                setSelectedChannel('tiktok');
                setAuditFilter('all');
                setOnlySimulated(false);
                setCurrentPage(1);
              }}
              className={`inline-flex items-center gap-2 px-3.5 py-2 rounded-md text-xs font-semibold transition-colors whitespace-nowrap shrink-0 ${
                isTikTok
                  ? 'bg-[#010101] text-white border border-[#FE2C55] shadow-sm'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              <span className="w-2.5 h-2.5 rounded-full bg-[#010101] ring-1 ring-[#FE2C55] shrink-0" />
              <span>TikTok Shop</span>
            </button>
          </div>

          <button
            type="button"
            onClick={handleDownloadTemplates}
            className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-semibold text-slate-700 bg-white border border-slate-200 rounded-lg hover:bg-slate-50 transition-colors whitespace-nowrap shrink-0"
            title="Baixar planilhas modelo com as colunas exatas"
          >
            <Download className="w-3.5 h-3.5 text-slate-500" />
            <span>Modelos (.xlsx)</span>
          </button>

          <button
            type="button"
            onClick={handleLoadSample}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold text-white bg-blue-600 hover:bg-blue-700 rounded-lg transition-colors whitespace-nowrap shrink-0"
          >
            <FileSpreadsheet className="w-3.5 h-3.5" />
            <span>Carregar Exemplo</span>
          </button>
        </div>
      </div>

      {/* Área de Upload Multi-Planilhas + Parâmetros do Motor */}
      <div className="p-6 space-y-6 bg-slate-50/50 border-b border-slate-200">
        <div
          className={`grid grid-cols-1 gap-4 ${
            isShopee ? 'lg:grid-cols-3' : 'lg:grid-cols-2'
          }`}
        >
          {/* 1. Base Bling (Sempre visível) */}
          <div className="bg-white rounded-xl border border-slate-200 p-4 flex flex-col justify-between gap-3">
            <div>
              <div className="flex items-center justify-between gap-2">
                <span className="text-xs font-bold uppercase tracking-wider text-slate-800">
                  1. Base Bling (Obrigatória)
                </span>
                {blingData ? (
                  <span className="text-xs font-semibold text-emerald-700 tabular-nums">
                    {blingData.totalRows} SKUs
                  </span>
                ) : (
                  <span className="text-xs text-slate-400">Aguardando arquivo</span>
                )}
              </div>
              <p className="text-xs text-slate-500 mt-1">
                Colunas: <strong>Código (SKU)</strong>, Descrição, Preço de custo, Estoque físico e{' '}
                <strong>Peso bruto</strong> (kg).
              </p>
            </div>

            <div className="flex items-center gap-2 pt-1">
              <input
                ref={blingInputRef}
                type="file"
                accept=".xlsx,.xls,.csv"
                onChange={handleBlingUpload}
                className="hidden"
              />
              <button
                type="button"
                onClick={() => blingInputRef.current?.click()}
                className={`flex-1 h-10 inline-flex items-center justify-center gap-2 px-3 rounded-lg text-xs font-semibold border transition-colors whitespace-nowrap ${
                  blingData
                    ? 'bg-emerald-50 text-emerald-800 border-emerald-200 hover:bg-emerald-100'
                    : 'bg-slate-900 text-white border-slate-900 hover:bg-slate-800'
                }`}
              >
                <FileUp className="w-4 h-4 shrink-0" />
                <span className="truncate">
                  {blingData ? blingData.fileName : 'Enviar Planilha Bling'}
                </span>
              </button>
              {blingData && (
                <button
                  type="button"
                  onClick={() => setBlingData(null)}
                  aria-label="Remover planilha do Bling"
                  className="h-10 w-10 inline-flex items-center justify-center rounded-lg border border-slate-200 text-slate-500 hover:text-red-600 hover:bg-red-50 transition-colors shrink-0"
                >
                  <X className="w-4 h-4" />
                </button>
              )}
            </div>
          </div>

          {/* 2. Uploads específicos do canal selecionado */}
          {isShopee ? (
            <>
              {/* Shopee Preço Comum */}
              <div className="bg-white rounded-xl border border-slate-200 p-4 flex flex-col justify-between gap-3">
                <div>
                  <div className="flex items-center justify-between gap-2">
                    <div className="flex items-center gap-1.5">
                      <span className="w-2 h-2 rounded-full bg-[#EE4D2D] shrink-0" />
                      <span className="text-xs font-bold uppercase tracking-wider text-slate-800">
                        2. Preço Comum Shopee
                      </span>
                    </div>
                    {shopeeCommonData ? (
                      <span className="text-xs font-semibold text-emerald-700 tabular-nums">
                        {shopeeCommonData.rows.length} itens
                      </span>
                    ) : (
                      <span className="text-xs text-slate-400">Obrigatória</span>
                    )}
                  </div>
                  <p className="text-xs text-slate-500 mt-1">
                    Aceita exportação bruta da Shopee (cabeçalho linha 3): <strong>SKU de referência</strong>{' '}
                    (Col. E) e <strong>Preço</strong> (Col. G).
                  </p>
                </div>

                <div className="flex items-center gap-2 pt-1">
                  <input
                    ref={shopeeCommonInputRef}
                    type="file"
                    accept=".xlsx,.xls,.csv"
                    onChange={handleShopeeCommonUpload}
                    className="hidden"
                  />
                  <button
                    type="button"
                    onClick={() => shopeeCommonInputRef.current?.click()}
                    className={`flex-1 h-10 inline-flex items-center justify-center gap-2 px-3 rounded-lg text-xs font-semibold border transition-colors whitespace-nowrap ${
                      shopeeCommonData
                        ? 'bg-emerald-50 text-emerald-800 border-emerald-200 hover:bg-emerald-100'
                        : 'bg-[#EE4D2D] text-white border-[#EE4D2D] hover:bg-[#d64123]'
                    }`}
                  >
                    <FileUp className="w-4 h-4 shrink-0" />
                    <span className="truncate">
                      {shopeeCommonData ? shopeeCommonData.fileName : 'Enviar Preço Comum'}
                    </span>
                  </button>
                  {shopeeCommonData && (
                    <button
                      type="button"
                      onClick={() => setShopeeCommonData(null)}
                      aria-label="Remover planilha de Preço Comum Shopee"
                      className="h-10 w-10 inline-flex items-center justify-center rounded-lg border border-slate-200 text-slate-500 hover:text-red-600 hover:bg-red-50 transition-colors shrink-0"
                    >
                      <X className="w-4 h-4" />
                    </button>
                  )}
                </div>
              </div>

              {/* Shopee Promoção (Opcional) */}
              <div className="bg-white rounded-xl border border-slate-200 p-4 flex flex-col justify-between gap-3">
                <div>
                  <div className="flex items-center justify-between gap-2">
                    <div className="flex items-center gap-1.5">
                      <span className="w-2 h-2 rounded-full bg-[#EE4D2D] shrink-0" />
                      <span className="text-xs font-bold uppercase tracking-wider text-slate-800">
                        3. Promoção Shopee (Opcional)
                      </span>
                    </div>
                    {shopeePromoData ? (
                      <span className="text-xs font-semibold text-blue-700 tabular-nums">
                        {shopeePromoData.promoMap.size} em promo
                      </span>
                    ) : (
                      <span className="text-xs text-slate-400">Opcional</span>
                    )}
                  </div>
                  <p className="text-xs text-slate-500 mt-1">
                    Aceita exportação bruta (linha 1): <strong>Parent SKU</strong> (Col. C, fallback
                    Ref. SKU) e <strong>Preço de desconto</strong> (Col. H).
                  </p>
                </div>

                <div className="flex items-center gap-2 pt-1">
                  <input
                    ref={shopeePromoInputRef}
                    type="file"
                    accept=".xlsx,.xls,.csv"
                    onChange={handleShopeePromoUpload}
                    className="hidden"
                  />
                  <button
                    type="button"
                    onClick={() => shopeePromoInputRef.current?.click()}
                    className={`flex-1 h-10 inline-flex items-center justify-center gap-2 px-3 rounded-lg text-xs font-semibold border transition-colors whitespace-nowrap ${
                      shopeePromoData
                        ? 'bg-blue-50 text-blue-800 border-blue-200 hover:bg-blue-100'
                        : 'bg-white text-slate-700 border-slate-300 hover:bg-slate-50'
                    }`}
                  >
                    <Tag className="w-4 h-4 shrink-0" />
                    <span className="truncate">
                      {shopeePromoData ? shopeePromoData.fileName : 'Enviar Promoção Shopee'}
                    </span>
                  </button>
                  {shopeePromoData && (
                    <button
                      type="button"
                      onClick={() => setShopeePromoData(null)}
                      aria-label="Remover planilha de Promoção Shopee"
                      className="h-10 w-10 inline-flex items-center justify-center rounded-lg border border-slate-200 text-slate-500 hover:text-red-600 hover:bg-red-50 transition-colors shrink-0"
                    >
                      <X className="w-4 h-4" />
                    </button>
                  )}
                </div>
              </div>
            </>
          ) : isTikTok ? (
            /* TikTok Shop Arquivo Bruto */
            <div className="bg-white rounded-xl border border-slate-200 p-4 flex flex-col justify-between gap-3">
              <div>
                <div className="flex items-center justify-between gap-2">
                  <div className="flex items-center gap-1.5">
                    <span className="w-2 h-2 rounded-full bg-[#010101] ring-1 ring-[#FE2C55] shrink-0" />
                    <span className="text-xs font-bold uppercase tracking-wider text-slate-800">
                      2. Planilha do TikTok Shop
                    </span>
                  </div>
                  {tiktokSheetData ? (
                    <span className="text-xs font-semibold text-emerald-700 tabular-nums">
                      {tiktokSheetData.rows.length} anúncios
                    </span>
                  ) : (
                    <span className="text-xs text-slate-400">Arquivo bruto</span>
                  )}
                </div>
                <p className="text-xs text-slate-500 mt-1">
                  Aceita exportação bruta (linha 3; ignora avisos):{' '}
                  <strong>Nome do produto</strong> (Col. C),{' '}
                  <strong>Preço de varejo</strong> (Col. F) e{' '}
                  <strong>SKU do vendedor</strong> (Col. G).
                </p>
              </div>

              <div className="flex items-center gap-2 pt-1">
                <input
                  ref={tiktokInputRef}
                  type="file"
                  accept=".xlsx,.xls,.csv"
                  onChange={handleTikTokUpload}
                  className="hidden"
                />
                <button
                  type="button"
                  onClick={() => tiktokInputRef.current?.click()}
                  className={`flex-1 h-10 inline-flex items-center justify-center gap-2 px-3 rounded-lg text-xs font-semibold border transition-colors whitespace-nowrap ${
                    tiktokSheetData
                      ? 'bg-emerald-50 text-emerald-800 border-emerald-200 hover:bg-emerald-100'
                      : 'bg-[#010101] text-white border-[#FE2C55] hover:bg-slate-900'
                  }`}
                >
                  <FileUp className="w-4 h-4 shrink-0" />
                  <span className="truncate">
                    {tiktokSheetData ? tiktokSheetData.fileName : 'Enviar Planilha TikTok Shop'}
                  </span>
                </button>
                {tiktokSheetData && (
                  <button
                    type="button"
                    onClick={() => setTiktokSheetData(null)}
                    aria-label="Remover planilha do TikTok Shop"
                    className="h-10 w-10 inline-flex items-center justify-center rounded-lg border border-slate-200 text-slate-500 hover:text-red-600 hover:bg-red-50 transition-colors shrink-0"
                  >
                    <X className="w-4 h-4" />
                  </button>
                )}
              </div>
            </div>
          ) : (
            /* Mercado Livre Arquivo Único */
            <div className="bg-white rounded-xl border border-slate-200 p-4 flex flex-col justify-between gap-3">
              <div>
                <div className="flex items-center justify-between gap-2">
                  <div className="flex items-center gap-1.5">
                    <span className="w-2 h-2 rounded-full bg-yellow-400 ring-1 ring-yellow-500/40 shrink-0" />
                    <span className="text-xs font-bold uppercase tracking-wider text-slate-800">
                      2. Planilha do Mercado Livre
                    </span>
                  </div>
                  {mlSheetData ? (
                    <span className="text-xs font-semibold text-emerald-700 tabular-nums">
                      {mlSheetData.rows.length} anúncios
                    </span>
                  ) : (
                    <span className="text-xs text-slate-400">Arquivo único</span>
                  )}
                </div>
                <p className="text-xs text-slate-500 mt-1">
                  Lê a aba <strong>Anúncios</strong> (linha 7+): menor preço entre{' '}
                  <strong>Normal</strong>, <strong>Promoção</strong> e <strong>Atacado</strong>,{' '}
                  <strong>Tarifa de venda</strong> (fallback Clássico/Premium) e{' '}
                  <strong>Dimensões/Peso do pacote</strong> para o cálculo do{' '}
                  <strong>peso volumétrico</strong> ((A×L×P)÷6000).
                </p>
              </div>

              <div className="flex items-center gap-2 pt-1">
                <input
                  ref={mlInputRef}
                  type="file"
                  accept=".xlsx,.xls,.csv"
                  onChange={handleMLUpload}
                  className="hidden"
                />
                <button
                  type="button"
                  onClick={() => mlInputRef.current?.click()}
                  className={`flex-1 h-10 inline-flex items-center justify-center gap-2 px-3 rounded-lg text-xs font-semibold border transition-colors whitespace-nowrap ${
                    mlSheetData
                      ? 'bg-emerald-50 text-emerald-800 border-emerald-200 hover:bg-emerald-100'
                      : 'bg-[#FFE600] text-slate-900 border-yellow-500 hover:bg-yellow-400'
                  }`}
                >
                  <FileUp className="w-4 h-4 shrink-0" />
                  <span className="truncate">
                    {mlSheetData ? mlSheetData.fileName : 'Enviar Planilha Mercado Livre'}
                  </span>
                </button>
                {mlSheetData && (
                  <button
                    type="button"
                    onClick={() => setMlSheetData(null)}
                    aria-label="Remover planilha do Mercado Livre"
                    className="h-10 w-10 inline-flex items-center justify-center rounded-lg border border-slate-200 text-slate-500 hover:text-red-600 hover:bg-red-50 transition-colors shrink-0"
                  >
                    <X className="w-4 h-4" />
                  </button>
                )}
              </div>
            </div>
          )}
        </div>

        {/* Barra de Parâmetros do Motor (Simples Nacional, Margem Meta e Regra do Canal) */}
        <div className="bg-white rounded-xl border border-slate-200 p-4 flex flex-wrap items-end justify-between gap-4">
          <div className="flex items-center gap-2 self-center">
            <Sliders className="w-4 h-4 text-slate-500 shrink-0" />
            <span className="text-xs font-bold uppercase tracking-wider text-slate-700">
              Parâmetros de Auditoria
            </span>
          </div>

          <div className="flex flex-wrap items-center gap-4">
            <div>
              <label className="block text-[11px] font-medium text-slate-600 mb-1">
                Imposto (%)
              </label>
              <input
                type="text"
                inputMode="decimal"
                value={taxInput}
                onChange={(e) => {
                  const raw = e.target.value;
                  setTaxInput(raw);
                  const parsed = Math.min(99.99, Math.max(0, parseBrazilianNumber(raw)));
                  setTaxPercent(parsed);
                }}
                onBlur={() => setTaxInput(String(taxPercent).replace('.', ','))}
                className="w-24 h-9 px-2.5 text-sm font-semibold text-slate-900 bg-slate-50 border border-slate-300 rounded-lg tabular-nums focus:bg-white focus:outline-none focus:ring-2 focus:ring-blue-500"
              />
            </div>

            <div>
              <label className="block text-[11px] font-medium text-slate-600 mb-1">
                Margem Meta (%)
              </label>
              <input
                type="text"
                inputMode="decimal"
                value={marginInput}
                onChange={(e) => {
                  const raw = e.target.value;
                  setMarginInput(raw);
                  const parsed = Math.min(85, Math.max(0, parseBrazilianNumber(raw)));
                  setTargetMarginPercent(parsed);
                }}
                onBlur={() => setMarginInput(String(targetMarginPercent).replace('.', ','))}
                className="w-24 h-9 px-2.5 text-sm font-semibold text-slate-900 bg-slate-50 border border-slate-300 rounded-lg tabular-nums focus:bg-white focus:outline-none focus:ring-2 focus:ring-blue-500"
              />
            </div>

            {isShopee ? (
              <div className="flex flex-col">
                <span className="text-[11px] font-medium text-slate-600 mb-1">
                  Regras Shopee Ativas
                </span>
                <label className="inline-flex items-center gap-2 h-9 px-3 bg-slate-50 border border-slate-200 rounded-lg cursor-pointer text-xs font-medium text-slate-700 select-none">
                  <input
                    type="checkbox"
                    checked={shopeeInCampaign}
                    onChange={(e) => setShopeeInCampaign(e.target.checked)}
                    className="rounded border-slate-300 text-blue-600 focus:ring-blue-500"
                  />
                  <span>Campanha Destaque (+2,5%)</span>
                </label>
              </div>
            ) : isTikTok ? (
              <div>
                <label className="block text-[11px] font-medium text-slate-600 mb-1">
                  Comissão Afiliado (%)
                </label>
                <input
                  type="text"
                  inputMode="decimal"
                  value={affiliateInput}
                  onChange={(e) => {
                    const raw = e.target.value;
                    setAffiliateInput(raw);
                    const parsed = Math.min(50, Math.max(0, parseBrazilianNumber(raw)));
                    setTiktokAffiliateCommission(parsed);
                    onTikTokAffiliateChange?.(parsed);
                  }}
                  onBlur={() =>
                    setAffiliateInput(String(tiktokAffiliateCommission).replace('.', ','))
                  }
                  className="w-24 h-9 px-2.5 text-sm font-semibold text-slate-900 bg-slate-50 border border-slate-300 rounded-lg tabular-nums focus:bg-white focus:outline-none focus:ring-2 focus:ring-blue-500"
                />
              </div>
            ) : (
              <div>
                <label className="block text-[11px] font-medium text-slate-600 mb-1">
                  Exposição Padrão ML
                </label>
                <select
                  value={mlListingType}
                  onChange={(e) => setMlListingType(e.target.value as MLListingType)}
                  className="h-9 px-2.5 text-xs font-semibold text-slate-800 bg-slate-50 border border-slate-300 rounded-lg focus:bg-white focus:outline-none focus:ring-2 focus:ring-blue-500"
                >
                  <option value="classico">
                    Clássico ({settings.mercadoLivre.classicCommission}%)
                  </option>
                  <option value="premium">
                    Premium ({settings.mercadoLivre.premiumCommission}%)
                  </option>
                </select>
              </div>
            )}

            <div className="text-xs text-slate-500 self-end pb-1.5">
              {isShopee ? (
                <span>
                  Regra {settings.shopee.sellerType.toUpperCase()} · Taxa fixa R$ 4,50 (≤ R$ 79,99)
                </span>
              ) : isTikTok ? (
                <span>
                  Regra TikTok Shop: &lt; R$ 50 (10% + R$ 4,00) · ≥ R$ 50 (6% + R$ 6,00)
                  {tiktokAffiliateCommission > 0
                    ? ` + ${tiktokAffiliateCommission}% Afiliado`
                    : ''}
                </span>
              ) : (
                <span>
                  Tabela oficial ML 2026 (maior peso entre físico da planilha ML / fallback Bling e volumétrico (A×L×P)÷6000)
                </span>
              )}
            </div>
          </div>
        </div>

        {/* Alertas / Feedback */}
        {errorMsg && (
          <div className="p-3.5 bg-red-50 border border-red-200 rounded-xl text-red-800 text-xs font-semibold flex items-center gap-2">
            <AlertCircle className="w-4 h-4 text-red-600 shrink-0" />
            <span>{errorMsg}</span>
          </div>
        )}
        {successMsg && (
          <div className="p-3.5 bg-emerald-50 border border-emerald-200 rounded-xl text-emerald-800 text-xs font-semibold flex items-center gap-2">
            <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0" />
            <span>{successMsg}</span>
          </div>
        )}
        {auditedItems.length > 0 && !blingData && (
          <div className="p-3.5 bg-amber-50 border border-amber-200 rounded-xl text-amber-900 text-xs font-medium flex items-center gap-2">
            <AlertTriangle className="w-4 h-4 text-amber-600 shrink-0" />
            <span>
              Planilha do Bling ainda não carregada — todos os itens estão sinalizados como{' '}
              <strong>SEM_CUSTO_BLING</strong>. Envie a Base Bling acima para cruzar custo,
              estoque e peso bruto automaticamente.
            </span>
          </div>
        )}
      </div>

      {/* Resumo Rápido + Tabela Auditada */}
      {auditedItems.length > 0 && (
        <div className="p-6 space-y-5">
          {/* Resumo Rápido Pós-Cruzamento */}
          <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-3">
            <button
              type="button"
              onClick={() => {
                setAuditFilter('all');
                setCurrentPage(1);
              }}
              className={`text-left p-3.5 rounded-xl border transition-colors ${
                auditFilter === 'all'
                  ? 'bg-slate-900 text-white border-slate-900'
                  : 'bg-white border-slate-200 hover:bg-slate-50'
              }`}
            >
              <span
                className={`text-[11px] font-semibold uppercase tracking-wider ${
                  auditFilter === 'all' ? 'text-slate-300' : 'text-slate-500'
                }`}
              >
                {onlyInStock ? 'Em Estoque' : 'Anúncios Lidos'}
              </span>
              <p className="text-2xl font-bold mt-1 tabular-nums">{kpiStats.total}</p>
            </button>

            <button
              type="button"
              onClick={() => {
                setAuditFilter(auditFilter === 'promocao' ? 'all' : 'promocao');
                setCurrentPage(1);
              }}
              className={`text-left p-3.5 rounded-xl border transition-colors ${
                auditFilter === 'promocao'
                  ? 'bg-blue-50 border-blue-300 ring-2 ring-blue-200'
                  : 'bg-white border-slate-200 hover:bg-slate-50'
              }`}
            >
              <span className="text-[11px] font-semibold uppercase tracking-wider text-blue-700">
                {isML ? 'Promo / Atacado' : 'Em Promoção'}
              </span>
              <p className="text-2xl font-bold text-blue-700 mt-1 tabular-nums">
                {kpiStats.emPromocao}
              </p>
            </button>

            <button
              type="button"
              onClick={() => {
                setAuditFilter(auditFilter === 'sem_custo' ? 'all' : 'sem_custo');
                setCurrentPage(1);
              }}
              className={`text-left p-3.5 rounded-xl border transition-colors ${
                auditFilter === 'sem_custo'
                  ? 'bg-amber-50 border-amber-400 ring-2 ring-amber-200'
                  : 'bg-white border-slate-200 hover:bg-slate-50'
              }`}
            >
              <span className="text-[11px] font-semibold uppercase tracking-wider text-amber-700">
                SEM_CUSTO_BLING
              </span>
              <p className="text-2xl font-bold text-amber-700 mt-1 tabular-nums">
                {kpiStats.semCustoBling}
              </p>
            </button>

            <button
              type="button"
              onClick={() => {
                setAuditFilter(auditFilter === 'prejuizo' ? 'all' : 'prejuizo');
                setCurrentPage(1);
              }}
              className={`text-left p-3.5 rounded-xl border transition-colors ${
                auditFilter === 'prejuizo'
                  ? 'bg-red-50 border-red-300 ring-2 ring-red-200'
                  : 'bg-white border-slate-200 hover:bg-slate-50'
              }`}
            >
              <span className="text-[11px] font-semibold uppercase tracking-wider text-red-700">
                Prejuízo (≤ 0%)
              </span>
              <p className="text-2xl font-bold text-red-600 mt-1 tabular-nums">
                {kpiStats.prejuizo}
              </p>
            </button>

            <button
              type="button"
              onClick={() => {
                setAuditFilter(auditFilter === 'alerta' ? 'all' : 'alerta');
                setCurrentPage(1);
              }}
              className={`text-left p-3.5 rounded-xl border transition-colors ${
                auditFilter === 'alerta'
                  ? 'bg-amber-50 border-amber-300 ring-2 ring-amber-200'
                  : 'bg-white border-slate-200 hover:bg-slate-50'
              }`}
            >
              <span className="text-[11px] font-semibold uppercase tracking-wider text-amber-700">
                Abaixo da Meta
              </span>
              <p className="text-2xl font-bold text-amber-600 mt-1 tabular-nums">
                {kpiStats.alerta}
              </p>
            </button>

            <button
              type="button"
              onClick={() => {
                setAuditFilter(auditFilter === 'saudavel' ? 'all' : 'saudavel');
                setCurrentPage(1);
              }}
              className={`text-left p-3.5 rounded-xl border transition-colors ${
                auditFilter === 'saudavel'
                  ? 'bg-emerald-50 border-emerald-300 ring-2 ring-emerald-200'
                  : 'bg-white border-slate-200 hover:bg-slate-50'
              }`}
            >
              <span className="text-[11px] font-semibold uppercase tracking-wider text-emerald-700">
                Saudáveis (≥ {targetMarginPercent}%)
              </span>
              <p className="text-2xl font-bold text-emerald-600 mt-1 tabular-nums">
                {kpiStats.saudavel}
              </p>
            </button>
          </div>

          {/* Barra de Busca, Paginação e Exportação */}
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="flex flex-wrap items-center gap-2 flex-1 min-w-[260px]">
              <div className="relative flex-1 min-w-[210px]">
                <Search className="w-4 h-4 text-slate-400 absolute left-3 top-2.5 pointer-events-none" />
                <input
                  type="text"
                  value={searchTerm}
                  onChange={(e) => {
                    setSearchTerm(e.target.value);
                    setCurrentPage(1);
                  }}
                  placeholder="Buscar por SKU ou nome do produto..."
                  className="w-full h-9 pl-9 pr-8 text-xs bg-slate-50 border border-slate-300 rounded-lg focus:bg-white focus:outline-none focus:ring-2 focus:ring-blue-500"
                />
                {searchTerm && (
                  <button
                    type="button"
                    onClick={() => {
                      setSearchTerm('');
                      setCurrentPage(1);
                    }}
                    aria-label="Limpar busca"
                    title="Limpar busca"
                    className="absolute right-2 top-1/2 -translate-y-1/2 p-1 rounded-md text-slate-400 hover:text-slate-700 hover:bg-slate-200/70 transition-colors"
                  >
                    <X className="w-3.5 h-3.5" />
                  </button>
                )}
              </div>

              <button
                type="button"
                aria-pressed={onlyInStock}
                onClick={() => {
                  setOnlyInStock((prev) => !prev);
                  setCurrentPage(1);
                }}
                className={`inline-flex items-center gap-1.5 h-9 px-3 text-xs font-semibold rounded-lg border transition-colors whitespace-nowrap ${
                  onlyInStock
                    ? 'bg-emerald-600 text-white border-emerald-700 shadow-sm hover:bg-emerald-700'
                    : 'bg-white text-slate-700 border-slate-300 hover:bg-slate-50'
                }`}
                title="Exibir apenas produtos com estoque físico maior que zero"
              >
                <PackageCheck className="w-3.5 h-3.5 shrink-0" />
                <span>Somente em estoque</span>
                <span
                  className={`px-1.5 py-0.5 rounded text-[10px] font-bold tabular-nums ${
                    onlyInStock
                      ? 'bg-emerald-800/60 text-white'
                      : 'bg-slate-100 text-slate-600'
                  }`}
                >
                  {kpiStats.emEstoque}
                </span>
              </button>

              {kpiStats.totalSimulados > 0 && (
                <>
                  <button
                    type="button"
                    aria-pressed={onlySimulated}
                    onClick={() => {
                      setOnlySimulated((prev) => !prev);
                      setCurrentPage(1);
                    }}
                    className={`inline-flex items-center gap-1.5 h-9 px-3 text-xs font-semibold rounded-lg border transition-colors whitespace-nowrap ${
                      onlySimulated
                        ? 'bg-violet-600 text-white border-violet-700 shadow-sm hover:bg-violet-700'
                        : 'bg-violet-50 text-violet-800 border-violet-200 hover:bg-violet-100'
                    }`}
                    title="Exibir apenas produtos com Preço Final simulado"
                  >
                    <span>Simulados</span>
                    <span
                      className={`px-1.5 py-0.5 rounded text-[10px] font-bold tabular-nums ${
                        onlySimulated
                          ? 'bg-violet-800/70 text-white'
                          : 'bg-violet-200/80 text-violet-900'
                      }`}
                    >
                      {kpiStats.totalSimulados}
                    </span>
                  </button>

                  <button
                    type="button"
                    onClick={handleRestoreAllSimulatedPrices}
                    className="inline-flex items-center gap-1.5 h-9 px-3 text-xs font-semibold rounded-lg border border-slate-300 bg-white text-slate-700 hover:text-violet-800 hover:border-violet-300 hover:bg-violet-50 transition-colors whitespace-nowrap"
                    title="Restaurar todos os preços simulados para os valores originais importados"
                  >
                    <RotateCcw className="w-3.5 h-3.5 shrink-0" />
                    <span>Restaurar Preços</span>
                  </button>
                </>
              )}
            </div>

            <div className="flex flex-wrap items-center gap-2">
              <span className="text-xs text-slate-500 tabular-nums mr-1">
                Exibindo <strong>{filteredAndSortedItems.length}</strong> de{' '}
                <strong>{auditedItems.length}</strong> · Margem média:{' '}
                <strong>{kpiStats.margemMedia.toFixed(1)}%</strong>
              </span>

              {sortConfig.field !== 'none' && isOrderPendingUpdate && (
                <button
                  type="button"
                  onClick={handleReapplySort}
                  className="inline-flex items-center gap-1.5 h-8 px-2.5 text-xs font-semibold text-amber-900 bg-amber-50 border border-amber-300 hover:bg-amber-100 rounded-lg transition-colors whitespace-nowrap"
                  title="Valores recalculados alterariam a ordenação atual. Clique para reordenar pela coluna ativa."
                >
                  <ArrowUpDown className="w-3.5 h-3.5 text-amber-700 shrink-0" />
                  <span>Ordem pendente · Reordenar</span>
                </button>
              )}

              <button
                type="button"
                onClick={handleExportExcel}
                className="inline-flex items-center gap-1.5 h-8 px-3 text-xs font-semibold text-emerald-700 bg-emerald-50 border border-emerald-200 hover:bg-emerald-100 rounded-lg transition-colors whitespace-nowrap"
              >
                <Download className="w-3.5 h-3.5" />
                Excel
              </button>

              <button
                type="button"
                onClick={handleExportCSV}
                className="inline-flex items-center gap-1.5 h-8 px-3 text-xs font-semibold text-slate-700 bg-white border border-slate-200 hover:bg-slate-50 rounded-lg transition-colors whitespace-nowrap"
              >
                <FileText className="w-3.5 h-3.5" />
                CSV
              </button>

              <button
                type="button"
                onClick={handleExportPDF}
                className="inline-flex items-center gap-1.5 h-8 px-3 text-xs font-semibold text-red-700 bg-red-50 border border-red-200 hover:bg-red-100 rounded-lg transition-colors whitespace-nowrap"
              >
                <FileText className="w-3.5 h-3.5" />
                PDF
              </button>

              <button
                type="button"
                onClick={handleClearChannelFiles}
                className="inline-flex items-center gap-1 h-8 px-2.5 text-xs font-semibold text-slate-500 hover:text-red-600 bg-white border border-slate-200 hover:bg-red-50 rounded-lg transition-colors whitespace-nowrap"
                title="Limpar planilhas do canal atual"
              >
                <Trash2 className="w-3.5 h-3.5" />
                Limpar Canal
              </button>
            </div>
          </div>

          {/* Tabela Auditada */}
          <div className="border border-slate-200 rounded-xl overflow-hidden">
            <div className="overflow-x-auto">
              <table className="w-full min-w-[1040px] border-collapse text-left">
                <thead>
                  <tr className="border-b border-slate-200 bg-slate-50 text-[11px] font-semibold uppercase tracking-wider text-slate-500">
                    <th
                      onClick={() => toggleSort('sku')}
                      className={`py-3 pl-4 pr-3 cursor-pointer hover:text-slate-800 ${
                        sortConfig.field === 'sku'
                          ? isOrderPendingUpdate
                            ? 'text-amber-700'
                            : 'text-blue-700'
                          : ''
                      }`}
                    >
                      <span className="inline-flex items-center gap-1">
                        SKU {renderSortIcon('sku')}
                      </span>
                    </th>
                    <th
                      onClick={() => toggleSort('titulo')}
                      className={`py-3 px-3 cursor-pointer hover:text-slate-800 ${
                        sortConfig.field === 'titulo'
                          ? isOrderPendingUpdate
                            ? 'text-amber-700'
                            : 'text-blue-700'
                          : ''
                      }`}
                    >
                      <span className="inline-flex items-center gap-1">
                        Produto / Cruzamento {renderSortIcon('titulo')}
                      </span>
                    </th>
                    <th
                      onClick={() => toggleSort('custo')}
                      className={`py-3 px-3 text-right cursor-pointer hover:text-slate-800 ${
                        sortConfig.field === 'custo'
                          ? isOrderPendingUpdate
                            ? 'text-amber-700'
                            : 'text-blue-700'
                          : ''
                      }`}
                    >
                      <span className="inline-flex items-center justify-end gap-1">
                        Custo Bling {renderSortIcon('custo')}
                      </span>
                    </th>
                    <th
                      onClick={() => toggleSort('preco')}
                      className={`py-3 px-3 text-right cursor-pointer hover:text-slate-800 ${
                        sortConfig.field === 'preco'
                          ? isOrderPendingUpdate
                            ? 'text-amber-700'
                            : 'text-blue-700'
                          : ''
                      }`}
                    >
                      <span className="inline-flex items-center justify-end gap-1">
                        Preço Final {renderSortIcon('preco')}
                      </span>
                    </th>
                    <th className="py-3 px-3 text-right">Comissão &amp; Frete/Taxa</th>
                    <th className="py-3 px-3 text-right">Imposto</th>
                    <th
                      onClick={() => toggleSort('lucro')}
                      className={`py-3 px-3 text-right cursor-pointer hover:text-slate-800 ${
                        sortConfig.field === 'lucro'
                          ? isOrderPendingUpdate
                            ? 'text-amber-700'
                            : 'text-blue-700'
                          : ''
                      }`}
                    >
                      <span className="inline-flex items-center justify-end gap-1">
                        Lucro Bruto {renderSortIcon('lucro')}
                      </span>
                    </th>
                    <th
                      onClick={() => toggleSort('margem')}
                      className={`py-3 px-3 text-right cursor-pointer hover:text-slate-800 ${
                        sortConfig.field === 'margem'
                          ? isOrderPendingUpdate
                            ? 'text-amber-700'
                            : 'text-blue-700'
                          : ''
                      }`}
                    >
                      <span className="inline-flex items-center justify-end gap-1">
                        Margem Real {renderSortIcon('margem')}
                      </span>
                    </th>
                    <th className="py-3 px-3 text-right">Preço Sugerido</th>
                    <th className="py-3 px-3 text-center">Status</th>
                    <th className="py-3 pl-2 pr-4 w-10 text-right">
                      <span className="sr-only">Detalhes</span>
                    </th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-200 bg-white">
                  {paginatedItems.map((item) => {
                    const isExpanded = !!expandedRows[item.id];
                    const missingBling = item.statusCruzamento === 'SEM_CUSTO_BLING';
                    const isSimulated = !!item.precoSimulado;
                    const originalPrice = item.precoOriginalImportado ?? item.precoFinalVenda;

                    return (
                      <React.Fragment key={item.id}>
                        <tr
                          className={`transition-colors ${
                            isSimulated
                              ? 'bg-violet-50/40 hover:bg-violet-50/70'
                              : missingBling
                              ? 'bg-amber-50/60 hover:bg-amber-50'
                              : 'hover:bg-slate-50'
                          }`}
                        >
                          {/* SKU */}
                          <td className="py-3 pl-4 pr-3 align-middle whitespace-nowrap">
                            <div className="inline-flex items-center gap-1.5">
                              <span className="text-xs font-mono font-bold text-slate-900">
                                {item.sku}
                              </span>
                              <button
                                type="button"
                                onClick={() => handleCopyField(`${item.id}-sku`, item.sku)}
                                title={
                                  copiedKey === `${item.id}-sku`
                                    ? 'SKU copiado!'
                                    : `Copiar SKU ${item.sku}`
                                }
                                aria-label={`Copiar SKU ${item.sku}`}
                                className={`inline-flex items-center justify-center w-5 h-5 rounded transition-colors shrink-0 ${
                                  copiedKey === `${item.id}-sku`
                                    ? 'text-emerald-600 bg-emerald-50'
                                    : 'text-slate-400 hover:text-slate-700 hover:bg-slate-200/70'
                                }`}
                              >
                                {copiedKey === `${item.id}-sku` ? (
                                  <Check className="w-3 h-3" />
                                ) : (
                                  <Copy className="w-3 h-3" />
                                )}
                              </button>
                            </div>
                            {item.emAtacado ? (
                              <span className="block text-[10px] font-semibold text-indigo-700 mt-0.5">
                                Atacado (Menor)
                              </span>
                            ) : item.emPromocao ? (
                              <span className="block text-[10px] font-semibold text-blue-700 mt-0.5">
                                Em Promoção
                              </span>
                            ) : null}
                          </td>

                          {/* Título + Metadados Bling */}
                          <td className="py-3 px-3 align-middle max-w-[290px]">
                            <div className="flex items-center gap-1.5 min-w-0">
                              <p
                                className="text-xs font-semibold text-slate-900 truncate flex-1 min-w-0"
                                title={item.titulo}
                              >
                                {item.titulo}
                              </p>
                              <button
                                type="button"
                                onClick={() => handleCopyField(`${item.id}-titulo`, item.titulo)}
                                title={
                                  copiedKey === `${item.id}-titulo`
                                    ? 'Nome copiado!'
                                    : 'Copiar nome do produto'
                                }
                                aria-label={`Copiar nome do produto ${item.titulo}`}
                                className={`inline-flex items-center justify-center w-5 h-5 rounded transition-colors shrink-0 ${
                                  copiedKey === `${item.id}-titulo`
                                    ? 'text-emerald-600 bg-emerald-50'
                                    : 'text-slate-400 hover:text-slate-700 hover:bg-slate-200/70'
                                }`}
                              >
                                {copiedKey === `${item.id}-titulo` ? (
                                  <Check className="w-3 h-3" />
                                ) : (
                                  <Copy className="w-3 h-3" />
                                )}
                              </button>
                            </div>
                            <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-[11px] text-slate-500 mt-0.5 tabular-nums">
                              {missingBling ? (
                                <span className="inline-flex items-center gap-1 font-semibold text-amber-800">
                                  <PackageX className="w-3 h-3 shrink-0" />
                                  SEM_CUSTO_BLING
                                </span>
                              ) : (
                                <span>Estoque: {item.estoqueFisico}</span>
                              )}

                              {item.channel === 'mercadolivre' ? (
                                <>
                                  <span aria-hidden="true">·</span>
                                  <span className="inline-flex flex-wrap items-center gap-1">
                                    <span>
                                      Frete:{' '}
                                      {item.semPesoBling
                                        ? `padrão (${item.pesoCalculoUsado} kg)`
                                        : `${item.pesoCalculoUsado.toFixed(3)} kg`}
                                    </span>
                                    {!item.semPesoBling && (
                                      <span
                                        className={`inline-flex items-center px-1.5 py-0 rounded text-[10px] font-semibold border ${
                                          item.criterioPesoFrete === 'volumetrico'
                                            ? 'bg-indigo-50 text-indigo-700 border-indigo-200'
                                            : 'bg-slate-100 text-slate-700 border-slate-200'
                                        }`}
                                        title={
                                          item.criterioPesoFrete === 'volumetrico'
                                            ? 'Faixa de frete definida pelo peso volumétrico (maior que o físico)'
                                            : 'Faixa de frete definida pelo peso físico'
                                        }
                                      >
                                        {item.criterioPesoFrete === 'volumetrico'
                                          ? 'Volumétrico'
                                          : 'Físico'}
                                      </span>
                                    )}
                                  </span>
                                  {(item.pesoVolumetricoKg ?? 0) > 0 && (
                                    <>
                                      <span aria-hidden="true">·</span>
                                      <span>Vol.: {item.pesoVolumetricoKg!.toFixed(3)} kg</span>
                                    </>
                                  )}
                                  {item.criterioPesoFrete === 'volumetrico' && item.pesoBruto > 0 && (
                                    <>
                                      <span aria-hidden="true">·</span>
                                      <span>Fís.: {item.pesoBruto.toFixed(3)} kg</span>
                                    </>
                                  )}
                                </>
                              ) : !missingBling ? (
                                <>
                                  <span aria-hidden="true">·</span>
                                  <span>
                                    Peso:{' '}
                                    {item.semPesoBling
                                      ? `padrão (${item.pesoCalculoUsado} kg)`
                                      : `${item.pesoCalculoUsado.toFixed(3)} kg`}
                                  </span>
                                </>
                              ) : null}
                            </div>
                          </td>

                          {/* Custo Bling (editável caso falte no Bling ou precise ajuste) */}
                          <td className="py-3 px-3 text-right align-middle whitespace-nowrap tabular-nums">
                            <div className="inline-flex items-center justify-end gap-1">
                              <span className="text-[10px] text-slate-400">R$</span>
                              <input
                                type="text"
                                inputMode="decimal"
                                value={getCostInputValue(item)}
                                onChange={(e) => handleCostChange(item, e.target.value)}
                                placeholder="0,00"
                                aria-label={`Custo do SKU ${item.sku}`}
                                className={`w-20 h-7 px-2 text-right text-xs font-semibold rounded border focus:bg-white focus:outline-none focus:ring-1 focus:ring-blue-500 ${
                                  missingBling && item.precoCusto === 0
                                    ? 'bg-white border-amber-400 text-amber-900'
                                    : 'bg-slate-50 border-slate-200 text-slate-800'
                                }`}
                              />
                            </div>
                          </td>

                          {/* Preço Final Venda (Simulação inline com Enter / onBlur + Restauração) */}
                          <td className="py-3 px-3 text-right align-middle whitespace-nowrap tabular-nums">
                            <div className="inline-flex items-center justify-end gap-1">
                              <span
                                className={`text-[10px] ${
                                  isSimulated ? 'font-bold text-violet-600' : 'text-slate-400'
                                }`}
                              >
                                R$
                              </span>
                              <input
                                type="text"
                                inputMode="decimal"
                                value={getPriceInputValue(item)}
                                onChange={(e) => handlePriceInputChange(item, e.target.value)}
                                onBlur={(e) => {
                                  if (skipBlurCommitRef.current[item.id]) {
                                    delete skipBlurCommitRef.current[item.id];
                                    return;
                                  }
                                  commitSimulatedPrice(item, e.target.value);
                                }}
                                onKeyDown={(e) => {
                                  if (e.key === 'Enter') {
                                    skipBlurCommitRef.current[item.id] = true;
                                    commitSimulatedPrice(item, e.currentTarget.value);
                                    e.currentTarget.blur();
                                  } else if (e.key === 'Escape') {
                                    skipBlurCommitRef.current[item.id] = true;
                                    clearPriceBuffer(item.id);
                                    e.currentTarget.blur();
                                  }
                                }}
                                placeholder="0,00"
                                aria-label={`Simular preço final do SKU ${item.sku}`}
                                title={
                                  isSimulated
                                    ? `Preço original importado: ${formatCurrency(originalPrice)} (pressione Enter ou saia do campo para simular)`
                                    : 'Digite um novo preço e pressione Enter ou saia do campo para simular'
                                }
                                className={`w-20 h-7 px-2 text-right text-xs font-bold rounded border focus:bg-white focus:outline-none ${
                                  isSimulated
                                    ? 'bg-violet-50 border-violet-400 text-violet-900 ring-1 ring-violet-200 focus:ring-2 focus:ring-violet-500'
                                    : 'bg-slate-50 border-slate-200 text-blue-700 hover:border-slate-300 focus:ring-1 focus:ring-blue-500'
                                }`}
                              />
                              {isSimulated && (
                                <button
                                  type="button"
                                  onMouseDown={(e) => e.preventDefault()}
                                  onClick={() => handleRestoreSimulatedPrice(item)}
                                  title={`Restaurar preço original (${formatCurrency(originalPrice)})`}
                                  aria-label={`Restaurar preço original do SKU ${item.sku}`}
                                  className="w-6 h-7 inline-flex items-center justify-center rounded border border-violet-200 bg-white text-violet-700 hover:bg-violet-100 hover:text-violet-900 transition-colors shrink-0"
                                >
                                  <RotateCcw className="w-3 h-3" />
                                </button>
                              )}
                            </div>

                            {isSimulated ? (
                              <div
                                className="mt-1 flex items-center justify-end gap-1.5"
                                title={`Preço original importado: ${formatCurrency(originalPrice)}`}
                              >
                                <span className="inline-flex items-center px-1.5 py-0.5 rounded text-[10px] font-semibold bg-violet-100 text-violet-800 border border-violet-200">
                                  Simulado
                                </span>
                                <span className="text-[11px] text-slate-400 line-through">
                                  {formatCurrency(originalPrice)}
                                </span>
                              </div>
                            ) : item.emAtacado && item.precoComum > item.precoFinalVenda ? (
                              <div className="text-[11px] text-slate-400 line-through mt-0.5">
                                Comum: {formatCurrency(item.precoComum)}
                              </div>
                            ) : item.emPromocao && item.precoComum > 0 ? (
                              <div className="text-[11px] text-slate-400 line-through mt-0.5">
                                Comum: {formatCurrency(item.precoComum)}
                              </div>
                            ) : null}
                          </td>

                          {/* Comissão & Frete/Taxa */}
                          <td className="py-3 px-3 text-right align-middle whitespace-nowrap tabular-nums">
                            <div className="text-xs font-medium text-slate-700">
                              {formatCurrency(item.comissaoValor)}{' '}
                              <span className="text-slate-400">
                                ({item.comissaoPercent}%
                                {item.channel === 'mercadolivre' && item.tipoAnuncioAplicado
                                  ? ` · ${
                                      item.tipoAnuncioAplicado === 'premium'
                                        ? 'Premium'
                                        : 'Clássico'
                                    }`
                                  : ''}
                                )
                              </span>
                            </div>
                            {item.channel === 'tiktok' && (item.comissaoAfiliadoPercent ?? 0) > 0 && (
                              <div className="text-[10px] text-slate-500 mt-0.5">
                                {item.comissaoBasePercent}% plat. + {item.comissaoAfiliadoPercent}% afil.
                              </div>
                            )}
                            <div className="text-[11px] text-slate-500 mt-0.5">
                              {item.channel === 'mercadolivre'
                                ? 'Frete:'
                                : item.channel === 'tiktok'
                                ? 'Taxa fixa:'
                                : 'Taxa:'}{' '}
                              {formatCurrency(item.freteTaxaValor)}
                            </div>
                          </td>

                          {/* Imposto Simples */}
                          <td className="py-3 px-3 text-right align-middle whitespace-nowrap tabular-nums">
                            <div className="text-xs font-medium text-slate-700">
                              {formatCurrency(item.impostoValor)}
                            </div>
                            <div className="text-[11px] text-slate-400">
                              {item.impostoPercent.toFixed(1)}%
                            </div>
                          </td>

                          {/* Lucro Bruto */}
                          <td className="py-3 px-3 text-right align-middle whitespace-nowrap tabular-nums">
                            <span
                              className={`text-sm font-semibold ${
                                item.lucroBruto <= 0 ? 'text-red-600' : 'text-emerald-600'
                              }`}
                            >
                              {formatCurrency(item.lucroBruto)}
                            </span>
                          </td>

                          {/* Margem Real (%) */}
                          <td className="py-3 px-3 text-right align-middle whitespace-nowrap tabular-nums">
                            <span
                              className={`text-sm font-bold ${
                                item.statusMargem === 'prejuizo'
                                  ? 'text-red-600'
                                  : item.statusMargem === 'alerta'
                                  ? 'text-amber-600'
                                  : 'text-emerald-600'
                              }`}
                            >
                              {item.margemRealPercent.toFixed(2)}%
                            </span>
                          </td>

                          {/* Preço Sugerido */}
                          <td className="py-3 px-3 text-right align-middle whitespace-nowrap tabular-nums">
                            <div className="text-xs font-semibold text-slate-900">
                              {item.precoSugerido > 0 ? formatCurrency(item.precoSugerido) : '---'}
                            </div>
                          </td>

                          {/* Status Cruzamento + Margem */}
                          <td className="py-3 px-3 text-center align-middle whitespace-nowrap">
                            {missingBling ? (
                              <span className="inline-flex items-center gap-1 px-2 py-1 rounded-md text-[11px] font-semibold bg-amber-100 text-amber-900 border border-amber-300">
                                <AlertTriangle className="w-3.5 h-3.5 text-amber-700 shrink-0" />
                                <span>Sem Custo</span>
                              </span>
                            ) : item.statusMargem === 'prejuizo' ? (
                              <span className="inline-flex items-center gap-1 px-2 py-1 rounded-md text-[11px] font-semibold bg-red-50 text-red-700 border border-red-200">
                                <AlertCircle className="w-3.5 h-3.5 shrink-0" />
                                <span>Prejuízo</span>
                              </span>
                            ) : item.statusMargem === 'alerta' ? (
                              <span className="inline-flex items-center gap-1 px-2 py-1 rounded-md text-[11px] font-semibold bg-amber-50 text-amber-800 border border-amber-200">
                                <AlertTriangle className="w-3.5 h-3.5 shrink-0" />
                                <span>Abaixo Meta</span>
                              </span>
                            ) : (
                              <span className="inline-flex items-center gap-1 px-2 py-1 rounded-md text-[11px] font-semibold bg-emerald-50 text-emerald-700 border border-emerald-200">
                                <CheckCircle2 className="w-3.5 h-3.5 shrink-0" />
                                <span>Saudável</span>
                              </span>
                            )}
                          </td>

                          {/* Expandir Detalhes */}
                          <td className="py-3 pl-2 pr-4 text-right align-middle">
                            <button
                              type="button"
                              onClick={() =>
                                setExpandedRows((prev) => ({
                                  ...prev,
                                  [item.id]: !prev[item.id],
                                }))
                              }
                              aria-expanded={isExpanded}
                              aria-label={`Ver detalhes do SKU ${item.sku}`}
                              className="p-1.5 rounded-lg text-slate-500 hover:text-slate-900 hover:bg-slate-200/60 transition-colors"
                            >
                              <ChevronDown
                                className={`w-4 h-4 transition-transform duration-200 ${
                                  isExpanded ? 'rotate-180 text-blue-600' : ''
                                }`}
                              />
                            </button>
                          </td>
                        </tr>

                        {isExpanded && (
                          <tr className="bg-slate-50/90">
                            <td colSpan={11} className="px-4 py-3.5 border-t border-slate-100">
                              <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-5 gap-4 text-xs tabular-nums">
                                <div>
                                  <span className="block text-[11px] text-slate-500">
                                    Status do Cruzamento
                                  </span>
                                  <span className="font-semibold text-slate-900 mt-0.5 block">
                                    {item.statusCruzamento}
                                  </span>
                                </div>
                                {item.channel === 'tiktok' ? (
                                  <>
                                    <div>
                                      <span className="block text-[11px] text-slate-500">
                                        Comissão Plataforma ({item.comissaoBasePercent ?? item.comissaoPercent}%)
                                      </span>
                                      <span className="font-semibold text-slate-900 mt-0.5 block">
                                        {formatCurrency(item.comissaoBaseValor ?? item.comissaoValor)}
                                      </span>
                                    </div>
                                    <div>
                                      <span className="block text-[11px] text-slate-500">
                                        Comissão Afiliado ({item.comissaoAfiliadoPercent ?? 0}%)
                                      </span>
                                      <span className="font-semibold text-slate-900 mt-0.5 block">
                                        {formatCurrency(item.comissaoAfiliadoValor ?? 0)}
                                      </span>
                                    </div>
                                  </>
                                ) : item.channel === 'mercadolivre' ? (
                                  <>
                                    <div>
                                      <span className="block text-[11px] text-slate-500">
                                        Preços (Normal / Promo / Atacado)
                                      </span>
                                      <span className="font-semibold text-slate-900 mt-0.5 block">
                                        {formatCurrency(item.precoComum)} /{' '}
                                        {item.precoPromocao > 0
                                          ? formatCurrency(item.precoPromocao)
                                          : 'Sem promo'}{' '}
                                        /{' '}
                                        {item.precoAtacadoMinimo && item.precoAtacadoMinimo > 0
                                          ? formatCurrency(item.precoAtacadoMinimo)
                                          : 'Sem atacado'}
                                      </span>
                                    </div>
                                    <div>
                                      <span className="block text-[11px] text-slate-500">
                                        Peso Físico vs Volumétrico (÷6000)
                                      </span>
                                      <span className="font-semibold text-slate-900 mt-0.5 block">
                                        Físico:{' '}
                                        {item.pesoBruto > 0
                                          ? `${item.pesoBruto.toFixed(3)} kg (${
                                              item.pesoFisicoOrigem === 'planilha' ? 'ML' : 'Bling'
                                            })`
                                          : '0,000 kg'}{' '}
                                        · Vol.:{' '}
                                        {item.pesoVolumetricoKg && item.pesoVolumetricoKg > 0
                                          ? `${item.pesoVolumetricoKg.toFixed(3)} kg`
                                          : '0,000 kg'}
                                      </span>
                                      {(item.alturaCm ?? 0) > 0 &&
                                        (item.larguraCm ?? 0) > 0 &&
                                        (item.profundidadeCm ?? 0) > 0 && (
                                          <span className="block text-[10px] text-slate-500 mt-0.5">
                                            Medidas: {item.alturaCm} × {item.larguraCm} ×{' '}
                                            {item.profundidadeCm} cm
                                          </span>
                                        )}
                                    </div>
                                    <div>
                                      <span className="block text-[11px] text-slate-500">
                                        Peso Frete ({item.criterioPesoFrete === 'volumetrico' ? 'Volumétrico' : item.criterioPesoFrete === 'padrao' ? 'Padrão' : 'Físico'}) · Tarifa
                                      </span>
                                      <span className="font-semibold text-slate-900 mt-0.5 block">
                                        {item.pesoCalculoUsado.toFixed(3)} kg ·{' '}
                                        {item.tarifaPlanilhaPercent && item.tarifaPlanilhaPercent > 0
                                          ? `Planilha (${item.tarifaPlanilhaPercent}%)`
                                          : `Fallback ${
                                              item.tipoAnuncioAplicado === 'premium'
                                                ? 'Premium'
                                                : 'Clássico'
                                            } (${item.comissaoPercent}%)`}
                                      </span>
                                    </div>
                                  </>
                                ) : (
                                  <>
                                    <div>
                                      <span className="block text-[11px] text-slate-500">
                                        Preço Comum / Promoção
                                      </span>
                                      <span className="font-semibold text-slate-900 mt-0.5 block">
                                        {formatCurrency(item.precoComum)} /{' '}
                                        {item.emPromocao ? formatCurrency(item.precoPromocao) : 'Sem promo'}
                                      </span>
                                    </div>
                                    <div>
                                      <span className="block text-[11px] text-slate-500">
                                        Peso Bruto (Bling)
                                      </span>
                                      <span className="font-semibold text-slate-900 mt-0.5 block">
                                        {item.pesoBruto > 0
                                          ? `${item.pesoBruto.toFixed(3)} kg`
                                          : `Não informado (cálculo ${item.pesoCalculoUsado} kg)`}
                                      </span>
                                    </div>
                                  </>
                                )}
                                <div>
                                  <span className="block text-[11px] text-slate-500">
                                    Estoque Físico (Bling)
                                  </span>
                                  <span className="font-semibold text-slate-900 mt-0.5 block">
                                    {item.estoqueFisico} un.
                                  </span>
                                </div>
                                <div>
                                  <span className="block text-[11px] text-slate-500">
                                    Preço Sugerido (Meta {targetMarginPercent}%)
                                  </span>
                                  <span className="font-semibold text-blue-700 mt-0.5 block">
                                    {item.precoSugerido > 0
                                      ? formatCurrency(item.precoSugerido)
                                      : '---'}
                                  </span>
                                </div>
                                {isSimulated && (
                                  <div>
                                    <span className="block text-[11px] text-violet-700">
                                      Simulação de Preço Ativa
                                    </span>
                                    <div className="mt-0.5 flex items-center gap-2">
                                      <span className="font-semibold text-slate-900">
                                        Original: {formatCurrency(originalPrice)}
                                      </span>
                                      <button
                                        type="button"
                                        onClick={() => handleRestoreSimulatedPrice(item)}
                                        className="inline-flex items-center gap-1 text-[11px] font-semibold text-violet-700 hover:text-violet-900 underline"
                                      >
                                        <RotateCcw className="w-3 h-3" />
                                        Restaurar
                                      </button>
                                    </div>
                                  </div>
                                )}
                              </div>
                            </td>
                          </tr>
                        )}
                      </React.Fragment>
                    );
                  })}
                </tbody>
              </table>
            </div>

            {filteredAndSortedItems.length === 0 && (
              <div className="p-8 text-center text-sm text-slate-500">
                Nenhum anúncio encontrado para os filtros aplicados.
              </div>
            )}

            {/* Paginação */}
            {filteredAndSortedItems.length > 0 && (
              <div className="px-4 py-3 bg-slate-50 border-t border-slate-200 flex flex-wrap items-center justify-between gap-3 text-xs text-slate-600">
                <div className="flex items-center gap-2">
                  <span>Itens por página:</span>
                  <select
                    value={pageSize}
                    onChange={(e) => {
                      setPageSize(Number(e.target.value));
                      setCurrentPage(1);
                    }}
                    className="h-7 px-2 bg-white border border-slate-300 rounded-md font-semibold text-slate-700"
                  >
                    <option value={10}>10</option>
                    <option value={25}>25</option>
                    <option value={50}>50</option>
                    <option value={100}>100</option>
                  </select>
                </div>

                <div className="flex items-center gap-2 tabular-nums">
                  <button
                    type="button"
                    disabled={currentPage <= 1}
                    onClick={() => setCurrentPage((p) => Math.max(1, p - 1))}
                    className="px-2.5 py-1 bg-white border border-slate-300 rounded-md font-semibold disabled:opacity-40 hover:bg-slate-100"
                  >
                    Anterior
                  </button>
                  <span>
                    Página <strong>{currentPage}</strong> de <strong>{totalPages}</strong>
                  </span>
                  <button
                    type="button"
                    disabled={currentPage >= totalPages}
                    onClick={() => setCurrentPage((p) => Math.min(totalPages, p + 1))}
                    className="px-2.5 py-1 bg-white border border-slate-300 rounded-md font-semibold disabled:opacity-40 hover:bg-slate-100"
                  >
                    Próxima
                  </button>
                </div>
              </div>
            )}
          </div>
        </div>
      )}
    </section>
  );
}
