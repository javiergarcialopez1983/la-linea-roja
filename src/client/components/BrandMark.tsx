interface BrandMarkProps {
  compact?: boolean;
}

export function BrandMark({ compact = false }: BrandMarkProps) {
  return (
    <div className="flex items-center gap-3 select-none">
      <div className="w-10 h-10 rounded-xl bg-[#F8F7F4] border border-slate-900/10 flex items-center justify-center shrink-0 shadow-xs">
        <svg viewBox="0 0 36 36" className="w-7 h-7" fill="none" aria-hidden="true">
          <path
            d="M23 13C25.5 11 27.5 9.2 29.5 7.2"
            stroke="#64748B"
            strokeWidth="2.2"
            strokeLinecap="round"
            strokeDasharray="2.2 3.2"
          />
          <path
            d="M6.5 28.5C10.5 22.8 14 22.6 17.6 18.8C19.8 16.5 21.4 14.8 23 13"
            stroke="#DC2626"
            strokeWidth="3.2"
            strokeLinecap="round"
            strokeLinejoin="round"
          />
          <circle cx="6.5" cy="28.5" r="2.8" fill="#FFFFFF" stroke="#0F172A" strokeWidth="1.8" />
          <circle cx="23" cy="13" r="4.6" fill="#DC2626" fillOpacity="0.18" />
          <circle cx="23" cy="13" r="2.9" fill="#DC2626" stroke="#FFFFFF" strokeWidth="1.6" />
          <circle cx="29.5" cy="7.2" r="2" fill="#0F172A" />
        </svg>
      </div>
      {!compact && (
        <div className="min-w-0">
          <div className="text-[15px] font-extrabold tracking-[-0.02em] text-slate-900 leading-tight truncate">
            Recorrido virtual
          </div>
          <div className="text-[11px] font-semibold tracking-[0.06em] uppercase text-red-600/90 leading-tight mt-0.5">
            La Línea Roja
          </div>
        </div>
      )}
    </div>
  );
}
