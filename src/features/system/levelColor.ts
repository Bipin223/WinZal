export function levelColor(level: number): string {
  return level >= 90 ? "var(--color-red)" : level >= 70 ? "var(--color-orange)" : "var(--color-label)";
}
