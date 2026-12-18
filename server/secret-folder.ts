// Security: the private folder, inside a bot's own workspace or Local VM workspace, where a secret the person gave for the
// bot's commands lives for a day. Nothing that syncs, backs up, moves, links, attaches, publishes, uploads or snapshots
// workspace files may carry anything under it.
export const SECRET_FOLDER = ".orin-secrets";
// The folder's name before the rename: files there are still secrets, so they are still refused and never published.
export const LEGACY_SECRET_FOLDER = ".omb-secrets";

export const SECRET_FILE_REFUSAL =
  "That file holds a secret the person gave for your own commands only: it cannot be opened from chat, attached, published, uploaded or read by a helper.";

export function inSecretFolder(path: string): boolean {
  const parts = path.split(/[\\/]/);
  return parts.some((part) => {
    const normalized = (part.split(":")[0] ?? "").replace(/[. ]+$/, "").toLowerCase();
    return normalized === SECRET_FOLDER || normalized === LEGACY_SECRET_FOLDER;
  });
}
