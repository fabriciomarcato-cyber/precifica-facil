import React, { useState } from 'react';
import { Box, ChevronDown, ArrowUpRight } from 'lucide-react';
import { parseNumber, parseWeight } from '../lib/calculator';

interface VolumetricWeightCalculatorProps {
  onApplyWeight?: (weightKg: number) => void;
}

export default function VolumetricWeightCalculator({
  onApplyWeight,
}: VolumetricWeightCalculatorProps) {
  const [isOpen, setIsOpen] = useState<boolean>(true);
  const [lengthCm, setLengthCm] = useState<string>('');
  const [widthCm, setWidthCm] = useState<string>('');
  const [heightCm, setHeightCm] = useState<string>('');
  const [physicalWeightInput, setPhysicalWeightInput] = useState<string>('');

  const l = Math.max(0, parseNumber(lengthCm));
  const w = Math.max(0, parseNumber(widthCm));
  const h = Math.max(0, parseNumber(heightCm));
  const pw = Math.max(0, parseWeight(physicalWeightInput));

  const volumetricWeight = l > 0 && w > 0 && h > 0 ? (l * w * h) / 6000 : 0;

  // Peso considerado no frete do Mercado Livre: maior valor entre o peso físico e o peso volumétrico.
  const finalWeight = Math.max(pw, volumetricWeight);
  const hasResult = finalWeight >= 0.001;
  const activeWeightSource =
    !hasResult ? null : volumetricWeight > pw ? 'Volumétrico' : 'Físico';

  return (
    <section
      aria-label="Cálculo rápido de peso volumétrico"
      className="bg-white border border-slate-200 rounded-xl mb-5 shadow-xs overflow-hidden"
    >
      <div className="px-4 py-2 flex flex-wrap items-center justify-between gap-2">
        <button
          type="button"
          onClick={() => setIsOpen((prev) => !prev)}
          aria-expanded={isOpen}
          className="flex items-center gap-2 text-left text-xs font-semibold text-slate-600 hover:text-slate-900 transition-colors py-0.5"
        >
          <Box className="w-3.5 h-3.5 text-slate-400 shrink-0" />
          <span>Peso Volumétrico (ML)</span>
          <span className="text-[11px] font-normal text-slate-400 hidden sm:inline">
            · (C × L × A) ÷ 6000
          </span>
          {hasResult && (
            <span className="text-[11px] font-bold text-blue-600 bg-blue-50 border border-blue-100 px-1.5 py-0.5 rounded tabular-nums">
              {finalWeight.toFixed(3).replace('.', ',')} kg ({activeWeightSource})
            </span>
          )}
        </button>

        <button
          type="button"
          onClick={() => setIsOpen((prev) => !prev)}
          aria-expanded={isOpen}
          className="inline-flex items-center gap-1 text-[11px] font-semibold text-slate-500 hover:text-slate-800 transition-colors"
        >
          <span>{isOpen ? 'Retrair' : 'Expandir'}</span>
          <ChevronDown
            className={`w-3.5 h-3.5 text-slate-400 transition-transform duration-150 ${
              isOpen ? 'rotate-180' : ''
            }`}
          />
        </button>
      </div>

      {isOpen && (
        <div className="px-4 pb-3 pt-2 border-t border-slate-100 bg-slate-50/60 flex flex-wrap items-end gap-2.5">
          <div className="w-20">
            <label
              htmlFor="volLength"
              className="block text-[10px] font-semibold uppercase tracking-wider text-slate-500 mb-1"
            >
              Comp. (cm)
            </label>
            <input
              id="volLength"
              type="text"
              inputMode="decimal"
              value={lengthCm}
              onChange={(e) => setLengthCm(e.target.value)}
              placeholder="30"
              className="w-full h-8 px-2 text-xs font-semibold text-slate-800 bg-white border border-slate-300 rounded-md focus:border-blue-500 focus:ring-1 focus:ring-blue-200 outline-none tabular-nums"
            />
          </div>

          <div className="w-20">
            <label
              htmlFor="volWidth"
              className="block text-[10px] font-semibold uppercase tracking-wider text-slate-500 mb-1"
            >
              Larg. (cm)
            </label>
            <input
              id="volWidth"
              type="text"
              inputMode="decimal"
              value={widthCm}
              onChange={(e) => setWidthCm(e.target.value)}
              placeholder="20"
              className="w-full h-8 px-2 text-xs font-semibold text-slate-800 bg-white border border-slate-300 rounded-md focus:border-blue-500 focus:ring-1 focus:ring-blue-200 outline-none tabular-nums"
            />
          </div>

          <div className="w-20">
            <label
              htmlFor="volHeight"
              className="block text-[10px] font-semibold uppercase tracking-wider text-slate-500 mb-1"
            >
              Alt. (cm)
            </label>
            <input
              id="volHeight"
              type="text"
              inputMode="decimal"
              value={heightCm}
              onChange={(e) => setHeightCm(e.target.value)}
              placeholder="15"
              className="w-full h-8 px-2 text-xs font-semibold text-slate-800 bg-white border border-slate-300 rounded-md focus:border-blue-500 focus:ring-1 focus:ring-blue-200 outline-none tabular-nums"
            />
          </div>

          <div className="w-28">
            <label
              htmlFor="volPhysicalWeight"
              className="block text-[10px] font-semibold uppercase tracking-wider text-slate-500 mb-1"
            >
              Peso Físico (kg/g)
            </label>
            <input
              id="volPhysicalWeight"
              type="text"
              inputMode="decimal"
              value={physicalWeightInput}
              onChange={(e) => setPhysicalWeightInput(e.target.value)}
              placeholder="0,800 ou 800g"
              className="w-full h-8 px-2 text-xs font-semibold text-slate-800 bg-white border border-slate-300 rounded-md focus:border-blue-500 focus:ring-1 focus:ring-blue-200 outline-none tabular-nums"
            />
          </div>

          <div className="flex items-center gap-3 h-8 px-2.5 bg-white border border-slate-200 rounded-md text-xs tabular-nums">
            <span className="text-slate-500">
              Cubado:{' '}
              <strong className="text-slate-700">
                {volumetricWeight.toFixed(3).replace('.', ',')} kg
              </strong>
            </span>
            <span className="text-slate-300">|</span>
            <span className="text-slate-600">
              Considerado:{' '}
              <strong className="text-emerald-700">
                {finalWeight.toFixed(3).replace('.', ',')} kg
              </strong>
              {activeWeightSource ? (
                <span className="ml-1 text-[11px] font-semibold text-slate-500">
                  ({activeWeightSource})
                </span>
              ) : null}
            </span>
          </div>

          {onApplyWeight && (
            <button
              type="button"
              disabled={!hasResult}
              onClick={() => onApplyWeight(Number(finalWeight.toFixed(3)))}
              className="h-8 px-3 inline-flex items-center gap-1 rounded-md text-xs font-semibold bg-slate-800 text-white hover:bg-slate-900 disabled:opacity-40 disabled:cursor-not-allowed transition-colors"
            >
              <span>Aplicar</span>
              <ArrowUpRight className="w-3.5 h-3.5 shrink-0" />
            </button>
          )}
        </div>
      )}
    </section>
  );
}
