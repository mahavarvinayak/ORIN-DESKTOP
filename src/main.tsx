import { StrictMode, Suspense, lazy } from "react";
import { createRoot } from "react-dom/client";

import App from "./App";
import { PageBoundary } from "@/components/PageBoundary";
import { bootstrapBrand } from "@/lib/brand";
import { applyFont, readFont } from "@/lib/fonts";
import { loadPageLanguage } from "@/lib/language-preference";
import { settleInterfaceMode } from "@/lib/new-look";
import { applySkinChoice, readSkinChoice } from "@/lib/skins";
import { startTheme } from "@/lib/theme/runtime";
import "./styles.css";

const LandingPage = lazy(async () => ({
  default: (await import("@/landing/LandingPage")).LandingPage,
}));

settleInterfaceMode();
applySkinChoice(readSkinChoice());
applyFont(readFont());
startTheme();
void loadPageLanguage();
void bootstrapBrand();

const path = window.location.pathname;
const isLanding = path === "/landing" || path.startsWith("/landing/");

createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <PageBoundary>
      {isLanding ? (
        <Suspense fallback={null}>
          <LandingPage
            onNavigate={(to) => {
              window.location.href = to;
            }}
          />
        </Suspense>
      ) : (
        <App />
      )}
    </PageBoundary>
  </StrictMode>,
);
