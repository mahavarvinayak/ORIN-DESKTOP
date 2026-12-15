import { lazyScreen } from "./lazy-screens";

export const GroupView = lazyScreen("GroupView", async () => (await import("./GroupView")).GroupView);
export const ForkPanel = lazyScreen("ForkPanel", async () => (await import("./ForkPanel")).ForkPanel);
export const NoEngines = lazyScreen("NoEngines", async () => (await import("./NoEngines")).NoEngines);
export const SearchResults = lazyScreen("SearchResults", async () => (await import("./SearchResults")).SearchResults);
export const NewRoomPanel = lazyScreen("NewRoomPanel", async () => (await import("./SidebarNewRoomPanel")).NewRoomPanel);
export const AboutDialog = lazyScreen("AboutDialog", async () => (await import("./AboutDialog")).AboutDialog);
