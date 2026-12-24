/**
 * The "Share usage data" switch (Settings, Data). On unless the account stored
 * an off: `UserSettings.prefs.usage`, read the way the switch itself reads it.
 * Safe to import in the browser and on the server.
 */
export function sharesUsage(prefs: unknown): boolean {
  if (!prefs || typeof prefs !== "object") return true;
  return (prefs as Record<string, unknown>).usage !== false;
}
