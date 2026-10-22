// FormData helpers for admin Server Actions (no "use server": plain functions).

export const str = (fd: FormData, name: string): string => {
  const v = fd.get(name);
  return typeof v === "string" ? v.trim() : "";
};
/** Empty string -> undefined (Zod optional fields). */
export const optStr = (fd: FormData, name: string): string | undefined => str(fd, name) || undefined;
/** Empty string -> null (nullable fields). */
export const nullStr = (fd: FormData, name: string): string | null => str(fd, name) || null;
export const bool = (fd: FormData, name: string): boolean => fd.get(name) === "on" || fd.get(name) === "true";
export const num = (fd: FormData, name: string): number | undefined => {
  const v = str(fd, name);
  return v === "" ? undefined : Number(v);
};
export const nullNum = (fd: FormData, name: string): number | null => num(fd, name) ?? null;
/** "S, M, L" or one per line -> ["S","M","L"]. */
export const list = (fd: FormData, name: string): string[] =>
  str(fd, name)
    .split(/[,\n]/)
    .map((s) => s.trim())
    .filter(Boolean);
