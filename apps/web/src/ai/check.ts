import type { CheckResult } from "@betterbeaver/engine";

/** How each model did in the model check, on this device. */
export const CHECK_KEYS = "bb.ai.check.";

export function readCheck(id: string): CheckResult | null {
  try {
    return JSON.parse(
      localStorage.getItem(CHECK_KEYS + id) ?? "null",
    ) as CheckResult | null;
  } catch {
    return null;
  }
}

export function saveCheck(id: string, result: CheckResult): void {
  localStorage.setItem(CHECK_KEYS + id, JSON.stringify(result));
}

export function forgetCheck(id: string): void {
  localStorage.removeItem(CHECK_KEYS + id);
}
