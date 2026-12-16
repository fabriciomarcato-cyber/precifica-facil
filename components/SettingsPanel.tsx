import React, { useState, useEffect } from 'react';
import { X, Check } from 'lucide-react';
import { type AppSettings, type ShopeeSettings } from '../types';
import { parseNumber } from '../lib/calculator';

interface SettingsPanelProps {
  initialSettings: AppSettings;
  onSave: (settings: AppSettings) => void;
  isOpen: boolean;
  setIsOpen: (isOpen: boolean) => void;
}

interface NumericFieldProps {
  id?: string;
  label: string;
  value: number;
  onChangeValue: (raw: string) => void;
  unit?: '%' | 'R$';
  placeholder?: string;
  title?: string;
}

const NumericField: React.FC<NumericFieldProps> = ({
  id,
  label,
  value,
  onChangeValue,
  unit = '%',
  placeholder = '0',
  title,
}) => {
  const [isFocused, setIsFocused] = useState(false);
  const [draft, setDraft] = useState(() => String(value).replace('.', ','));

  useEffect(() => {
    if (!isFocused) {
      setDraft(String(value).replace('.', ','));
    }
  }, [value, isFocused]);

  const isCurrency = unit === 'R$';

  return (
    <div className="min-w-0">
      <label
        htmlFor={id}
        title={title || label}
        className="block text-[11px] font-medium text-slate-600 mb-1 truncate"
      >
        {label}
      </label>
      <div className="relative">
        {isCurrency && (
          <span className="pointer-events-none absolute inset-y-0 left-0 pl-2.5 flex items-center text-[11px] font-semibold text-slate-400">
            R$
          </span>
        )}
        <input
          id={id}
          type="text"
          inputMode="decimal"
          value={isFocused ? draft : String(value).replace('.', ',')}
          onFocus={() => {
            setIsFocused(true);
            setDraft(String(value).replace('.', ','));
          }}
          onBlur={() => {
            setIsFocused(false);
            setDraft(String(value).replace('.', ','));
          }}
          onChange={(e) => {
            setDraft(e.target.value);
            onChangeValue(e.target.value);
          }}
          placeholder={placeholder}
          className={`w-full h-9 rounded-lg border border-slate-300 bg-slate-50 text-sm font-semibold text-slate-900 tabular-nums transition-colors hover:border-slate-400 focus:bg-white focus:border-blue-500 focus:outline-none focus:ring-2 focus:ring-blue-500/20 ${
            isCurrency ? 'pl-8 pr-2.5 text-right' : 'pl-2.5 pr-7 text-right'
          }`}
        />
        {!isCurrency && unit && (
          <span className="pointer-events-none absolute inset-y-0 right-0 pr-2.5 flex items-center text-[11px] font-semibold text-slate-400">
            {unit}
          </span>
        )}
      </div>
    </div>
  );
};

const SHEIN_SHIPPING_TIERS = [
  { range: '≤ 0,3 kg', fee: 'R$ 4' },
  { range: '0,3–0,6 kg', fee: 'R$ 5' },
  { range: '0,6–0,9 kg', fee: 'R$ 6' },
  { range: '0,9–1,2 kg', fee: 'R$ 8' },
  { range: '1,2–1,5 kg', fee: 'R$ 10' },
  { range: '1,5–2,0 kg', fee: 'R$ 12' },
  { range: '2,0–5,0 kg', fee: 'R$ 15' },
  { range: '5,0–9,0 kg', fee: 'R$ 32' },
  { range: '9,0–13 kg', fee: 'R$ 63' },
  { range: '13–17 kg', fee: 'R$ 73' },
  { range: '17–23 kg', fee: 'R$ 89' },
  { range: '> 23 kg', fee: 'R$ 106' },
];

export default function SettingsPanel({
  initialSettings,
  onSave,
  isOpen,
  setIsOpen,
}: SettingsPanelProps) {
  const [settings, setSettings] = useState<AppSettings>(initialSettings);
  const [taxInput, setTaxInput] = useState<string>(() =>
    String(initialSettings.simplesNacional).replace('.', ',')
  );
  const [isTaxFocused, setIsTaxFocused] = useState(false);

  useEffect(() => {
    if (isOpen) {
      setSettings(initialSettings);
      setTaxInput(String(initialSettings.simplesNacional).replace('.', ','));
    }
  }, [isOpen, initialSettings]);

  useEffect(() => {
    if (!isOpen) return;
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setIsOpen(false);
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [isOpen, setIsOpen]);

  const handleSave = () => {
    onSave(settings);
    setIsOpen(false);
  };

  const handleInputChange = (
    section: Exclude<keyof AppSettings, 'simplesNacional' | 'shopee'>,
    field: string,
    value: string
  ) => {
    const cleaned = value.trim();
    const numericValue = cleaned ? Math.max(0, parseNumber(cleaned)) : 0;
    setSettings((prev) => ({
      ...prev,
      [section]: {
        ...prev[section],
        [field]: numericValue,
      },
    }));
  };

  const handleShopeeSettingChange = (
    field: keyof ShopeeSettings,
    value: string | boolean | number
  ) => {
    setSettings((prev) => {
      const newShopeeSettings = { ...prev.shopee, [field]: value };
      if (field === 'sellerType' && value === 'cnpj') {
        newShopeeSettings.highVolumeCPF = false;
      }
      return { ...prev, shopee: newShopeeSettings };
    });
  };

  const handleGeneralTaxChange = (value: string) => {
    setTaxInput(value);
    const cleaned = value.trim();
    if (!cleaned) {
      setSettings((prev) => ({ ...prev, simplesNacional: 0 }));
      return;
    }
    const numericValue = Math.min(99.99, Math.max(0, parseNumber(cleaned)));
    setSettings((prev) => ({ ...prev, simplesNacional: numericValue }));
  };

  if (!isOpen) {
    return null;
  }

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center p-3 sm:p-4 bg-slate-900/55 backdrop-blur-xs"
      onClick={() => setIsOpen(false)}
      role="dialog"
      aria-modal="true"
      aria-labelledby="settings-modal-title"
    >
      <div
        className="bg-slate-50 rounded-2xl shadow-2xl w-full max-w-[1340px] max-h-[94vh] flex flex-col overflow-hidden border border-slate-200"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Cabeçalho compacto */}
        <div className="flex items-center justify-between gap-4 px-5 py-3.5 bg-white border-b border-slate-200 shrink-0">
          <div className="min-w-0">
            <h2
              id="settings-modal-title"
              className="text-lg font-bold text-slate-900 tracking-tight truncate"
            >
              Parâmetros Gerais e por Canal
            </h2>
            <p className="text-xs text-slate-500 truncate">
              Configure a alíquota de imposto, margens e comissões em uma única tela.
            </p>
          </div>
          <button
            type="button"
            onClick={() => setIsOpen(false)}
            aria-label="Fechar configurações"
            className="h-9 w-9 inline-flex items-center justify-center rounded-lg text-slate-500 hover:text-slate-900 hover:bg-slate-100 transition-colors shrink-0"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* Conteúdo único (sem rolagem no desktop) */}
        <div className="flex-1 overflow-y-auto p-4 space-y-3.5">
          {/* Barra compacta do Imposto Geral aberto */}
          <div className="bg-white rounded-xl border border-slate-200 px-4 py-3 flex flex-wrap items-center justify-between gap-3">
            <div className="min-w-0">
              <label
                htmlFor="simplesNacional"
                className="block text-sm font-bold text-slate-900"
              >
                Imposto Geral (%)
              </label>
              <p className="text-xs text-slate-500">
                Campo livre para informar o percentual de imposto aplicado sobre as vendas (ex.: 0, 4, 7,30, 12,5).
              </p>
            </div>
            <div className="relative w-36 shrink-0">
              <input
                id="simplesNacional"
                type="text"
                inputMode="decimal"
                value={
                  isTaxFocused
                    ? taxInput
                    : String(settings.simplesNacional).replace('.', ',')
                }
                onFocus={() => {
                  setIsTaxFocused(true);
                  setTaxInput(String(settings.simplesNacional).replace('.', ','));
                }}
                onBlur={() => {
                  setIsTaxFocused(false);
                  setTaxInput(String(settings.simplesNacional).replace('.', ','));
                }}
                onChange={(e) => handleGeneralTaxChange(e.target.value)}
                placeholder="0,00"
                className="w-full h-9 pl-3 pr-8 text-right text-sm font-bold text-slate-900 bg-slate-50 border border-slate-300 rounded-lg tabular-nums transition-colors hover:border-slate-400 focus:bg-white focus:border-blue-500 focus:outline-none focus:ring-2 focus:ring-blue-500/20"
              />
              <span className="pointer-events-none absolute inset-y-0 right-0 pr-3 flex items-center text-xs font-semibold text-slate-400">
                %
              </span>
            </div>
          </div>

          {/* Grade única balanceada para todos os 5 canais (3 em cima + 2 embaixo) */}
          <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-6 gap-3.5">
            {/* 1. Mercado Livre */}
            <section className="xl:col-span-2 bg-white rounded-xl border border-slate-200 border-t-[3px] border-t-amber-400 p-4 flex flex-col justify-between">
              <div>
                <div className="flex items-baseline justify-between gap-2 mb-3">
                  <h3 className="text-sm font-bold text-slate-900 whitespace-nowrap">
                    Mercado Livre
                  </h3>
                  <span className="text-[11px] text-slate-400 whitespace-nowrap">
                    Frete tabela 2026
                  </span>
                </div>

                <div className="grid grid-cols-3 gap-2.5">
                  <NumericField
                    id="ml-margin"
                    label="Margem (%)"
                    title="Margem de Contribuição (%)"
                    value={settings.mercadoLivre.contributionMargin}
                    onChangeValue={(v) =>
                      handleInputChange('mercadoLivre', 'contributionMargin', v)
                    }
                  />
                  <NumericField
                    id="ml-classic"
                    label="Clássico (%)"
                    title="Comissão Clássico (%)"
                    value={settings.mercadoLivre.classicCommission}
                    onChangeValue={(v) =>
                      handleInputChange('mercadoLivre', 'classicCommission', v)
                    }
                  />
                  <NumericField
                    id="ml-premium"
                    label="Premium (%)"
                    title="Comissão Premium (%)"
                    value={settings.mercadoLivre.premiumCommission}
                    onChangeValue={(v) =>
                      handleInputChange('mercadoLivre', 'premiumCommission', v)
                    }
                  />
                </div>
              </div>

              <p className="border-t border-slate-100 pt-2.5 mt-3 text-[11px] text-slate-500">
                Frete calculado automaticamente pelo peso considerado e faixa de preço.
              </p>
            </section>

            {/* 2. Shopee */}
            <section className="xl:col-span-2 bg-white rounded-xl border border-slate-200 border-t-[3px] border-t-[#EE4D2D] p-4 flex flex-col justify-between">
              <div>
                <div className="flex items-baseline justify-between gap-2 mb-3">
                  <h3 className="text-sm font-bold text-slate-900 whitespace-nowrap">
                    Shopee
                  </h3>
                  <span className="text-[11px] text-slate-400 whitespace-nowrap">
                    CNPJ / CPF
                  </span>
                </div>

                <div className="grid grid-cols-2 gap-2.5 items-end">
                  <NumericField
                    id="shopee-margin"
                    label="Margem (%)"
                    title="Margem de Contribuição Shopee (%)"
                    value={settings.shopee.contributionMargin}
                    onChangeValue={(v) =>
                      handleShopeeSettingChange(
                        'contributionMargin',
                        v.trim() ? Math.max(0, parseNumber(v)) : 0
                      )
                    }
                  />

                  <div>
                    <span className="block text-[11px] font-medium text-slate-600 mb-1">
                      Tipo de Vendedor
                    </span>
                    <div className="grid grid-cols-2 gap-1 p-1 bg-slate-100 rounded-lg h-9">
                      <button
                        type="button"
                        onClick={() => handleShopeeSettingChange('sellerType', 'cnpj')}
                        className={`text-xs font-semibold rounded-md transition-colors whitespace-nowrap ${
                          settings.shopee.sellerType === 'cnpj'
                            ? 'bg-white text-slate-900 shadow-xs'
                            : 'text-slate-600 hover:text-slate-900'
                        }`}
                      >
                        CNPJ
                      </button>
                      <button
                        type="button"
                        onClick={() => handleShopeeSettingChange('sellerType', 'cpf')}
                        className={`text-xs font-semibold rounded-md transition-colors whitespace-nowrap ${
                          settings.shopee.sellerType === 'cpf'
                            ? 'bg-white text-slate-900 shadow-xs'
                            : 'text-slate-600 hover:text-slate-900'
                        }`}
                      >
                        CPF
                      </button>
                    </div>
                  </div>
                </div>
              </div>

              <div className="border-t border-slate-100 pt-2.5 mt-3 flex flex-wrap items-center gap-x-4 gap-y-1.5">
                <label className="inline-flex items-center gap-2 text-xs text-slate-700 cursor-pointer select-none">
                  <input
                    type="checkbox"
                    checked={settings.shopee.inCampaign}
                    onChange={(e) =>
                      handleShopeeSettingChange('inCampaign', e.target.checked)
                    }
                    className="h-4 w-4 rounded border-slate-300 text-blue-600 focus:ring-blue-500"
                  />
                  <span>Campanha Destaque (+2,5%)</span>
                </label>

                {settings.shopee.sellerType === 'cpf' && (
                  <label className="inline-flex items-center gap-2 text-xs text-slate-700 cursor-pointer select-none">
                    <input
                      type="checkbox"
                      checked={settings.shopee.highVolumeCPF}
                      onChange={(e) =>
                        handleShopeeSettingChange('highVolumeCPF', e.target.checked)
                      }
                      className="h-4 w-4 rounded border-slate-300 text-blue-600 focus:ring-blue-500"
                    />
                    <span>+450 pedidos/90d (+R$ 3)</span>
                  </label>
                )}
              </div>
            </section>

            {/* 3. TikTok Shop */}
            <section className="xl:col-span-2 bg-white rounded-xl border border-slate-200 border-t-[3px] border-t-slate-900 p-4 flex flex-col justify-between">
              <div>
                <div className="flex items-baseline justify-between gap-2 mb-3">
                  <h3 className="text-sm font-bold text-slate-900 whitespace-nowrap">
                    TikTok Shop
                  </h3>
                  <span className="text-[11px] text-slate-400 whitespace-nowrap">
                    Plataforma + Afiliado
                  </span>
                </div>

                <div className="grid grid-cols-2 gap-2.5">
                  <NumericField
                    id="tiktok-margin"
                    label="Margem (%)"
                    title="Margem de Contribuição TikTok (%)"
                    value={settings.tiktok.contributionMargin}
                    onChangeValue={(v) =>
                      handleInputChange('tiktok', 'contributionMargin', v)
                    }
                  />
                  <NumericField
                    id="tiktok-affiliate"
                    label="Comissão Afiliado (%)"
                    title="Comissão de Afiliado (%)"
                    value={settings.tiktok.affiliateCommission ?? 0}
                    onChangeValue={(v) =>
                      handleInputChange('tiktok', 'affiliateCommission', v)
                    }
                  />
                </div>
              </div>

              <p className="border-t border-slate-100 pt-2.5 mt-3 text-[11px] text-slate-500 tabular-nums">
                &lt; R$ 50: <strong>10% + R$ 4,00</strong> · ≥ R$ 50:{' '}
                <strong>6% + R$ 6,00</strong> (afiliado somado à base).
              </p>
            </section>

            {/* 4. Instagram */}
            <section className="xl:col-span-3 bg-white rounded-xl border border-slate-200 border-t-[3px] border-t-blue-600 p-4 flex flex-col justify-between">
              <div>
                <div className="flex items-baseline justify-between gap-2 mb-3">
                  <h3 className="text-sm font-bold text-slate-900 whitespace-nowrap">
                    Instagram
                  </h3>
                  <span className="text-[11px] text-slate-400 whitespace-nowrap">
                    Custos de recebimento
                  </span>
                </div>

                <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-5 gap-2.5">
                  <NumericField
                    id="ig-margin"
                    label="Margem (%)"
                    title="Margem de Contribuição Instagram (%)"
                    value={settings.instagram.contributionMargin}
                    onChangeValue={(v) =>
                      handleInputChange('instagram', 'contributionMargin', v)
                    }
                  />
                  <NumericField
                    id="ig-card-pct"
                    label="Maquininha (%)"
                    title="Taxa da Maquininha (%)"
                    value={settings.instagram.machineFeePercent}
                    onChangeValue={(v) =>
                      handleInputChange('instagram', 'machineFeePercent', v)
                    }
                  />
                  <NumericField
                    id="ig-card-fixed"
                    label="Fixa Maq. (R$)"
                    title="Taxa Fixa da Maquininha (R$)"
                    unit="R$"
                    value={settings.instagram.machineFeeFixed}
                    onChangeValue={(v) =>
                      handleInputChange('instagram', 'machineFeeFixed', v)
                    }
                  />
                  <NumericField
                    id="ig-pix-pct"
                    label="PIX (%)"
                    title="Taxa PIX (%)"
                    value={settings.instagram.pixFeePercent}
                    onChangeValue={(v) =>
                      handleInputChange('instagram', 'pixFeePercent', v)
                    }
                  />
                  <NumericField
                    id="ig-pix-fixed"
                    label="Fixa PIX (R$)"
                    title="Taxa Fixa PIX (R$)"
                    unit="R$"
                    value={settings.instagram.pixFeeFixed}
                    onChangeValue={(v) =>
                      handleInputChange('instagram', 'pixFeeFixed', v)
                    }
                  />
                </div>
              </div>

              <p className="border-t border-slate-100 pt-2.5 mt-3 text-[11px] text-slate-500">
                Simule taxas de maquininha, PIX ou intermediadores usados em vendas diretas.
              </p>
            </section>

            {/* 5. Shein */}
            <section className="xl:col-span-3 bg-white rounded-xl border border-slate-200 border-t-[3px] border-t-neutral-800 p-4 flex flex-col justify-between">
              <div className="flex items-baseline justify-between gap-2 mb-3">
                <h3 className="text-sm font-bold text-slate-900 whitespace-nowrap">
                  Shein
                </h3>
                <span className="text-[11px] text-slate-400 whitespace-nowrap">
                  Frete dinâmico por peso
                </span>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-12 gap-4 items-center">
                <div className="sm:col-span-5 grid grid-cols-2 gap-2.5">
                  <NumericField
                    id="shein-margin"
                    label="Margem (%)"
                    title="Margem de Contribuição Shein (%)"
                    value={settings.shein?.contributionMargin ?? 15}
                    onChangeValue={(v) =>
                      handleInputChange('shein', 'contributionMargin', v)
                    }
                  />
                  <NumericField
                    id="shein-commission"
                    label="Comissão (%)"
                    title="Comissão Fixa Shein (%)"
                    value={settings.shein?.commission ?? 18}
                    onChangeValue={(v) =>
                      handleInputChange('shein', 'commission', v)
                    }
                  />
                </div>

                <div className="sm:col-span-7 grid grid-cols-3 sm:grid-cols-4 gap-x-2.5 gap-y-1 text-[11px] text-slate-600 tabular-nums border-t sm:border-t-0 pt-2.5 sm:pt-0 border-slate-100">
                  {SHEIN_SHIPPING_TIERS.map((tier) => (
                    <div key={tier.range} className="truncate">
                      <span className="text-slate-400">{tier.range}:</span>{' '}
                      <span className="font-semibold text-slate-700">{tier.fee}</span>
                    </div>
                  ))}
                </div>
              </div>
            </section>
          </div>
        </div>

        {/* Rodapé fixo e compacto */}
        <div className="px-5 py-3 bg-white border-t border-slate-200 flex items-center justify-end gap-3 shrink-0">
          <button
            type="button"
            onClick={() => setIsOpen(false)}
            className="h-9 px-4 text-sm font-semibold text-slate-700 bg-white border border-slate-300 rounded-lg hover:bg-slate-50 transition-colors whitespace-nowrap shrink-0"
          >
            Cancelar
          </button>
          <button
            type="button"
            onClick={handleSave}
            className="h-9 px-5 inline-flex items-center gap-2 text-sm font-semibold text-white bg-blue-600 rounded-lg hover:bg-blue-700 transition-colors shadow-xs whitespace-nowrap shrink-0"
          >
            <Check className="w-4 h-4 shrink-0" />
            <span>Salvar Configurações</span>
          </button>
        </div>
      </div>
    </div>
  );
}