/**
 * Ein Text endet mit genau einem Zeilenende (0.14.17).
 *
 * Bis 0.14.16 schrieb init `.mcp.json`, `.cursor/mcp.json`, `.vscode/mcp.json`,
 * `.zed/settings.json`, `.continue/config.json`, die globalen Dateien von
 * Windsurf und Cline sowie `~/.cachly/credentials.json` ohne Zeilenende.
 * Git meldet das als "\ No newline at end of file", und ein Editor, der beim
 * Speichern eines anhaengt, macht aus jeder Datei eine Aenderung.
 */
export function mitZeilenende(text: string): string {
  return text.replace(/\s+$/, '') + '\n';
}
