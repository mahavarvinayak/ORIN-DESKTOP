export type ThreadRowsMode = "off" | "shadow";
export const THREAD_ROWS_ENV = "ORIN_THREAD_ROWS";
export const THREAD_ROWS_CHECK_ENV = "ORIN_THREAD_ROWS_CHECK";
export const THREAD_ROWS_RELEASE_DEFAULT: ThreadRowsMode = "off";

export type ThreadRowsSwitch = {
  mode: ThreadRowsMode;
  source: "flipped folder" | "environment" | "remote flag" | "release default";
};

export function threadRowsSwitch(_options: {
  env?: NodeJS.ProcessEnv;
  version: string;
  remoteRowsOff: (version: string) => boolean;
  flipped?: boolean;
  log?: (line: string) => void;
}): ThreadRowsSwitch {
  return { mode: "off", source: "environment" };
}

export const threadRowsEnvOff = (): boolean => true;
