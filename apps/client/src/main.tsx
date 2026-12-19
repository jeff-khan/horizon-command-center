import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { installClockResync } from "@horizon/ui";
import { App } from "./App.js";
import "./app.css";

installClockResync();
createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <App />
  </StrictMode>,
);
