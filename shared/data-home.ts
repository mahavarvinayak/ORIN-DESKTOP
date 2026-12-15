import { join } from "node:path";

/** The data folder under the person's home. */
export const DATA_HOME = ".orin";

export function dataHome(home: string): string {
  return join(home, DATA_HOME);
}
