/** WCAG relative luminance, so text on any workspace colour stays readable. */
function luminance(hex: string): number {
  const channel = (offset: number) => {
    const value = Number.parseInt(hex.slice(offset, offset + 2), 16) / 255;
    return value <= 0.04045 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4;
  };
  return 0.2126 * channel(1) + 0.7152 * channel(3) + 0.0722 * channel(5);
}

export function readableOn(hex: string): "#ffffff" | "#15211c" {
  if (!/^#[0-9a-f]{6}$/i.test(hex)) return "#ffffff";
  const light = luminance(hex);
  return 1.05 / (light + 0.05) >= (light + 0.05) / (luminance("#15211c") + 0.05) ? "#ffffff" : "#15211c";
}

export function brandStyle(hex: string): Record<"--brand" | "--on-brand", string> {
  return { "--brand": hex, "--on-brand": readableOn(hex) };
}
