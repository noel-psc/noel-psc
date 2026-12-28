import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import "./styles/theme.css";
import "./styles/site.css";
import { App } from "./App";

// From this point React owns the route metadata, including client-side navigation.
document.head.querySelectorAll("title, [data-reading-head]").forEach((node) => node.remove());
createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <App />
  </StrictMode>,
);
