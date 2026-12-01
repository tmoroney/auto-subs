import React from "react";
import ReactDOM from "react-dom/client";
import App from "./App";
import "@fontsource-variable/geist";
import "@fontsource-variable/geist-mono";
import "./App.css";
import { GlobalProvider } from "@/contexts/GlobalProvider";
import { Toaster } from "@/components/kit";

const root = ReactDOM.createRoot(document.getElementById("root") as HTMLElement);

if (import.meta.env.DEV) {
  import("./dev/region-overlay").then(({ installRegionOverlay }) => installRegionOverlay());
}

if (import.meta.env.DEV && window.location.hash === "#kit") {
  import("./dev/kit-preview").then(({ KitPreview }) => root.render(<KitPreview />));
} else {
  root.render(
    <React.StrictMode>
      <GlobalProvider>
        <App />
        <Toaster />
      </GlobalProvider>
    </React.StrictMode>
  );
}
