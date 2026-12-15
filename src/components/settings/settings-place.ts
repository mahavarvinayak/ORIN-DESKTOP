export type PlaceKind = "computer";

export interface SettingsPlace {
  name: string;
  kind: PlaceKind;
  color: string | null;
  named: boolean;
}

export function useSettingsPlace(): SettingsPlace {
  return {
    name: "ORIN Workstation",
    kind: "computer",
    color: null,
    named: false,
  };
}
