export interface HomedSpawn {
  home?: string;
  env: Record<string, string | undefined>;
  shared?: ReadonlyArray<{ source: string; target: string }>;
  signInFolders?: ReadonlyArray<{ source: string; target: string }>;
}

export function homedSpawn(
  env: Record<string, string | undefined>,
  _homed?: HomedSpawn | null,
): { env: Record<string, string | undefined>; home?: string } {
  return { env };
}
