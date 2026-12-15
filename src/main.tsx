import { StrictMode } from "react";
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

settleInterfaceMode();
applySkinChoice(readSkinChoice());
applyFont(readFont());
startTheme();
void loadPageLanguage();
void bootstrapBrand();

createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <PageBoundary>
      <App />
    </PageBoundary>
  </StrictMode>,
);
