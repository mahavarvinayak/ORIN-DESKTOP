import { lazyScreen } from "./lazy-screens";

export const LazyWidgetMessage = lazyScreen("WidgetMessage", async () => (await import("./widget/WidgetMessage")).WidgetMessage);
export const LazyAppMessage = lazyScreen("AppMessage", async () => (await import("./app/AppMessage")).AppMessage);
export const LazyTemplateChatCard = lazyScreen("TemplateChatCard", async () => (await import("./TemplateCard")).TemplateChatCard);
export const LazyWelcomeGate = lazyScreen("WelcomeGate", async () => (await import("./onboarding/WelcomeGate")).WelcomeGate);
export const LazyORINWelcome = lazyScreen("ORINWelcome", async () => (await import("./ORINWelcome")).ORINWelcome);
export const LazyGuidedTour = lazyScreen("GuidedTour", async () => (await import("./onboarding/GuidedTour")).GuidedTour);
export const LazyFirstConversationTour = lazyScreen("FirstConversationTour", async () => (await import("./onboarding/FirstConversationTour")).FirstConversationTour);
