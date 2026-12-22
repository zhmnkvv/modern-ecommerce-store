export type Args = Record<string, unknown>;

export function isPlainObject(value: unknown): value is Args {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

export function unknownKeys(args: Args, allowed: string[]): string | null {
  const extra = Object.keys(args).filter((k) => !allowed.includes(k));
  return extra.length > 0 ? `Лишние поля: ${extra.join(", ")}. Допустимы только: ${allowed.join(", ")}` : null;
}
