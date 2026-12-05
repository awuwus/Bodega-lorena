import JsBarcode from 'jsbarcode';
import { useEffect, useRef } from 'react';

/** Código de barras en SVG (EAN-13 o CODE128 para los PLU internos). */
export function Barcode({ value, format, height = 50, width = 2, showText = true }: { value: string; format: 'EAN13' | 'CODE128'; height?: number; width?: number; showText?: boolean }) {
  const ref = useRef<SVGSVGElement>(null);
  useEffect(() => {
    if (!ref.current) return;
    try {
      JsBarcode(ref.current, value, { format, height, width, displayValue: showText, fontSize: 14, margin: 4, background: 'transparent' });
    } catch {
      if (ref.current) ref.current.innerHTML = '';
    }
  }, [value, format, height, width, showText]);
  return <svg ref={ref} />;
}
