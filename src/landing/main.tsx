import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { LandingPage } from "./LandingPage";
import "../styles.css";

// The public website entry (landing.html). It is not mounted inside the desktop app.
createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <LandingPage
      onNavigate={(to) => {
        window.location.href = to;
      }}
    />
  </StrictMode>,
);
